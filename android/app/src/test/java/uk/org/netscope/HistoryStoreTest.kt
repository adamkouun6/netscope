package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.time.ZoneId
import java.time.ZonedDateTime

class HistoryStoreTest {
    private val local = InetSocketAddress("10.88.0.1", 50000)

    @Test
    fun longLivedFlowAfterEvictionAndRestartDoesNotLoseOrDoubleCountBytes() {
        val backend = InMemoryHistoryBackend()
        val engine = HistoryEngine(backend, mode = HistoryMode.LOCAL_DISK)
        val log = ConnectionLog().apply { onDelta = engine::recordDelta }

        val now = 1_765_800_000_000L // aligned cleanly
        val firstEp = Endpoint(6, local, InetSocketAddress("93.184.216.34", 443))
        log.sent(firstEp, "app.video", Link.WIFI, 1, true, 100, now, true, "video.example.org", "SNI", 1234L)

        // Push 105 distinct short flows so firstEp is evicted from the 100-row visible UI list
        repeat(105) { i ->
            val ep = Endpoint(6, InetSocketAddress("10.88.0.1", 51000 + i), InetSocketAddress("1.1.1.1", 443))
            log.sent(ep, "app.browser", Link.WIFI, 1, true, 50, now + 100 + i, true, "web.example.org", "SNI", 5678L)
        }
        assertEquals(100, log.snapshot().size)

        // Now download 50,000 bytes on the evicted first flow!
        log.received(Endpoint(6, firstEp.remote, firstEp.local), 1, 50_000, now + 500)
        engine.flush(now + 1000)

        // Simulate app restart: new HistoryEngine reading from the same persistent backend
        val restarted = HistoryEngine(backend, mode = HistoryMode.LOCAL_DISK)
        val summary = restarted.summarize(Period.TODAY, Transport.WIFI, now + 2000, ZoneId.of("UTC"))

        assertEquals(50_000L, summary.totalRx)
        assertEquals(100L + 105L * 50L, summary.totalTx)
        assertEquals(106L, summary.totalFlows)
        assertEquals(106L, summary.knownDomainFlows)
        assertEquals(Usage(down = 50_000L, up = 100L), summary.byApp["app.video"])
        assertEquals(Usage(down = 0L, up = 5250L), summary.byApp["app.browser"])
    }

    @Test
    fun memoryOnlyModeNeverWritesToDisk() {
        val backend = InMemoryHistoryBackend()
        val engine = HistoryEngine(backend, mode = HistoryMode.MEMORY_ONLY)
        val log = ConnectionLog().apply { onDelta = engine::recordDelta }
        val ep = Endpoint(6, local, InetSocketAddress("8.8.8.8", 443))
        log.sent(ep, "app.a", Link.WIFI, 1, true, 120, 1_765_800_000_000L, true, "dns.google", "SNI")
        engine.flush()
        assertTrue(backend.hourly.isEmpty())
        assertTrue(backend.flows.isEmpty())
    }

    @Test
    fun pruningOldDetailsPreserves30DayHourlyRollups() {
        val backend = InMemoryHistoryBackend()
        val engine = HistoryEngine(backend, mode = HistoryMode.LOCAL_DISK, detailRetentionDays = 7, hourlyRetentionDays = 30)
        val log = ConnectionLog().apply { onDelta = engine::recordDelta }

        val day1 = 1_765_000_000_000L
        val day15 = day1 + 14 * HistoryEngine.DAY_MS
        val ep = Endpoint(6, local, InetSocketAddress("1.1.1.1", 443))
        log.sent(ep, "app.a", Link.CELL, 1, true, 1000, day1, true, "old.example.org", "SNI")
        engine.flush(day15)

        // 14-day-old flow detail must be pruned (>7d), while hourly rollup (<30d) stays intact
        assertTrue(backend.flows.isEmpty())
        val summary = engine.summarize(Period.MONTH, Transport.CELL, day15, ZoneId.of("UTC"))
        assertEquals(1000L, summary.totalTx)
        assertEquals(1L, summary.totalFlows)
    }

    @Test
    fun clearHistoryWipesPendingAndPersistedData() {
        val backend = InMemoryHistoryBackend()
        val engine = HistoryEngine(backend, mode = HistoryMode.LOCAL_DISK)
        val log = ConnectionLog().apply { onDelta = engine::recordDelta }
        val now = 1_765_800_000_000L
        val ep = Endpoint(6, local, InetSocketAddress("1.1.1.1", 443))
        log.sent(ep, "app.a", Link.WIFI, 1, true, 500, now, true, "a.example", "SNI")
        engine.flush(now)
        log.sent(ep, "app.a", Link.WIFI, 1, true, 300, now + 100, false, "a.example", "SNI")

        engine.clearAll()
        engine.flush(now + 200)
        assertTrue(backend.hourly.isEmpty())
        assertTrue(backend.flows.isEmpty())
    }

    @Test
    fun kyivTimezoneDayBoundaryIncludesOnlyTodayInLocalTime() {
        val backend = InMemoryHistoryBackend()
        val engine = HistoryEngine(backend, mode = HistoryMode.LOCAL_DISK)
        val log = ConnectionLog().apply { onDelta = engine::recordDelta }
        val kyiv = ZoneId.of("Europe/Kyiv")
        val beforeMidnight = ZonedDateTime.of(2026, 10, 25, 23, 30, 0, 0, kyiv).toInstant().toEpochMilli()
        val afterMidnight = ZonedDateTime.of(2026, 10, 26, 0, 15, 0, 0, kyiv).toInstant().toEpochMilli()

        val ep1 = Endpoint(6, local, InetSocketAddress("1.1.1.1", 443))
        val ep2 = Endpoint(6, InetSocketAddress("10.88.0.1", 50001), InetSocketAddress("1.1.1.1", 443))
        log.sent(ep1, "app.a", Link.WIFI, 1, true, 700, beforeMidnight, true)
        log.sent(ep2, "app.a", Link.WIFI, 1, true, 300, afterMidnight, true)
        engine.flush(afterMidnight + 1000)

        val today = engine.summarize(Period.TODAY, Transport.BOTH, afterMidnight + 1000, kyiv)
        assertEquals(300L, today.totalTx)
        val week = engine.summarize(Period.WEEK, Transport.BOTH, afterMidnight + 1000, kyiv)
        assertEquals(1000L, week.totalTx)
    }

    @Test
    fun synRetransmitDoesNotResetFlowOrDoubleCount() {
        val log = ConnectionLog()
        val ep = Endpoint(6, local, InetSocketAddress("1.1.1.1", 443))
        var newFlows = 0
        log.onDelta = { if (it.isNewFlow) newFlows++ }

        log.sent(ep, "app.a", Link.WIFI, 1, true, 60, 1000L, true)
        log.sent(ep, "app.a", Link.WIFI, 1, true, 60, 2000L, true) // SYN retransmit after 1s
        assertEquals(1, newFlows)
        assertEquals(120L, log.snapshot().single().usage.up)
    }

    @Test
    fun passiveDnsCacheParsesCompressedARecordAndExpires() {
        val cache = DnsCache()
        // Minimal DNS response: 1 question (api.example.com A IN), 1 answer (ptr 0xC00C -> 93.184.216.34, TTL 120)
        val dns = byteArrayOf(
            0x12, 0x34, 0x81.toByte(), 0x80.toByte(), // ID, Flags (QR=1, RCODE=0)
            0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, // QD=1, AN=1
            3, 'a'.code.toByte(), 'p'.code.toByte(), 'i'.code.toByte(),
            7, 'e'.code.toByte(), 'x'.code.toByte(), 'a'.code.toByte(), 'm'.code.toByte(), 'p'.code.toByte(), 'l'.code.toByte(), 'e'.code.toByte(),
            3, 'c'.code.toByte(), 'o'.code.toByte(), 'm'.code.toByte(), 0,
            0x00, 0x01, 0x00, 0x01, // QTYPE=A, QCLASS=IN
            0xC0.toByte(), 0x0C, // Pointer to offset 12
            0x00, 0x01, 0x00, 0x01, // TYPE=A, CLASS=IN
            0x00, 0x00, 0x00, 120, // TTL=120s
            0x00, 0x04, 93, 184.toByte(), 216.toByte(), 34
        )
        cache.ingestDnsPayload(dns, 0, dns.size, 10_000L)
        val ip = InetAddress.getByName("93.184.216.34")
        assertEquals("api.example.com", cache.lookup(ip, 50_000L))
        assertNull(cache.lookup(ip, 200_000L))
    }

    @Test
    fun multiSegmentTlsClientHelloReassemblesAcrossTwoTcpPackets() {
        fun u16(n: Int) = byteArrayOf((n shr 8).toByte(), n.toByte())
        val host = "pq.netscope.org.ua"
        val name = byteArrayOf(0) + u16(host.length) + host.toByteArray()
        val ext = u16(0) + u16(name.size + 2) + u16(name.size) + name
        val body = byteArrayOf(3, 3) + ByteArray(32) + byteArrayOf(0, 0, 2, 19, 1, 1, 0) + u16(ext.size) + ext
        val record = byteArrayOf(22, 3, 1) + u16(body.size + 4) + byteArrayOf(1, 0) + u16(body.size) + body

        val split = record.size / 2
        val header = ByteArray(40).apply { this[0] = 0x45; this[32] = 0x50 }
        val seg1 = header + record.copyOfRange(0, split)
        val seg2 = header + record.copyOfRange(split, record.size)

        val ep = Endpoint(6, local, InetSocketAddress("1.1.1.1", 443))
        val reassembler = TlsClientHelloReassembler()
        assertNull(reassembler.inspect(ep, seg1, seg1.size))
        assertEquals("pq.netscope.org.ua", reassembler.inspect(ep, seg2, seg2.size))
    }

    @Test
    fun partialPostQuantumClientHelloExtractsEarlySniSafely() {
        fun u16(n: Int) = byteArrayOf((n shr 8).toByte(), n.toByte())
        val host = "rr1.googlevideo.com"
        val name = byteArrayOf(0) + u16(host.length) + host.toByteArray()
        val sniExt = u16(0) + u16(name.size + 2) + u16(name.size) + name
        val pqKeyShareExt = u16(0x0033) + u16(1220) + ByteArray(1220) // large ML-KEM key share
        val exts = sniExt + pqKeyShareExt
        val body = byteArrayOf(3, 3) + ByteArray(32) + byteArrayOf(0, 0, 2, 19, 1, 1, 0) + u16(exts.size) + exts
        val handshake = byteArrayOf(1, 0) + u16(body.size) + body

        // Simulate first QUIC Initial UDP datagram carrying only first 500 bytes of 1300+ byte ClientHello
        val partial = parseClientHelloHandshake(handshake, 0, 500, allowPartial = true)
        assertEquals(TlsParseResult.Found("rr1.googlevideo.com"), partial)
    }
}
