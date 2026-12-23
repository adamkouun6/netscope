package uk.org.netscope

import java.util.concurrent.ArrayBlockingQueue
import kotlinx.coroutines.channels.Channel

// One ordered consumer per tunnel. Never retain a reference to the mutable TUN buffer.
internal class FlowMetadata(
    private val log: ConnectionLog,
    private val dns: DnsCache,
    private val bypassApps: Set<String> = emptySet(),
    private val onDomainBlocked: ((Endpoint) -> Unit)? = null
) {
    private class Item {
        val bytes = ByteArray(TUN_MTU)
        lateinit var key: Endpoint
        lateinit var flow: ConnectionLog.Entry
        var length = 0
        var now = 0L
    }

    private val free = ArrayBlockingQueue<Item>(64).apply { repeat(64) { add(Item()) } }
    private val queue = Channel<Item>(64)
    private val tls = TlsClientHelloReassembler()
    private val quic = QuicInitialReassembler()

    fun offer(ep: Endpoint, flow: ConnectionLog.Entry, buffer: ByteArray, n: Int, now: Long) {
        if (flow.metadataDone) return
        val ip = if (buffer[0].toInt() ushr 4 == 6) 40 else (buffer[0].toInt() and 15) * 4
        val tcp = ep.protocol == 6
        val header = if (tcp && n >= ip + 20) ((buffer[ip + 12].toInt() and 0xf0) ushr 4) * 4 else 0
        val udpDns = !tcp && ep.remote.port == 53 && n >= ip + 20
        val candidate = when {
            udpDns -> true
            tcp -> header >= 20 && (isNewTcp(buffer, n, ep) || n > ip + header)
            else -> n >= ip + 32 && (buffer[ip + 8].toInt() and 0xc0) == 0xc0
        }
        if (!candidate && flow.metadataStarted) return
        if (candidate && flow.inspections >= 8) return
        val item = free.poll()
        if (item == null) {
            PacketStats.metadataSkipped.incrementAndGet()
            return
        }
        item.key = ep
        item.flow = flow
        item.now = now
        item.length = if (candidate) n else 0
        if (candidate) {
            buffer.copyInto(item.bytes, endIndex = n)
            flow.inspections++
        }
        if (queue.trySend(item).isFailure) {
            free.offer(item)
            PacketStats.metadataSkipped.incrementAndGet()
        } else flow.metadataStarted = true
    }

    suspend fun consume() {
        for (item in queue) {
            try {
                val e = item.flow
                if (e.metadataDone) continue
                val ep = item.key
                val ip = ep.remote.address
                val tcp = ep.protocol == 6
                val isUdpDns = !tcp && ep.remote.port == 53
                val host = when {
                    item.length == 0 -> null
                    isUdpDns -> dns.extractQueryDomain(item.bytes, item.length)
                    tcp -> tls.inspect(ep, item.bytes, item.length)
                    else -> quic.inspect(ep, item.bytes, item.length)
                }
                val source = when {
                    isUdpDns -> "DNS"
                    tcp -> "SNI"
                    else -> "QUIC"
                }
                if (host != null && !isUdpDns) dns.rememberIpDomain(ip, host, item.now, ttlSec = 300L, source = source)
                val cached = if (host == null && e.domain == null)
                    dns.lookupWithSource(ip, item.now) else null
                val resolvedHost = host ?: cached?.first
                val label = when {
                    host != null -> source
                    cached == null -> null
                    cached.second == "DNS" -> "DNS"
                    else -> "CACHE"
                }
                val country = if (e.country == null) log.countries?.country(ip) else null
                log.enrich(ep, e, resolvedHost, label, country)
                val candidateDomain = resolvedHost ?: e.domain
                val blockedByRules = DomainRules.matches(e.base.pkg, candidateDomain, country ?: e.country)
                val blockedByList = !blockedByRules && candidateDomain != null && e.base.pkg !in bypassApps &&
                    Blocklists.matcher.match(candidateDomain) != null
                if (e.base.allowed && (blockedByRules || blockedByList)) {
                    onDomainBlocked?.invoke(ep)
                }
                e.metadataDone = e.domain != null || (!e.base.allowed && e.inspections >= 2)
            } catch (_: RuntimeException) {
                PacketStats.metadataSkipped.incrementAndGet()
            } finally {
                item.bytes.fill(0, 0, item.length)
                free.offer(item)
            }
        }
    }

    fun close() { queue.close() }
}
