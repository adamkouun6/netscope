package uk.org.netscope

import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.test.core.app.ActivityScenario
import androidx.test.platform.app.InstrumentationRegistry
import java.net.InetSocketAddress
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test

class Interface26Test {
    @get:Rule val compose = createEmptyComposeRule()

    @Test fun overviewShortcutsAndNavigation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(30000) {
                compose.onAllNodesWithContentDescription("Огляд").fetchSemanticsNodes(false).isNotEmpty()
            }
            fun tab(name: String) = compose.onNodeWithContentDescription(name)
            tab("Огляд").assertIsSelected()
            compose.onNodeWithText("Правила програм").performScrollTo().performClick()
            tab("Програми").assertIsSelected()
            tab("Огляд").performClick()
            compose.onNodeWithText("Блокування пакетів").performScrollTo().performClick()
            tab("Журнал").assertIsSelected()
            compose.onNodeWithText("Заборона").assertIsSelected()
            for (name in listOf("Live", "Тести", "Ще", "Огляд")) {
                tab(name).performClick()
                tab(name).assertIsSelected()
            }
            compose.onNodeWithText("Швидкість пристрою").performScrollTo().performClick()
            compose.onNodeWithText("Проведіть по графіку, щоб побачити швидкість").assertExists()
        }
    }

    @Test fun lightThemeAndJournal() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        assumeTrue(context.packageName == "uk.org.netscope.mltest")
        val prefs = AppPrefs.get(context)
        ActivityScenario.launch(MainActivity::class.java).use {
            compose.waitUntil(30000) {
                compose.onAllNodesWithContentDescription("Тести").fetchSemanticsNodes(false).isNotEmpty()
            }
            try {
                compose.runOnIdle { prefs.update { it.copy(theme=ThemeMode.LIGHT) } }
                compose.onNodeWithContentDescription("Тести").performClick()
                compose.onNodeWithContentDescription("Почати тест швидкості").assertIsDisplayed()
                compose.onNodeWithText("Розширені налаштування ▾").assertExists()
                compose.onNodeWithText("Пошук").performClick()
                compose.onNodeWithText("Перевірити").assertIsNotEnabled()
                compose.onNodeWithContentDescription("Журнал").performClick()
                compose.onNodeWithText("TCP —").assertExists()
                val local = InetSocketAddress("192.0.2.1",12345)
                for (protocol in listOf(6,17)) {
                    Firewall.log.sent(Endpoint(protocol,local,InetSocketAddress("192.0.2.2",443)),
                        context.packageName,Link.WIFI,1,true,64,System.currentTimeMillis(),protocol==6)
                }
                compose.waitUntil(10000) { compose.onAllNodesWithText("TCP 50%").fetchSemanticsNodes(false).isNotEmpty() }
                compose.onNodeWithText("UDP 50%").assertIsDisplayed()
            } finally {
                Firewall.log.clear()
                compose.runOnIdle { prefs.update { it.copy(theme=ThemeMode.SYSTEM) } }
            }
        }
    }
}
