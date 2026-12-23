package uk.org.netscope

import java.net.InetAddress
import java.net.InetSocketAddress

enum class Link(val label: String) { WIFI("Wi-Fi"), CELL("Мобільна"), OTHER("Інша мережа") }

// Bits: 1 = block Wi-Fi, 2 = block Mobile, 4 = monitor connections, 8 = block while screen is off.
// Unknown networks only apply unconditional rules (or screen-off block when active).
data class Rule(val uid: Int, val mask: Int) {
    val blocksScreenOff: Boolean get() = mask and 8 != 0
    fun monitors(link: Link, screenOff: Boolean = false) = mask and 4 != 0 && !blocks(link, screenOff)
    fun blocks(link: Link, screenOff: Boolean = false) = (screenOff && blocksScreenOff) || when (link) {
        Link.WIFI -> mask and 1 != 0
        Link.CELL -> mask and 2 != 0
        Link.OTHER -> mask and 3 == 3
    }
}

data class Endpoint(val protocol: Int, val local: InetSocketAddress, val remote: InetSocketAddress)

internal const val TUN_MTU = 1500
internal object PacketStats {
    val fragments = java.util.concurrent.atomic.AtomicLong()
    val unsupported = java.util.concurrent.atomic.AtomicLong()
    val oversized = java.util.concurrent.atomic.AtomicLong()
    val metadataSkipped = java.util.concurrent.atomic.AtomicLong()
    val ownerMiss = java.util.concurrent.atomic.AtomicLong()
    val unassigned = java.util.concurrent.atomic.AtomicLong()
    val lateWindows = java.util.concurrent.atomic.AtomicLong()
}

fun endpoint(packet: ByteArray, length: Int): Endpoint? =
    EndpointReader().read(java.nio.ByteBuffer.wrap(packet), length)

// One reader per direction. Reuse the immutable key on consecutive packets of a flow.
internal class EndpointReader(private val reverse: Boolean = false) {
    private var previous: Endpoint? = null
    private var v6 = false
    private var first = 0L
    private var second = 0L
    private var third = 0L
    private var fourth = 0L
    private var ports = 0

    fun read(packet: java.nio.ByteBuffer, length: Int): Endpoint? {
        if (length !in 20..packet.limit()) return null
        val header = packet[0].toInt() and 255
        val ipv6 = header ushr 4 == 6
        if (!ipv6 && header ushr 4 != 4) return null
        val offset = if (ipv6) 40 else (header and 15) * 4
        if (offset < 20 || offset + 4 > length) return null
        val protocol = packet[if (ipv6) 6 else 9].toInt() and 255
        if (if (ipv6) protocol == 44 else packet.getShort(6).toInt() and 0x3fff != 0) {
            PacketStats.fragments.incrementAndGet()
            return null
        }
        if (protocol != 6 && protocol != 17) {
            PacketStats.unsupported.incrementAndGet()
            return null
        }
        val src = if (ipv6) 8 else 12
        val size = if (ipv6) 16 else 4
        val a = packet.getLong(src)
        val b = if (ipv6) packet.getLong(16) else 0L
        val c = if (ipv6) packet.getLong(24) else 0L
        val d = if (ipv6) packet.getLong(32) else 0L
        val pair = packet.getInt(offset)
        val last = previous
        if (last != null && last.protocol == protocol && ipv6 == v6 && pair == ports &&
            a == first && b == second && c == third && d == fourth) return last
        fun address(start: Int, port: Int): InetSocketAddress {
            val bytes = ByteArray(size) { packet[start + it] }
            return InetSocketAddress(InetAddress.getByAddress(bytes), port)
        }
        val source = address(src, pair ushr 16)
        val dest = address(src + size, pair and 65535)
        v6 = ipv6
        first = a
        second = b
        third = c
        fourth = d
        ports = pair
        return (if (reverse) Endpoint(protocol, dest, source) else Endpoint(protocol, source, dest))
            .also { previous = it }
    }
}

internal class OwnerCache {
    private data class Owner(val name: String?, val deadline: Long, val synAt: Long)
    private val entries = LinkedHashMap<Endpoint, Owner>(256, .75f, true)
    fun resolve(ep: Endpoint, syn: Boolean, now: Long, lookup: (Endpoint) -> String?): String? {
        val prev = entries[ep]
        if (prev != null && now < prev.deadline && (!syn || now - prev.synAt in 0..5000)) return prev.name
        PacketStats.ownerMiss.incrementAndGet()
        // An open TCP connection cannot change its app, but its socket may already be closing.
        val name = lookup(ep) ?: prev?.name?.takeIf { ep.protocol == 6 && !syn }
        if (name == null) PacketStats.unassigned.incrementAndGet()
        entries[ep] = Owner(name, now + if (name == null) 250 else 30_000, if (syn) now else -6000)
        if (entries.size > 1024) entries.remove(entries.keys.first())
        return name
    }
    fun close(ep: Endpoint) { entries.remove(ep) }
}

/**
 * Whether app rules let a packet out. [owner] is null when Android could not name the sending app:
 * it may be a blocked one, so such a packet passes only while nothing is blocked. The exception is
 * [privateDns], the system's own encrypted DNS: without it no app could resolve names.
 */
internal fun ownerPasses(owner: String?, blocked: Set<String>, monitored: Set<String>, wholeDevice: Boolean,
    privateDns: Boolean = false): Boolean =
    if (owner == null) blocked.isEmpty() || privateDns
    else owner !in blocked && (wholeDevice || owner in monitored)
