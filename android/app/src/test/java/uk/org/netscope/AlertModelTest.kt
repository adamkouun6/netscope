package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class AlertModelTest {
    private val key = ProfileKey("demo", 42, Link.CELL)
    private val change = Change(Metric.UPLOAD, 10, 100)
    private val event = BehaviorAlert(key, 100, listOf(change), true, 120)
    private val base = Sample(1, 2_000_000, 8_000_000, 30, 0)
    private fun profile(last: Sample) = Profile(List(WARMUP) { base } + last)

    @Test fun legacyFeedbackSurvivesUpgrade() {
        val old = "demo|42|CELL|100|true|120|UPLOAD,10,100"
        assertEquals(event, BehaviorAlert.decode(old))
        val combined = event.copy(compound = true)
        assertEquals(combined, BehaviorAlert.decode(combined.encode()))
        assertNull(BehaviorAlert.decode("broken"))
    }

    @Test fun feedbackIsLimitedByInstallationNetworkTimeAndMagnitude() {
        val alerts = listOf(event)
        fun visible(k: ProfileKey = key, t: Long = 130, c: Change = change) =
            alerts.unexplained(k, listOf(c), t).isNotEmpty()
        assertFalse(visible())
        assertTrue(visible(key.copy(installed = 43)))
        assertTrue(visible(key.copy(link = Link.WIFI)))
        assertTrue(visible(t = 120 + FEEDBACK_MS))
        assertTrue(visible(c = change.copy(actual = 101)))
        assertTrue(visible(c = change.copy(metric = Metric.FLOWS)))
    }

    @Test fun expireAndBoundAlerts() {
        val list = (0..150).map { event.copy(time = it.toLong()) }
        assertEquals(100, list.recent(150).size)
        assertEquals(150L, list.recent(150).first().time)
        assertTrue(list.recent(150 + RETENTION_MS).isEmpty())
    }

    @Test fun noCompoundForWarmupOrCorrelatedUploadAlone() {
        val upload = base.copy(sent = 10_000_000, idleSent = 10_000_000)
        assertTrue(profile(upload).detectCompound().compound.isEmpty())
        assertTrue(Profile(listOf(upload)).detectCompound().changes().isEmpty())
        assertEquals(2, profile(upload).detectCompound().changes().size)
    }

    @Test fun ruleAddsCompoundFindingButNeverRemovesExistingSpike() {
        val input = profile(base.copy(sent = 6_000_000, flows = 90))
        assertTrue(input.changes().isEmpty())
        val result = input.detectCompound()
        assertEquals(2, result.finding(key, emptyList(), 130).size)
        val approved = event.copy(changes = listOf(change.copy(actual = 6_000_000)))
        assertTrue(result.finding(key, listOf(approved), 130).isEmpty())
        val strong = profile(base.copy(sent = 20_000_000, flows = 89))
        assertEquals(listOf(Metric.UPLOAD), strong.detectCompound().changes().map { it.metric })
    }

    @Test fun compoundOnlyPersistsUntilNextActiveWindow() {
        val p = profile(base.copy(sent = 6_000_000, flows = 90)).detectCompound()
        assertEquals(p, advanceProfiles(mapOf(key to p), emptyMap(), 2)[key])
        assertTrue(advanceProfiles(mapOf(key to p), mapOf(key to base), 2).getValue(key).changes().isEmpty())
    }
}
