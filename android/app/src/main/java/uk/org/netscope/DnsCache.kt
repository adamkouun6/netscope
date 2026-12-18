package uk.org.netscope

import java.net.InetAddress
import java.util.Locale

// Passive, in-memory DNS response cache (IP -> domain) populated from UDP/53 responses
// flowing through monitored apps. Never stores payloads or sends queries.
class DnsCache(private val maxEntries: Int = 2048) {
    private data class Record(val domain: String, val expiresAt: Long, val source: String)

    private val entries = LinkedHashMap<InetAddress, Record>(256, 0.75f, true)

    @Synchronized
    fun lookup(ip: InetAddress, now: Long): String? {
        val rec = entries[ip] ?: return null
        if (now > rec.expiresAt) {
            entries.remove(ip)
            return null
        }
        return rec.domain
    }

    @Synchronized
    fun lookupWithSource(ip: InetAddress, now: Long): Pair<String, String>? {
        val rec = entries[ip] ?: return null
        if (now > rec.expiresAt) {
            entries.remove(ip)
            return null
        }
        return rec.domain to rec.source
    }

    @Synchronized
    fun rememberIpDomain(ip: InetAddress, domain: String, now: Long, ttlSec: Long = 300L, source: String = "CACHE") {
        val norm = normalizeDnsHost(domain) ?: return
        entries[ip] = Record(norm, now + ttlSec.coerceIn(60L, 1800L) * 1000L, source)
        if (entries.size > maxEntries) entries.remove(entries.keys.first())
    }

    @Synchronized
    fun clear() = entries.clear()

    @Synchronized
    fun size(): Int = entries.size

    fun ingestUdpResponse(ipPacket: ByteArray, length: Int, now: Long) {
        if (length !in 28..ipPacket.size) return
        val version = (ipPacket[0].toInt() and 0xF0) shr 4
        val ipHeaderLen = when (version) {
            4 -> (ipPacket[0].toInt() and 0x0F) * 4
            6 -> 40
            else -> return
        }
        if (ipHeaderLen < 20 || length < ipHeaderLen + 8 + 12) return
        ingestDnsPayload(ipPacket, ipHeaderLen + 8, length, now)
    }

    // Extract queried hostname from an outgoing UDP/53 DNS query (QR=0) without modifying the packet.
    // Used both to label blocked DNS attempts and to enforce per-domain block rules immediately.
    fun extractQueryDomain(ipPacket: ByteArray, length: Int): String? {
        if (length !in 28..ipPacket.size) return null
        val version = (ipPacket[0].toInt() and 0xF0) shr 4
        val ipHeaderLen = when (version) {
            4 -> (ipPacket[0].toInt() and 0x0F) * 4
            6 -> 40
            else -> return null
        }
        val base = ipHeaderLen + 8
        if (ipHeaderLen < 20 || length < base + 12) return null
        val flags = ((ipPacket[base + 2].toInt() and 0xFF) shl 8) or (ipPacket[base + 3].toInt() and 0xFF)
        if ((flags and 0x8000) != 0) return null // Must be QR=0 (query)
        val qdCount = ((ipPacket[base + 4].toInt() and 0xFF) shl 8) or (ipPacket[base + 5].toInt() and 0xFF)
        if (qdCount !in 1..8) return null
        val (name, _) = readDnsName(ipPacket, base, base + 12, length) ?: return null
        return normalizeDnsHost(name)
    }

    fun ingestDnsPayload(buf: ByteArray, base: Int, limit: Int, now: Long) {
        if (limit - base < 12) return
        fun u8(i: Int) = buf[i].toInt() and 0xFF
        fun u16(i: Int) = (u8(i) shl 8) or u8(i + 1)
        fun u32(i: Int): Long =
            (u8(i).toLong() shl 24) or (u8(i + 1).toLong() shl 16) or
                (u8(i + 2).toLong() shl 8) or u8(i + 3).toLong()

        val flags = u16(base + 2)
        if ((flags and 0x8000) == 0 || (flags and 0x000F) != 0) return // Must be QR=1, RCODE=0
        val qdCount = u16(base + 4)
        val anCount = u16(base + 6)
        if (anCount == 0 || qdCount > 8 || anCount > 64) return

        var pos = base + 12
        var questionName: String? = null
        for (q in 0 until qdCount) {
            val (name, nextPos) = readDnsName(buf, base, pos, limit) ?: return
            if (nextPos + 4 > limit) return
            if (q == 0 && qdCount == 1) questionName = normalizeDnsHost(name)
            pos = nextPos + 4
        }

        val discovered = mutableListOf<Pair<InetAddress, Record>>()
        for (a in 0 until anCount) {
            val (ownerName, nextPos) = readDnsName(buf, base, pos, limit) ?: break
            if (nextPos + 10 > limit) break
            val rrType = u16(nextPos)
            val rrClass = u16(nextPos + 2)
            val ttlSec = u32(nextPos + 4).coerceIn(60L, 3600L)
            val rdLen = u16(nextPos + 8)
            val rdStart = nextPos + 10
            if (rdStart + rdLen > limit) break

            if (rrClass == 1 && ((rrType == 1 && rdLen == 4) || (rrType == 28 && rdLen == 16))) {
                val host = questionName ?: normalizeDnsHost(ownerName)
                if (host != null) {
                    val addr = runCatching {
                        InetAddress.getByAddress(buf.copyOfRange(rdStart, rdStart + rdLen))
                    }.getOrNull()
                    if (addr != null) {
                        discovered.add(addr to Record(host, now + ttlSec * 1000L, "DNS"))
                    }
                }
            }
            pos = rdStart + rdLen
        }

        if (discovered.isEmpty()) return
        synchronized(this) {
            for ((addr, rec) in discovered) {
                entries[addr] = rec
                if (entries.size > maxEntries) entries.remove(entries.keys.first())
            }
        }
    }

    private fun readDnsName(buf: ByteArray, base: Int, start: Int, limit: Int): Pair<String, Int>? {
        val sb = StringBuilder()
        var pos = start
        var jumped = false
        var endPos = start
        var hops = 0
        while (pos < limit && hops < 16) {
            val len = buf[pos].toInt() and 0xFF
            if (len == 0) {
                if (!jumped) endPos = pos + 1
                return sb.toString() to endPos
            }
            if ((len and 0xC0) == 0xC0) {
                if (pos + 1 >= limit) return null
                val ptr = ((len and 0x3F) shl 8) or (buf[pos + 1].toInt() and 0xFF)
                if (!jumped) {
                    endPos = pos + 2
                    jumped = true
                }
                val target = base + ptr
                if (target < base || target >= limit) return null
                pos = target
                hops++
            } else if ((len and 0xC0) == 0) {
                if (pos + 1 + len > limit) return null
                if (sb.isNotEmpty()) sb.append('.')
                for (i in 0 until len) {
                    sb.append((buf[pos + 1 + i].toInt() and 0xFF).toChar())
                }
                pos += 1 + len
            } else {
                return null
            }
        }
        return null
    }

    private fun normalizeDnsHost(raw: String): String? {
        val host = raw.trimEnd('.').lowercase(Locale.ROOT)
        if (host.length !in 3..253 || !host.contains('.')) return null
        if (host.all { it in '0'..'9' || it == '.' }) return null
        if (host.split('.').any { label ->
                label.length !in 1..63 || label.first() == '-' || label.last() == '-' ||
                    label.any { it !in 'a'..'z' && it !in '0'..'9' && it != '-' }
            }
        ) return null
        return host
    }
}
