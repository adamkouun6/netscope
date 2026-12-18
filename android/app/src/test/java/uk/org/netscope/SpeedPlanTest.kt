package uk.org.netscope

import org.junit.Assert.*
import org.junit.Test

class SpeedPlanTest {
    @Test fun autoFollowsTheNetworkLikeTheWebsite() {
        assertEquals(SpeedTestMode.FULL, SpeedPlans.resolve(SpeedPlan.AUTO, lowData = false))
        assertEquals(SpeedTestMode.ECO, SpeedPlans.resolve(SpeedPlan.AUTO, lowData = true))
        assertEquals(SpeedTestMode.FULL, SpeedPlans.resolve(SpeedPlan.FULL, lowData = true)) // manual choice wins
        assertEquals(1024, SpeedTestMode.FULL.capMiB)
        assertEquals(10, SpeedTestMode.FULL.durationSec)
        assertEquals(16, SpeedTestMode.ECO.capMiB)
    }

    @Test fun budgetsAndConfirmation() {
        assertEquals(listOf(16), SpeedPlans.budgets(SpeedTestMode.ECO))
        assertEquals(listOf(16, 32, 48, 128, 256, 512, 1024), SpeedPlans.budgets(SpeedTestMode.FULL))
        assertEquals(1024, SpeedPlans.budget(SpeedTestMode.FULL, null))
        assertEquals(256, SpeedPlans.budget(SpeedTestMode.FULL, 256))
        assertEquals(1024, SpeedPlans.budget(SpeedTestMode.FULL, 2560)) // not allowed for this mode
        assertFalse(SpeedPlans.needsConfirmation(1024))
        assertTrue(SpeedPlans.needsConfirmation(2560))
    }

    @Test fun oneSummaryLineWithoutRepeatedMiB() {
        assertEquals("≈10 с на кожен напрямок · до 1 ГіБ · сервер бачить IP", SpeedPlans.summary(SpeedPlan.AUTO, false, null, false))
        assertEquals("Мобільні дані · економний тест · до 16 МіБ", SpeedPlans.summary(SpeedPlan.AUTO, true, null, false))
        assertEquals("≈20 s per direction · up to 2.5 GiB · server sees IP", SpeedPlans.summary(SpeedPlan.LONG, false, null, true))
        assertEquals("2,5 ГіБ", SpeedPlans.size(2560, false))
        assertEquals("512 МіБ", SpeedPlans.size(512, false))
    }

    @Test fun rankingPenalisesAThrottledUploadLikeTheWebsite() {
        // Real case from the website: Hosting.in.ua 394/18 Mbps vs a balanced node on a 430/430 line.
        val ranked = SpeedPlans.rank(listOf(
            SpeedPlans.Candidate("hosting", ms = 6.0, mbps = 394.0, upMbps = 18.0),
            SpeedPlans.Candidate("kyiv", ms = 9.0, mbps = 380.0, upMbps = 410.0),
        ))
        assertEquals("kyiv", ranked.first().id)
        // Unreachable nodes go last; nodes without throughput go after measured ones.
        val r2 = SpeedPlans.rank(listOf(
            SpeedPlans.Candidate("down", ms = null, mbps = null),
            SpeedPlans.Candidate("noprobe", ms = 5.0, mbps = null),
            SpeedPlans.Candidate("ok", ms = 30.0, mbps = 100.0),
        ))
        assertEquals(listOf("ok", "noprobe", "down"), r2.map { it.id })
    }
}
