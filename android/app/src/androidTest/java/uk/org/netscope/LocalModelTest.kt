package uk.org.netscope

import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LocalModelTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test fun fullWindowToLocalAlertAndFeedback() {
        org.junit.Assume.assumeTrue(context.packageName == "uk.org.netscope.mltest")
        val store = BehaviorStore
        store.init(context)
        store.reset(true)
        store.setNotifications(false)
        val key = ProfileKey("sample", 1, Link.WIFI)
        store.session(10, mapOf("sample" to key))
        val start = SystemClock.elapsedRealtime()
        try {
            fun interval(i: Int, factor: Int) {
                // 3.8x is below the existing 4x threshold.
                repeat(3 * factor) { flow ->
                    store.record(FlowDelta(0, "sample", 1, Link.WIFI, "", 443, 6, true, null, null,
                        null, 300_000L, 70_000L, 1, true, flow.toLong(), 10), true)
                }
                store.tick(start + i * WINDOW_MS)
            }
            for (i in 1..WARMUP) interval(i, 10)
            assertTrue(store.alerts.value.isEmpty())
            interval(13, 38)
            val event = store.alerts.value.single()
            assertTrue(event.compound)
            assertEquals(setOf(Metric.UPLOAD, Metric.DOWNLOAD, Metric.FLOWS), event.changes.map { it.metric }.toSet())
            store.review(event, true)
            store.awaitWrites()
            val saved = context.getSharedPreferences("behavior_v1", 0)
            val row = saved.getStringSet("alerts", null)!!.single()
            assertEquals(store.alerts.value.single(), BehaviorAlert.decode(row))
            interval(14, 38)
            assertEquals(1, store.alerts.value.size)
            store.review(store.alerts.value.single(), false)
            interval(15, 38)
            assertEquals(2, store.alerts.value.size)
            store.review()
            assertTrue(store.alerts.value.all { it.reviewed })
        } finally {
            store.reset(false)
            store.session(-1, emptyMap())
        }
        assertTrue(store.alerts.value.isEmpty() && store.profiles.value.isEmpty())
    }
}
