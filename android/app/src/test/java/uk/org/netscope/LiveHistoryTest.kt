package uk.org.netscope.live

import org.junit.Assert.*
import org.junit.Test

class LiveHistoryTest {
    @Test fun standaloneSpeedOnlyAppliesToTheSameNetworkForFifteenMinutes() {
        val sample = RecentSpeed(8L, 123L, 125.0, 10.0)
        assertTrue(sample.validFor(8L, 123L))
        assertTrue(sample.validFor(8L, 1022L))
        assertFalse(sample.validFor(8L, 1023L))
        assertFalse(sample.validFor(8L, 122L))
        assertFalse(sample.validFor(9L, 124L))
        assertFalse(sample.validFor(null, 124L))
        assertFalse(sample.copy(up = Double.NaN).validFor(8L, 124L))
        assertFalse(sample.copy(down = 0.0).validFor(8L, 124L))
        assertEquals(.65 * LiveScore.speed(125.0, 250.0) + .35 * LiveScore.speed(10.0, 50.0), sample.score, .001)
    }

    @Test fun windowsExpireAndWeightSparseBuckets() {
        val history = LiveHistory()
        for (time in 0L..60) history.record(time,Health.ONLINE,mapOf(Metric.INTERNET_RTT to time.toDouble()))
        val now = history.snapshot(60,Window.NOW).lines.getValue(Metric.INTERNET_RTT)
        assertEquals(60,now.points.size)
        assertEquals(1.0,now.min,0.0)
        assertEquals(30.5,now.avg,0.0)
        val five = history.snapshot(60,Window.FIVE).lines.getValue(Metric.INTERNET_RTT)
        assertEquals(13,five.points.size)
        assertEquals(30.0,five.avg,0.0)
        assertEquals(60.0,five.max,0.0)
        assertTrue(history.snapshot(86500,Window.DAY).lines.isEmpty())
    }

    @Test fun gapsAreInactiveAndSpeedIsSparse() {
        val history = LiveHistory()
        history.record(1,Health.ONLINE,mapOf(Metric.DOWNLOAD to 12.0))
        history.record(5,Health.OFFLINE,emptyMap())
        val line=history.snapshot(5,Window.NOW)
        assertEquals(60.0,line.states[Health.INACTIVE.ordinal],0.0)
        assertEquals(20.0,line.states[Health.OFFLINE.ordinal],0.0)
        assertEquals(1,line.lines.getValue(Metric.DOWNLOAD).points.size)
    }

    @Test fun coverageIsIndependentOfAvailability() {
        val history = LiveHistory()
        assertNull(history.snapshot(0,Window.NOW).availability)
        history.record(1, Health.ONLINE, emptyMap())
        history.record(3, Health.DEGRADED, emptyMap())
        history.record(6, Health.UNRESPONSIVE, emptyMap())
        val snapshot = history.snapshot(6, Window.NOW)
        assertEquals(5.0, snapshot.coverage, 0.001)
        assertEquals(200.0 / 3, snapshot.availability!!, 0.001)
        assertEquals(1.0, history.snapshot(6,Window.FIVE).coverage, 0.001)
    }

    @Test fun jitterDoesNotCrossTimeout() {
        val window=DelayWindow()
        assertNull(window.add(10.0).jitter)
        window.add(13.0)
        window.add(null)
        val sample=window.add(100.0)
        assertEquals(3.0,sample.jitter!!,0.0)
        assertEquals(25.0,sample.loss,0.0)
        assertEquals(356.0,sample.lag!!,0.0)
        repeat(30) { window.add(12.0) }
        assertEquals(0.0,window.add(12.0).loss,0.0)
    }

    @Test fun missingSpeedRedistributesWeights() {
        assertEquals(90.0,LiveScore.total(80.0,100.0,null),0.0)
        assertEquals(82.0,LiveScore.total(80.0,100.0,50.0),0.0)
        assertEquals(100.0,LiveScore.speed(999.0,250.0),0.0)
    }
}
