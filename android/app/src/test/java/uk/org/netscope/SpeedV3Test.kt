package uk.org.netscope

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sin

// Expected values come from the website's own code (src/lib/speed-v3.ts, src/lib/performance.ts)
// run on the same inputs, so the app and the site report the same numbers for the same samples.
class SpeedV3Test {
    @Test fun latencyMatchesWebsite() {
        val stats = SpeedV3.latency(listOf(10.0, 12.0, null, 11.0, 15.0, 9.0, 10.0))
        assertEquals(6, stats.responses)
        assertEquals(7, stats.attempts)
        assertEquals(10.5, stats.idle!!, 1e-9)
        assertEquals(3.25, stats.jitter!!, 1e-9)
        assertEquals(9.0, stats.minimum!!, 1e-9)
        assertNull(SpeedV3.latency(listOf(10.0, null, null, null)).idle)
    }

    @Test fun estimateTrimsWarmupAndOutliers() {
        val points = mutableListOf<ThroughputPoint>()
        var b = 0.0
        for (ms in 0..6000 step 100) {
            points += ThroughputPoint(ms.toDouble(), Math.round(b))
            b += 12500 * (if (ms < 800) 0.4 else 1.0) * (1 + 0.05 * sin(ms / 300.0)) * 100 / 8 * 8
        }
        val estimate = SpeedV3.estimate(points)!!
        assertEquals(20, estimate.slices.size)
        assertEquals(99.14216214285716, estimate.trimmed, 1e-6)
        assertNull(SpeedV3.estimate(points.take(10)))
    }

    @Test fun rampScalesLikeWebsite() {
        val ramp = SpeedV3.Ramp(10, 6)
        val seq = listOf(1000.0 to 5_000_000L, 2000.0 to 20_000_000L, 3000.0 to 40_000_000L, 4000.0 to 58_000_000L)
            .map { (ms, bytes) -> ramp.update(ms, bytes) }
        assertEquals(listOf(3, 4, 4, 4), seq)
        assertEquals(2, SpeedV3.Ramp(3, 2).count)
    }

    @Test fun sizingHelpersMatchWebsite() {
        assertEquals(300 * SpeedV3.MIB, SpeedV3.phaseBudget(30 * SpeedV3.MIB, 1500.0, 10, 1280 * SpeedV3.MIB))
        assertEquals(5_636_096L, SpeedV3.chunkSize(3_000_000, 400.0, 8 * SpeedV3.MIB))
        assertTrue(SpeedV3.steady(listOf(100.0, 101.0, 99.0, 100.0, 102.0, 98.0, 100.0, 101.0, 99.0, 100.0)))
        assertFalse(SpeedV3.steady(listOf(100.0, 150.0, 99.0, 100.0, 102.0, 98.0, 100.0, 101.0, 99.0, 100.0)))
    }

    @Test fun gradeAndScoreMatchWebsite() {
        val latency = LatencyStats(responses = 9, attempts = 10, idle = 20.0, jitter = 3.0, minimum = 18.0)
        val phases = listOf(PhaseStats(10000.0, 40, 41, 1), PhaseStats(9000.0, 30, 30, 0))
        assertEquals("C", SpeedV3.grade(20.0, 45.0, 80.0))
        assertEquals(91, SpeedV3.score(150.0, 30.0, latency, 45.0, 80.0, phases))
        // Too few loaded samples: no score, as on the website.
        assertNull(SpeedV3.score(150.0, 30.0, latency, 45.0, 80.0, listOf(PhaseStats(10000.0, 4, 4, 0), phases[1])))
        assertNull(SpeedV3.grade(20.0, 45.0, null))
    }
}
