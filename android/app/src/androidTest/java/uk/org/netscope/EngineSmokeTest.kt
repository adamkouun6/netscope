package uk.org.netscope

import android.app.NotificationManager
import android.os.SystemClock
import androidx.test.platform.app.InstrumentationRegistry
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

class EngineSmokeTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    @Test fun nativeEndUnblocksDirectReadAndReleasesEngine() {
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        assertTrue(NativeStack.available)
        val pool = Executors.newSingleThreadExecutor()
        try {
            repeat(5) {
                val handle = NativeStack.begin(TUN_MTU)
                assertTrue(handle > 0L)
                try {
                    assertEquals(6, NativeStack.counters(handle).size)
                    assertEquals(-2, NativeStack.pull(handle, ByteBuffer.allocateDirect(8)))
                    val result = pool.submit<Int> { NativeStack.pull(handle, ByteBuffer.allocateDirect(TUN_MTU)) }
                    SystemClock.sleep(40)
                    assertFalse(result.isDone)
                    NativeStack.end(handle)
                    assertEquals(0, result.get(2, TimeUnit.SECONDS))
                } finally {
                    NativeStack.end(handle)
                }
            }
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun diskAggregationAndProfileRemoval() {
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        val history = HistoryStore.get(context)
        val log = ConnectionLog().apply { disk = history }
        val ep = Endpoint(6, InetSocketAddress("10.0.0.1", 40001), InetSocketAddress("192.0.2.3", 443))
        val now = System.currentTimeMillis()
        history.setDiskEnabled(true)
        try {
            repeat(1000) {
                log.sent(ep, "demo", Link.WIFI, 1, true, 30, now, false)
                log.receivedKey(ep, 1, 50, now)
            }
            val batch = log.drain().single().freeze()
            assertEquals(2000L, batch.packetsDelta)
            history.engine.recordDelta(batch)
            history.engine.flush(now)
            val flow = history.engine.recentFlows().first { it.flowId == batch.flowId }
            assertEquals(Usage(50000,30000), flow.usage)
            val key = ProfileKey("sample", 1, Link.WIFI)
            val sample = mapOf(key to Profile(listOf(Sample(now, 30, 50, 1, 0))))
            ProfileDatabase(context).use {
                it.update(emptyMap(), sample, true)
                assertTrue(it.read().containsKey("sample|1|WIFI"))
                it.update(sample, emptyMap(), false)
                assertTrue(it.read().isEmpty())
            }
        } finally {
            history.engine.clearAll()
            history.setDiskEnabled(false)
        }
    }

    @Test fun twoUnreadAlertsKeepNotificationUntilLastReview() {
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        val manager = context.getSystemService(NotificationManager::class.java)
        assumeTrue(manager.areNotificationsEnabled())
        val store = BehaviorStore
        store.init(context)
        store.reset(true)
        val now = System.currentTimeMillis()
        val event = BehaviorAlert(ProfileKey("sample", 1, Link.WIFI), now,
            listOf(Change(Metric.DOWNLOAD, 100, 40000000)))
        fun awaitCount(n: Int) {
            store.awaitWrites()
            repeat(50) {
                val notice = manager.activeNotifications.firstOrNull { it.id == 14 }
                val text = notice?.notification?.extras?.getCharSequence("android.text")?.toString()
                if (if (n == 0) notice == null else text?.endsWith(n.toString()) == true) return
                SystemClock.sleep(50)
            }
            fail("Expected notification count $n")
        }
        try {
            store.alerts.value = listOf(event, event.copy(time = now - 1))
            store.setNotifications(true)
            awaitCount(2)
            store.review(event)
            awaitCount(1)
            store.review()
            awaitCount(0)
        } finally {
            store.reset(false)
            store.awaitWrites()
        }
    }
}
