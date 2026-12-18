package uk.org.netscope

import android.content.Intent
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class AlertCenterTest {
    @get:Rule val compose = createEmptyComposeRule()

    private fun hasText(text: String) = compose.onAllNodesWithText(text)
        .fetchSemanticsNodes(atLeastOneRootRequired = false).isNotEmpty()

    @Test fun cancelBatchBeforeSaving() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        val before = context.rules()
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(30000) {
                compose.onAllNodesWithContentDescription("Програми")
                    .fetchSemanticsNodes(atLeastOneRootRequired = false).isNotEmpty()
            }
            compose.onNodeWithContentDescription("Програми").performClick()
            compose.onNodeWithText("Вибрати").performClick()
            compose.waitUntil(10000) { !hasText("Вибрати всі (0)") }
            compose.onNodeWithText("Вибрати всі (", substring = true).performClick()
            compose.onNodeWithText("Дії (", substring = true).performClick()
            compose.onNodeWithText("Заблокувати Wi-Fi").performClick()
            compose.onNodeWithText("Підтвердити").assertExists()
            compose.onNodeWithText("Скасувати").performClick()
            compose.waitForIdle()
            assertTrue(before == context.rules())
        }
    }

    @Test fun analyticsExampleNeedsNoMonitoring() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        BehaviorStore.init(context)
        BehaviorStore.reset(false)
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(30000) {
                compose.onAllNodesWithContentDescription("Журнал")
                    .fetchSemanticsNodes(atLeastOneRootRequired = false).isNotEmpty()
            }
            compose.onNodeWithContentDescription("Журнал").performClick()
            compose.onNodeWithText("Сплески").performClick()
            compose.onNodeWithText("Показати приклад пояснення").performScrollTo().performClick()
            compose.onNodeWithText("резервні копії", substring = true).assertExists()
            compose.onNodeWithText("Закрити").performClick()
            assertTrue(!BehaviorStore.enabled.value && BehaviorStore.alerts.value.isEmpty())
        }
    }

    @Test fun openFromNotificationAndApprove() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        val store = BehaviorStore
        store.init(context)
        store.reset(true)
        val event = BehaviorAlert(ProfileKey("test.app", 10L, Link.WIFI), System.currentTimeMillis(),
            listOf(Change(Metric.FLOWS, 30, 99), Change(Metric.UPLOAD, 2_000_000, 7_000_000)),
            compound = true)
        store.alerts.value = listOf(event)
        try {
            val intent = Intent(context, MainActivity::class.java).setAction(SHOW_ALERTS)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ActivityScenario.launch<MainActivity>(intent).use {
                compose.waitUntil(30000) { hasText("Кілька показників зросли одночасно") }
                compose.onNodeWithText("Пояснити на пристрої").performScrollTo().performClick()
                compose.onNodeWithText("паралельні запити", substring = true).assertExists()
                compose.onNodeWithText("До сповіщень").performClick()
                compose.waitUntil(5000) { hasText("Очікувана активність") }
                compose.onNodeWithText("Очікувана активність").performScrollTo().performClick()
                compose.waitForIdle()
                assertTrue(store.alerts.value.single().applies(System.currentTimeMillis()))
                compose.onNodeWithText("Скасувати позначку").performScrollTo().performClick()
                compose.waitForIdle()
                assertTrue(store.alerts.value.single().expectedFrom == null)
            }
        } finally {
            store.reset(false)
        }
    }
}
