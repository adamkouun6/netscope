package uk.org.netscope

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Rule
import org.junit.Test
import org.junit.Assert
import org.junit.Assume.assumeTrue

class LiveTabTest {
    @get:Rule val compose = createEmptyComposeRule()

    @Test fun manualOnly() {
        assumeTrue(InstrumentationRegistry.getInstrumentation().targetContext.packageName == "uk.org.netscope.mltest")
        assumeTrue(!Firewall.state.value.active)
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(30000) {
                compose.onAllNodesWithContentDescription("Live").fetchSemanticsNodes(false).isNotEmpty()
            }
            compose.onNodeWithContentDescription("Live").performClick()
            compose.onNodeWithText("Почати моніторинг").assertExists()
            compose.onNodeWithText("5 хв").performClick()
            compose.onNode(hasText("Компактно") or hasText("Графіки")).performClick()
            compose.onNodeWithText("Почати моніторинг").performClick()
            compose.onNodeWithText("Зупинити").performClick()
            compose.onNodeWithText("Почати моніторинг").assertExists()
            val prefs = AppPrefs.get(InstrumentationRegistry.getInstrumentation().targetContext)
            try {
                compose.runOnIdle { prefs.update { it.copy(language=AppLanguage.EN) } }
                compose.onNodeWithText("Start monitoring").assertExists()
            } finally {
                compose.runOnIdle { prefs.update { it.copy(language=AppLanguage.UK) } }
            }
        }
    }

    @Test fun activeFirewallRequiresConfirmation() {
        assumeTrue(InstrumentationRegistry.getInstrumentation().targetContext.packageName == "uk.org.netscope.mltest")
        assumeTrue(!Firewall.state.value.active)
        val before = Firewall.state.value
        try {
            Firewall.state.value = Protection(active=true,standby=true)
            ActivityScenario.launch(MainActivity::class.java).use {
                compose.waitUntil(30000) {
                    compose.onAllNodesWithContentDescription("Live").fetchSemanticsNodes(false).isNotEmpty()
                }
                compose.onNodeWithContentDescription("Live").performClick()
                compose.onNodeWithText("Почати моніторинг").performClick()
                compose.onNodeWithText("Вимкнути й почати").assertExists()
                compose.onNodeWithText("Скасувати").performClick()
                compose.onNodeWithText("Почати моніторинг").assertExists()
                Assert.assertTrue(Firewall.state.value.active)
                compose.onNodeWithText("Почати моніторинг").performClick()
                compose.onNodeWithText("Вимкнути й почати").performClick()
                compose.waitUntil(10000) {
                    compose.onAllNodesWithText("Зупинити").fetchSemanticsNodes(false).isNotEmpty()
                }
                Assert.assertFalse(Firewall.state.value.active)
                Firewall.state.value = Protection(active=true)
                compose.waitUntil(10000) {
                    compose.onAllNodesWithText("Моніторинг зупинено через увімкнення фаєрволу.").fetchSemanticsNodes(false).isNotEmpty()
                }
            }
        } finally { Firewall.state.value = before }
    }
}

