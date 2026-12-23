package uk.org.netscope

// Pure IP/UDP/TCP packet helpers for the firewall's DNS handling (no Android APIs, JVM-tested).
// All builders take the ORIGINAL outgoing packet from the TUN and produce a packet to write back
// into the TUN, i.e. with source/destination addresses and ports swapped.

object DnsPacket {
    /** Virtual resolver announced to Android via VpnService.Builder.addDnsServer. */
    val VIRTUAL_DNS_V4 = byteArrayOf(10, 88, 0, 2)
    val VIRTUAL_DNS_V6 = byteArrayOf(0xfd.toByte(), 0x88.toByte(), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2)
    const val VIRTUAL_DNS_V4_TEXT = "10.88.0.2"
    const val VIRTUAL_DNS_V6_TEXT = "fd88::2"

    class Query(
        val v6: Boolean,
        val ipHeader: Int,     // IP header length (IPv4 IHL*4, IPv6 40)
        val id: Int,
        val name: String,      // lowercase, no trailing dot
        val qtype: Int,
        val questionEnd: Int   // offset (in the packet) just after the first question
    )

    private fun u8(b: ByteArray, i: Int) = b[i].toInt() and 0xFF
    private fun u16(b: ByteArray, i: Int) = (u8(b, i) shl 8) or u8(b, i + 1)

    /** Returns the IP header length of a non-fragmented UDP packet, or -1. */
    private fun udpHeaderOffset(p: ByteArray, n: Int): Int {
        if (n < 28) return -1
        return when (u8(p, 0) ushr 4) {
            4 -> {
                val ihl = (u8(p, 0) and 15) * 4
                val fragmented = (u16(p, 6) and 0x3FFF) != 0
                if (ihl < 20 || n < ihl + 8 || u8(p, 9) != 17 || fragmented) -1 else ihl
            }
            6 -> if (n < 48 || u8(p, 6) != 17) -1 else 40
            else -> -1
        }
    }

    fun isVirtualDns(p: ByteArray, n: Int): Boolean = when (u8(p, 0) ushr 4) {
        4 -> n >= 20 && (0 until 4).all { p[16 + it] == VIRTUAL_DNS_V4[it] }
        6 -> n >= 40 && (0 until 16).all { p[24 + it] == VIRTUAL_DNS_V6[it] }
        else -> false
    }

    /** Parses an outgoing UDP DNS query (QR=0, OPCODE=0, QDCOUNT=1) to port 53. */
    fun parseQuery(p: ByteArray, n: Int): Query? {
        val ip = udpHeaderOffset(p, n)
        if (ip < 0 || u16(p, ip + 2) != 53) return null
        val udpLen = u16(p, ip + 4)
        if (udpLen < 8 + 12 || ip + udpLen > n) return null
        val d = ip + 8
        val end = ip + udpLen
        val flags = u16(p, d + 2)
        if (flags and 0x8000 != 0 || (flags ushr 11) and 15 != 0 || u16(p, d + 4) != 1) return null
        val sb = StringBuilder()
        var i = d + 12
        while (true) {
            if (i >= end) return null
            val len = u8(p, i)
            if (len == 0) { i++; break }
            if (len > 63 || i + 1 + len > end) return null // no compression pointers in a question
            if (sb.isNotEmpty()) sb.append('.')
            for (k in 1..len) {
                val c = u8(p, i + k)
                if (c <= 32 || c >= 127 || c == '.'.code) return null
                sb.append(Character.toLowerCase(c.toChar()))
            }
            i += 1 + len
            if (sb.length > 253) return null
        }
        if (i + 4 > end || sb.isEmpty()) return null
        return Query(ip == 40, ip, u16(p, d), sb.toString(), u16(p, i), i + 4)
    }

    /** NXDOMAIN answer to [q]: same id and question, RD copied, RA set, no records. */
    fun nxdomain(p: ByteArray, q: Query): ByteArray {
        val d = q.ipHeader + 8
        val qLen = q.questionEnd - (d + 12)
        val dns = ByteArray(12 + qLen)
        dns[0] = p[d]; dns[1] = p[d + 1]
        val rd = u8(p, d + 2) and 0x01
        dns[2] = (0x80 or rd).toByte()       // QR=1, OPCODE=0, AA=0, TC=0, RD
        dns[3] = 0x83.toByte()                // RA=1, RCODE=3 (NXDOMAIN)
        dns[5] = 1                            // QDCOUNT=1
        System.arraycopy(p, d + 12, dns, 12, qLen)
        return udpReply(p, q.ipHeader, dns)
    }

    /** SERVFAIL for a query that could not be forwarded. */
    fun servfail(p: ByteArray, q: Query): ByteArray = nxdomain(p, q).also { out ->
        val u = if (q.v6) 40 else 20 // replies never carry IPv4 options
        out[u + 8 + 3] = 0x82.toByte() // RA=1, RCODE=2
        fixUdpChecksum(out, u)
    }

    /**
     * Wraps an upstream DNS [payload] as the reply to the original query packet [p]
     * (addresses and ports swapped). The payload id must already match the query.
     */
    fun udpReply(p: ByteArray, ipHeader: Int, payload: ByteArray): ByteArray {
        val v6 = ipHeader == 40
        val out = ByteArray(ipHeader + 8 + payload.size)
        if (v6) {
            System.arraycopy(p, 0, out, 0, 8)
            out[0] = 0x60; out[1] = 0; out[2] = 0; out[3] = 0
            val pl = 8 + payload.size
            out[4] = (pl ushr 8).toByte(); out[5] = pl.toByte()
            out[6] = 17; out[7] = 64
            System.arraycopy(p, 24, out, 8, 16)   // src = original dst
            System.arraycopy(p, 8, out, 24, 16)   // dst = original src
        } else {
            out[0] = 0x45; out[1] = 0
            val total = 20 + 8 + payload.size
            out[2] = (total ushr 8).toByte(); out[3] = total.toByte()
            out[6] = 0x40 // DF
            out[8] = 64; out[9] = 17
            System.arraycopy(p, 16, out, 12, 4)
            System.arraycopy(p, 12, out, 16, 4)
            val c = checksum(out, 0, 20, 0)
            out[10] = (c ushr 8).toByte(); out[11] = c.toByte()
        }
        val u = if (v6) 40 else 20
        out[u] = p[ipHeader + 2]; out[u + 1] = p[ipHeader + 3]       // src port = original dst port
        out[u + 2] = p[ipHeader]; out[u + 3] = p[ipHeader + 1]       // dst port = original src port
        val ulen = 8 + payload.size
        out[u + 4] = (ulen ushr 8).toByte(); out[u + 5] = ulen.toByte()
        System.arraycopy(payload, 0, out, u + 8, payload.size)
        fixUdpChecksum(out, u)
        return out
    }

    private fun fixUdpChecksum(out: ByteArray, u: Int) {
        out[u + 6] = 0; out[u + 7] = 0
        val v6 = u == 40
        val len = out.size - u
        var sum = if (v6) {
            sumWords(out, 8, 32) + len + 17
        } else {
            sumWords(out, 12, 8) + len + 17
        }
        sum += sumWords(out, u, len)
        var c = fold(sum).inv() and 0xFFFF
        if (c == 0) c = 0xFFFF
        out[u + 6] = (c ushr 8).toByte(); out[u + 7] = c.toByte()
    }

    /**
     * RST|ACK answering a TCP segment [p] (used for TCP/53 and DoT/853 to the virtual resolver, so
     * Android's opportunistic Private DNS falls back to plain DNS at once instead of timing out).
     * Returns null for non-TCP packets or packets that themselves carry RST.
     */
    fun tcpReset(p: ByteArray, n: Int): ByteArray? {
        val v = u8(p, 0) ushr 4
        val ip = when (v) { 4 -> (u8(p, 0) and 15) * 4; 6 -> 40; else -> return null }
        val proto = if (v == 4) u8(p, 9) else u8(p, 6)
        if (proto != 6 || n < ip + 20) return null
        val flags = u8(p, ip + 13)
        if (flags and 0x04 != 0) return null
        val dataOff = (u8(p, ip + 12) ushr 4) * 4
        val payload = if (v == 4) (u16(p, 2) - ip - dataOff) else (u16(p, 4) - dataOff)
        val seq = readU32(p, ip + 4)
        val ack = (seq + payload.coerceAtLeast(0) + (if (flags and 0x02 != 0) 1 else 0) + (if (flags and 0x01 != 0) 1 else 0)) and 0xFFFFFFFFL
        val t = if (v == 4) 20 else 40 // replies never carry IPv4 options
        val out = ByteArray(t + 20)
        if (v == 4) {
            out[0] = 0x45; out[2] = 0; out[3] = 40; out[6] = 0x40; out[8] = 64; out[9] = 6
            System.arraycopy(p, 16, out, 12, 4); System.arraycopy(p, 12, out, 16, 4)
            val c = checksum(out, 0, 20, 0); out[10] = (c ushr 8).toByte(); out[11] = c.toByte()
        } else {
            out[0] = 0x60; out[5] = 20; out[6] = 6; out[7] = 64
            System.arraycopy(p, 24, out, 8, 16); System.arraycopy(p, 8, out, 24, 16)
        }
        out[t] = p[ip + 2]; out[t + 1] = p[ip + 3]; out[t + 2] = p[ip]; out[t + 3] = p[ip + 1]
        val ourSeq = if (flags and 0x10 != 0) readU32(p, ip + 8) else 0L
        writeU32(out, t + 4, ourSeq)
        writeU32(out, t + 8, ack)
        out[t + 12] = 0x50
        out[t + 13] = 0x14 // RST|ACK
        val len = 20
        var sum = if (v == 4) sumWords(out, 12, 8) else sumWords(out, 8, 32)
        sum += len + 6 + sumWords(out, t, len)
        val c = fold(sum).inv() and 0xFFFF
        out[t + 16] = (c ushr 8).toByte(); out[t + 17] = c.toByte()
        return out
    }

    /** DNS payload (header..end) of a parsed UDP query. */
    fun payload(p: ByteArray, q: Query): ByteArray {
        val udpLen = u16(p, q.ipHeader + 4)
        return p.copyOfRange(q.ipHeader + 8, q.ipHeader + udpLen)
    }

    /**
     * Caps the EDNS(0) UDP payload size advertised in a query to [max] (default 1232, the DNS Flag Day
     * value), so forwarded answers fit the 1500-byte TUN MTU without fragmentation. Returns a copy.
     */
    fun clampEdns(query: ByteArray, max: Int = 1232): ByteArray {
        val d = query.copyOf()
        if (d.size < 12) return d
        val qd = u16(d, 4); val an = u16(d, 6); val ns = u16(d, 8); val ar = u16(d, 10)
        var i = 12
        fun skipName(): Boolean {
            while (i < d.size) {
                val len = u8(d, i)
                if (len == 0) { i++; return true }
                if (len and 0xC0 == 0xC0) { i += 2; return i <= d.size }
                i += 1 + len
            }
            return false
        }
        repeat(qd) { if (!skipName() || i + 4 > d.size) return d; i += 4 }
        repeat(an + ns + ar) { index ->
            if (!skipName() || i + 10 > d.size) return d
            val type = u16(d, i)
            val rdlen = u16(d, i + 8)
            if (type == 41 && index >= an + ns && u16(d, i + 2) > max) {
                d[i + 2] = (max ushr 8).toByte(); d[i + 3] = max.toByte()
            }
            i += 10 + rdlen
        }
        return d
    }

    /** Valid answer to the query [q]: same id, QR set, and matching Question (QNAME + QTYPE) when present. */
    fun isAnswerTo(resp: ByteArray, len: Int, q: Query): Boolean {
        if (len < 12 || u16(resp, 0) != q.id || (u8(resp, 2) and 0x80) == 0) return false
        val qd = u16(resp, 4)
        val an = u16(resp, 6)
        val rcode = u8(resp, 3) and 0x0F
        // Some upstreams omit the question on FORMERR/REFUSED/SERVFAIL (zero answers); never cacheable.
        if (qd == 0) return rcode != 0 && an == 0
        if (qd != 1) return false
        val sb = StringBuilder()
        var i = 12
        while (true) {
            if (i >= len) return false
            val l = u8(resp, i)
            if (l == 0) { i++; break }
            if (l > 63 || i + 1 + l > len) return false
            if (sb.isNotEmpty()) sb.append('.')
            for (k in 1..l) sb.append(Character.toLowerCase(u8(resp, i + k).toChar()))
            i += 1 + l
            if (sb.length > 253) return false
        }
        if (i + 4 > len) return false
        return sb.toString() == q.name && u16(resp, i) == q.qtype
    }

    /** TC bit of a DNS message. */
    fun isTruncated(resp: ByteArray): Boolean = resp.size >= 12 && (u8(resp, 2) and 0x02) != 0

    /** Header + question only, TC=1: tells the client the answer did not fit. */
    fun truncated(p: ByteArray, q: Query): ByteArray = nxdomain(p, q).also { out ->
        val u = if (q.v6) 40 else 20
        out[u + 8 + 2] = (0x82 or (u8(p, q.ipHeader + 8 + 2) and 0x01)).toByte() // QR, TC, RD
        out[u + 8 + 3] = 0x80.toByte() // RA, NOERROR
        fixUdpChecksum(out, u)
    }

    private fun readU32(b: ByteArray, i: Int): Long =
        ((u8(b, i).toLong() shl 24) or (u8(b, i + 1).toLong() shl 16) or (u8(b, i + 2).toLong() shl 8) or u8(b, i + 3).toLong())

    private fun writeU32(b: ByteArray, i: Int, v: Long) {
        b[i] = (v ushr 24).toByte(); b[i + 1] = (v ushr 16).toByte(); b[i + 2] = (v ushr 8).toByte(); b[i + 3] = v.toByte()
    }

    private fun sumWords(b: ByteArray, off: Int, len: Int): Long {
        var s = 0L
        var i = off
        while (i + 1 < off + len) { s += ((u8(b, i) shl 8) or u8(b, i + 1)).toLong(); i += 2 }
        if (i < off + len) s += (u8(b, i) shl 8).toLong()
        return s
    }

    private fun fold(sum: Long): Int {
        var s = sum
        while (s ushr 16 != 0L) s = (s and 0xFFFF) + (s ushr 16)
        return s.toInt()
    }

    private fun checksum(b: ByteArray, off: Int, len: Int, initial: Long): Int = fold(initial + sumWords(b, off, len)).inv() and 0xFFFF

    /** True when [sum] over a received packet's checksum field verifies (used in tests). */
    fun verifyUdpChecksum(p: ByteArray): Boolean {
        val v6 = u8(p, 0) ushr 4 == 6
        val u = if (v6) 40 else (u8(p, 0) and 15) * 4
        val len = p.size - u
        var sum = if (v6) sumWords(p, 8, 32) else sumWords(p, 12, 8)
        sum += len + 17 + sumWords(p, u, len)
        return fold(sum) == 0xFFFF
    }

    fun verifyTcpChecksum(p: ByteArray): Boolean {
        val v6 = u8(p, 0) ushr 4 == 6
        val t = if (v6) 40 else (u8(p, 0) and 15) * 4
        val len = p.size - t
        var sum = if (v6) sumWords(p, 8, 32) else sumWords(p, 12, 8)
        sum += len + 6 + sumWords(p, t, len)
        return fold(sum) == 0xFFFF
    }

    fun verifyIpv4HeaderChecksum(p: ByteArray): Boolean = fold(sumWords(p, 0, (u8(p, 0) and 15) * 4)) == 0xFFFF
}
