package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class DnsPacketTest {
    private fun qname(name: String): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        for (label in name.split('.')) { out.write(label.length); out.write(label.toByteArray()) }
        out.write(0)
        return out.toByteArray()
    }

    private fun dnsQuery(name: String, id: Int = 0x1234, qtype: Int = 1): ByteArray {
        val q = qname(name)
        val d = ByteArray(12 + q.size + 4)
        d[0] = (id ushr 8).toByte(); d[1] = id.toByte(); d[2] = 0x01 // RD
        d[5] = 1
        System.arraycopy(q, 0, d, 12, q.size)
        d[12 + q.size + 1] = qtype.toByte(); d[12 + q.size + 3] = 1
        return d
    }

    private fun ipv4Udp(dns: ByteArray, dst: ByteArray = DnsPacket.VIRTUAL_DNS_V4, dport: Int = 53): ByteArray {
        val p = ByteArray(28 + dns.size)
        p[0] = 0x45; val total = p.size; p[2] = (total ushr 8).toByte(); p[3] = total.toByte()
        p[8] = 64; p[9] = 17
        byteArrayOf(10, 88, 0, 1).copyInto(p, 12); dst.copyInto(p, 16)
        p[20] = (40000 ushr 8).toByte(); p[21] = 40000.toByte(); p[22] = (dport ushr 8).toByte(); p[23] = dport.toByte()
        val ulen = 8 + dns.size; p[24] = (ulen ushr 8).toByte(); p[25] = ulen.toByte()
        dns.copyInto(p, 28)
        return p
    }

    private fun ipv6Udp(dns: ByteArray): ByteArray {
        val p = ByteArray(48 + dns.size)
        p[0] = 0x60; val pl = 8 + dns.size; p[4] = (pl ushr 8).toByte(); p[5] = pl.toByte(); p[6] = 17; p[7] = 64
        byteArrayOf(0xfd.toByte(), 0x88.toByte(), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1).copyInto(p, 8)
        DnsPacket.VIRTUAL_DNS_V6.copyInto(p, 24)
        p[40] = (40001 ushr 8).toByte(); p[41] = 40001.toByte(); p[43] = 53
        p[44] = (pl ushr 8).toByte(); p[45] = pl.toByte()
        dns.copyInto(p, 48)
        return p
    }

    private fun u16(b: ByteArray, i: Int) = ((b[i].toInt() and 255) shl 8) or (b[i + 1].toInt() and 255)

    @Test fun parsesQueriesAndRecognisesTheVirtualResolver() {
        val p = ipv4Udp(dnsQuery("Ads.Example.COM", qtype = 28))
        val q = DnsPacket.parseQuery(p, p.size)!!
        assertEquals("ads.example.com", q.name)
        assertEquals(0x1234, q.id)
        assertEquals(28, q.qtype)
        assertTrue(DnsPacket.isVirtualDns(p, p.size))
        val other = ipv4Udp(dnsQuery("a.b"), byteArrayOf(8, 8, 8, 8))
        assertFalse(DnsPacket.isVirtualDns(other, other.size))
        assertNotNull(DnsPacket.parseQuery(other, other.size))
        val v6 = ipv6Udp(dnsQuery("x.example.org"))
        assertEquals("x.example.org", DnsPacket.parseQuery(v6, v6.size)!!.name)
        assertTrue(DnsPacket.isVirtualDns(v6, v6.size))
    }

    @Test fun rejectsResponsesNonDnsAndMalformedPackets() {
        val resp = dnsQuery("a.example.com").also { it[2] = 0x81.toByte() }
        val p1 = ipv4Udp(resp)
        assertNull(DnsPacket.parseQuery(p1, p1.size))
        val p2 = ipv4Udp(dnsQuery("a.example.com"), dport = 5353)
        assertNull(DnsPacket.parseQuery(p2, p2.size))
        val p3 = ipv4Udp(dnsQuery("a.example.com"))
        assertNull(DnsPacket.parseQuery(p3, p3.size - 6)) // truncated question
        val ptr = dnsQuery("a.example.com").also { it[12] = 0xC0.toByte() } // compression pointer in question
        val p4 = ipv4Udp(ptr)
        assertNull(DnsPacket.parseQuery(p4, p4.size))
    }

    @Test fun nxdomainIsAValidSwappedReply() {
        val p = ipv4Udp(dnsQuery("ads.example.com"))
        val q = DnsPacket.parseQuery(p, p.size)!!
        val r = DnsPacket.nxdomain(p, q)
        assertTrue(DnsPacket.verifyIpv4HeaderChecksum(r))
        assertTrue(DnsPacket.verifyUdpChecksum(r))
        assertArrayEquals(DnsPacket.VIRTUAL_DNS_V4, r.copyOfRange(12, 16))
        assertArrayEquals(byteArrayOf(10, 88, 0, 1), r.copyOfRange(16, 20))
        assertEquals(53, u16(r, 20)); assertEquals(40000, u16(r, 22))
        assertEquals(0x1234, u16(r, 28))
        assertEquals(0x8183, u16(r, 30)) // QR, RD, RA, NXDOMAIN
        assertEquals(1, u16(r, 32)); assertEquals(0, u16(r, 34))
        assertEquals(r.size, u16(r, 2))
        // Question echoed byte for byte.
        assertArrayEquals(p.copyOfRange(40, p.size), r.copyOfRange(40, r.size))
        val sf = DnsPacket.servfail(p, q)
        assertEquals(0x8182, u16(sf, 30))
        assertTrue(DnsPacket.verifyUdpChecksum(sf))
    }

    @Test fun ipv6RepliesCarryAValidChecksum() {
        val p = ipv6Udp(dnsQuery("ads.example.com"))
        val q = DnsPacket.parseQuery(p, p.size)!!
        val r = DnsPacket.nxdomain(p, q)
        assertEquals(6, (r[0].toInt() and 0xF0) ushr 4)
        assertEquals(r.size - 40, u16(r, 4))
        assertTrue(DnsPacket.verifyUdpChecksum(r))
        val upstream = byteArrayOf(0x12, 0x34, 0x81.toByte(), 0x80.toByte(), 0, 1, 0, 0, 0, 0, 0, 0)
        val fwd = DnsPacket.udpReply(p, q.ipHeader, upstream)
        assertTrue(DnsPacket.verifyUdpChecksum(fwd))
        assertArrayEquals(upstream, fwd.copyOfRange(48, fwd.size))
    }

    @Test fun ednsSizeIsClampedForTheTunnel() {
        val base = dnsQuery("big.example.com")
        val opt = byteArrayOf(0, 0, 41, 0x10, 0, 0, 0, 0, 0, 0, 0) // root, OPT, UDP 4096, ttl 0, rdlen 0
        val q = (base + opt).also { it[11] = 1 } // ARCOUNT = 1
        val c = DnsPacket.clampEdns(q)
        assertEquals(1232, u16(c, base.size + 3))
        assertEquals(4096, u16(q, base.size + 3)) // original untouched
        val small = (base + opt).also { it[11] = 1; it[base.size + 3] = 2; it[base.size + 4] = 0 } // 512
        assertEquals(512, u16(DnsPacket.clampEdns(small), base.size + 3))
        assertArrayEquals(base, DnsPacket.clampEdns(base)) // no OPT: unchanged
    }

    @Test fun answersAreMatchedToTheirQueryAndTruncationIsSignalled() {
        val p = ipv4Udp(dnsQuery("a.example.com"))
        val q = DnsPacket.parseQuery(p, p.size)!!
        val good = dnsQuery("A.Example.COM").also { it[2] = 0x81.toByte(); it[3] = 0x80.toByte() }
        assertTrue(DnsPacket.isAnswerTo(good, good.size, q))
        // Mismatched TxID, query bit, QNAME, or QTYPE must be rejected.
        assertFalse(DnsPacket.isAnswerTo(good.copyOf().also { it[1] = 0 }, good.size, q))
        assertFalse(DnsPacket.isAnswerTo(good.copyOf().also { it[2] = 0x01 }, good.size, q))
        val wrongName = dnsQuery("evil.example.com").also { it[2] = 0x81.toByte(); it[3] = 0x80.toByte() }
        assertFalse(DnsPacket.isAnswerTo(wrongName, wrongName.size, q))
        val wrongType = dnsQuery("a.example.com", qtype = 28).also { it[2] = 0x81.toByte(); it[3] = 0x80.toByte() }
        assertFalse(DnsPacket.isAnswerTo(wrongType, wrongType.size, q))
        // Error response without question (e.g. FORMERR, ANCOUNT=0) is allowed, but uncacheable answers with QDCOUNT=0 are rejected.
        val formerr = byteArrayOf(0x12, 0x34, 0x81.toByte(), 0x81.toByte(), 0, 0, 0, 0, 0, 0, 0, 0)
        assertTrue(DnsPacket.isAnswerTo(formerr, formerr.size, q))
        val spoofedNoQuestion = byteArrayOf(0x12, 0x34, 0x81.toByte(), 0x80.toByte(), 0, 0, 0, 1, 0, 0, 0, 0)
        assertFalse(DnsPacket.isAnswerTo(spoofedNoQuestion, spoofedNoQuestion.size, q))
        val tc = DnsPacket.truncated(p, q)
        assertTrue(DnsPacket.isTruncated(tc.copyOfRange(28, tc.size)))
        assertFalse(DnsPacket.isTruncated(good))
        assertEquals(0x8380, u16(tc, 30)) // QR, TC, RD, RA, NOERROR
        assertTrue(DnsPacket.verifyUdpChecksum(tc))
        assertArrayEquals(DnsPacket.payload(p, q), p.copyOfRange(28, p.size))
    }

    @Test fun tcpResetAnswersSynToDot() {
        val p = ByteArray(40)
        p[0] = 0x45; p[3] = 40; p[8] = 64; p[9] = 6
        byteArrayOf(10, 88, 0, 1).copyInto(p, 12); DnsPacket.VIRTUAL_DNS_V4.copyInto(p, 16)
        p[20] = 0x9c.toByte(); p[21] = 0x40; p[22] = 0x03; p[23] = 0x55.toByte() // 40000 -> 853
        p[24] = 0; p[25] = 0; p[26] = 0x10; p[27] = 0 // seq 4096
        p[32] = 0x50; p[33] = 0x02 // SYN
        val r = DnsPacket.tcpReset(p, p.size)!!
        assertTrue(DnsPacket.verifyIpv4HeaderChecksum(r))
        assertEquals(853, u16(r, 20)); assertEquals(40000, u16(r, 22))
        assertEquals(4097, (u16(r, 28) shl 16) or u16(r, 30)) // ack = seq + 1 for SYN
        assertEquals(0x14, r[33].toInt() and 0xFF) // RST|ACK
        assertTrue(DnsPacket.verifyTcpChecksum(r))
        // A RST is never answered.
        p[33] = 0x04
        assertNull(DnsPacket.tcpReset(p, p.size))
    }
}
