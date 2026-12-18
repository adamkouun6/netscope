package uk.org.netscope

import java.net.InetSocketAddress
import java.time.ZoneId
import java.util.concurrent.Executors
import org.junit.Assert.*
import org.junit.Test

class AuditRegressionTest {
    private val db = InMemoryHistoryBackend()
    private val engine = HistoryEngine(db, HistoryMode.LOCAL_DISK)
    private val now = 1765800000000L
    private fun log() = ConnectionLog().apply { onDelta = engine::recordDelta }
    private fun send(log: ConnectionLog, pkg: String, bytes: Int, domain: String? = null, port: Int = 50000) {
        val ep = Endpoint(6, InetSocketAddress("10.0.0.1", port), InetSocketAddress("192.0.2.1", 443))
        log.sent(ep, pkg, Link.WIFI, 1, true, bytes, now, false, domain)
    }

    @Test fun independentWritersDoNotMixApps() {
        send(log(), "A", 100)
        engine.flush(now)
        send(log(), "B", 200)
        engine.flush(now)
        assertEquals(mapOf("A" to 100L, "B" to 200L), db.flows.values.associate { it.pkg to it.usage.total })
    }

    @Test fun idleHistoryExpires() {
        send(log(), "A", 100)
        engine.flush(now)
        engine.flush(now + 31 * HistoryEngine.DAY_MS)
        assertTrue(db.flows.isEmpty() && db.hourly.isEmpty())
    }

    @Test fun lateDomainReassignsPreviousFlush() {
        val log = log()
        send(log, "A", 100)
        engine.flush(now)
        send(log, "A", 200, "late.example")
        val summary = engine.summarize(Period.TODAY, Transport.BOTH, now, ZoneId.of("UTC"))
        assertEquals(300L, summary.totalBytes)
        assertEquals(1L, summary.knownDomainFlows)
        assertEquals(300L, summary.topDomains.single().total)
    }

    @Test fun frequentSmallFlowsRemainAvailableForRanking() {
        val log = log()
        repeat(10) { send(log, "A", 10000, "big$it.example", 50000 + it) }
        repeat(100) { send(log, "B", 10, "small.example", 51000 + it) }
        val summary = engine.summarize(Period.TODAY, Transport.BOTH, now, ZoneId.of("UTC"))
        assertEquals("small.example", summary.topDomains.maxBy { it.count }.key)
    }

    @Test fun parallelTransfersRespectEveryBudget() {
        val executor = Executors.newFixedThreadPool(4)
        try {
            for (mode in SpeedTestMode.entries) {
                val cap = mode.capMiB * 1024L * 1024
                fun drain(bytes: Long, chunk: Int): Long {
                    val budget = ByteBudget(bytes)
                    return List(4) {
                        executor.submit<Long> {
                            var total = 0L
                            while (true) {
                                val n = budget.claim(chunk)
                                if (n == 0) break
                                total += n
                            }
                            total
                        }
                    }.sumOf { it.get() }
                }
                val down = drain(cap * 2 / 3, 65536)
                assertEquals(cap, down + drain(cap - down, 1024 * 1024))
            }
        } finally {
            executor.shutdownNow()
        }
    }
}
