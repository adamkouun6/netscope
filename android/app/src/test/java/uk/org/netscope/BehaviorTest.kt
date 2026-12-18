package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class BehaviorTest {
    private val key = ProfileKey("app", 21, Link.WIFI)
    private val d = FlowDelta(0, "app", 21, Link.WIFI, "example", 443, 6, true,
        null, null, null, 5, 10, 1, true, 1)
    private val baseline = Sample(1, 100, 1000, 5, 0)
    private val spike = Sample(2, 9_000_000, 50_000_000, 350, 8_000_000)

    @Test fun onlyEligibleAllowedTrafficCounts() {
        val window = BehaviorWindow()
        window.begin(1, mapOf("app" to key), 0)
        window.record(2, d, false)
        window.record(1, d.copy(allowed = false), false)
        window.record(1, d.copy(pkg = "other"), false)
        window.record(1, d.copy(installTime = 22), false)
        window.record(1, d.copy(link = Link.CELL), false)
        window.record(1, d, false)
        window.record(1, d.copy(isNewFlow = false), true)
        assertTrue(window.finish(WINDOW_MS - 1, 10).isEmpty())
        assertEquals(Sample(10, 20, 10, 1, 10), window.finish(WINDOW_MS, 10)[key])
        assertTrue(window.finish(2 * WINDOW_MS, 20).isEmpty())
    }

    @Test fun pausesAndLongGapsAreNotTrainingData() {
        val w = BehaviorWindow()
        w.begin(1, mapOf("app" to key), 0)
        w.record(1, d, false)
        w.begin(2, mapOf("app" to key), 100)
        assertTrue(w.finish(WINDOW_MS + 100, 10).isEmpty())
        w.record(2, d, false)
        assertTrue(w.finish(WINDOW_MS * 4, 30).isEmpty())
    }

    @Test fun noAlarmDuringWarmupOrForTinySpikes() {
        assertTrue(Profile(List(11) { baseline } + spike).changes().isEmpty())
        assertTrue(Profile(List(12) { baseline } + Sample(2, 10000, 20000, 50, 2000)).changes().isEmpty())
    }

    @Test fun robustAgainstOneOutlierAndAdaptsToNewNormal() {
        val p = Profile(List(11) { baseline } + spike + spike)
        assertEquals(Metric.entries.toList(), p.changes().map { it.metric })
        assertEquals(100L, p.changes().first().usual)
        assertTrue(Profile(p.samples + List(15) { spike }).changes().isEmpty())
    }

    @Test fun retentionAndIsolation() {
        var profiles = mapOf(key to Profile(List(49) { baseline }))
        profiles = advanceProfiles(profiles, mapOf(key to spike, key.copy(link = Link.CELL) to spike,
            key.copy(installed = 41) to spike), 2)
        assertEquals(49, profiles.getValue(key).samples.size)
        assertEquals(3, profiles.size)
        assertTrue(profiles.getValue(key.copy(installed = 41)).changes().isEmpty())
        assertTrue(advanceProfiles(profiles, emptyMap(), RETENTION_MS + 2).isEmpty())
    }
}
