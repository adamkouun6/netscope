package uk.org.netscope

import java.net.InetSocketAddress
import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class PerformanceTest {
    private val ep = Endpoint(6, InetSocketAddress("10.0.0.1", 54002), InetSocketAddress("192.0.2.1", 443))
    private val now = 1_765_800_000_000L

    @Test fun directReaderReusesImmutableKeyAndReversesRx() {
        val buf = ByteBuffer.allocateDirect(1500)
        buf.put(0, 0x45).put(9, 6).putInt(12, 0x0a000001).putInt(16, 0xc0000201.toInt())
        buf.putShort(20, 54002.toShort()).putShort(22, 443)
        val reader = EndpointReader()
        val first = reader.read(buf, 40)
        assertEquals(ep, first)
        buf.position(40)
        assertSame(first, reader.read(buf, 40))
        assertEquals(Endpoint(6, ep.remote, ep.local), EndpointReader(true).read(buf, 40))
        buf.putShort(22, 80)
        assertEquals(80, reader.read(buf, 40)!!.remote.port)
        assertEquals(443, first!!.remote.port)
        buf.putShort(6, 0x2000)
        assertNull(reader.read(buf, 40))
        buf.putShort(6, 1)
        assertNull(reader.read(buf, 40))
        buf.putShort(6, 0x4000)
        assertNotNull(reader.read(buf, 40))
    }

    @Test fun ipv6KeyUsesBothHalvesOfBothAddresses() {
        val b = ByteBuffer.allocate(60).put(0, 0x60).put(6, 17)
        b.put(8, 0x20).put(24, 0x20)
        val r = EndpointReader()
        for (i in listOf(9, 23, 25, 39)) {
            val prior = r.read(b, 60)
            b.put(i, 1)
            assertNotEquals(prior, r.read(b, 60))
        }
        b.put(6, 44)
        assertNull(r.read(b, 60))
    }

    @Test fun negativeOwnerExpiresAndNewTcpIsRechecked() {
        val cache = OwnerCache()
        assertNull(cache.resolve(ep, false, 0) { null })
        assertNull(cache.resolve(ep, false, 249) { error("early lookup") })
        assertEquals("one", cache.resolve(ep, false, 250) { "one" })
        assertEquals("two", cache.resolve(ep, true, 251) { "two" })
        assertEquals("two", cache.resolve(ep, true, 252) { error("retransmit") })
        cache.close(ep)
        assertEquals("three", cache.resolve(ep, false, 253) { "three" })
        assertEquals("four", cache.resolve(ep, false, 30253) { "four" })
    }

    @Test fun ringDoesNotRepeatStaleSlots() {
        val w = ActivityWindow()
        w.record(0, 30)
        w.record(INTERVAL * 11, 12)
        assertEquals(42L, w.values(INTERVAL * 11).sum())
        assertEquals(12L, w.values(INTERVAL * 12).sum())
        w.record(INTERVAL * 12, 20)
        assertEquals(32L, w.values(INTERVAL * 12).sum())
        w.clear()
        assertEquals(0L, w.values(INTERVAL * 12).sum())
    }

    @Test fun oldMetadataCannotModifyNewConnection() {
        val log = ConnectionLog()
        val old = log.sent(ep,"a",Link.WIFI,1,true,40,now,true)
        val current = log.sent(ep,"a",Link.WIFI,2,true,30,now,true)
        log.enrich(ep, old, "old.example", "DNS", "DE")
        assertNull(log.snapshot().single().domain)
        log.enrich(ep, current, "new.example", "DNS", "UA")
        val snap = log.snapshot().single()
        log.receivedKey(ep, 2, 100, now + 1)
        assertEquals("new.example",snap.domain)
        assertEquals(0L, snap.usage.down)
        assertEquals(100L, log.snapshot().single().usage.down)
    }

    @Test fun notificationTracksRemainingUnread() {
        val key = ProfileKey("a", 1, Link.WIFI)
        val change = Change(Metric.DOWNLOAD, 20, 300)
        val first = BehaviorAlert(key, now, listOf(change))
        val next = first.copy(time = now + 1)
        assertEquals(2 to now + 1, noticeState(listOf(next, first), true))
        assertEquals(1 to now, noticeState(listOf(next.copy(reviewed = true), first), true))
        assertEquals(0 to 0L, noticeState(listOf(first.copy(reviewed = true)), true))
        assertEquals(0 to 0L, noticeState(listOf(first), false))
    }

    @Test fun failedBatchRetriedOnceAndPruneIsHourly() {
        val real = InMemoryHistoryBackend()
        var attempts = 0
        var prunes = 0
        val flaky = object : HistoryBackend by real {
            override fun writeBatch(rows: List<HourlyRow>, flows: List<Connection>, installs: Map<Long, Long>, ids: List<Long>) {
                if (++attempts == 1) error("temporary write failure")
                real.writeBatch(rows,flows,installs,ids)
            }
            override fun prune(detailsCutoffMs: Long, hourlyCutoffUtc: Long) { prunes++ }
        }
        val engine = HistoryEngine(flaky, HistoryMode.LOCAL_DISK)
        val log = ConnectionLog().apply { onDelta = engine::recordDelta }
        log.sent(ep,"a",Link.WIFI,1,true,10,now,false)
        assertThrows(IllegalStateException::class.java) { engine.flush(now) }
        repeat(3) {
            log.sent(ep,"a",Link.WIFI,1,true,5,now + 1,false)
            engine.flush(now + 1)
        }
        assertEquals(25L, real.hourly.values.single().txBytes)
        assertEquals(25L, real.flows.values.single().usage.up)
        assertEquals(1,prunes)
        engine.flush(now + HistoryEngine.HOUR_MS + 1)
        assertEquals(2,prunes)
    }
}
