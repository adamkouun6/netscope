package uk.org.netscope

import android.app.Application
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

class ProfileRestoreTest {
    @Test fun isolationRestoresProfileBeforeNormalRules() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext.applicationContext as Application
        assumeTrue(app.packageName == "uk.org.netscope.mltest")
        instrumentation.runOnMainSync {
            val vm = NetScopeViewModel(app)
            val storage = app.getSharedPreferences("rules", 0)
            try {
                vm.resetAppRules {}
                storage.edit().putString("sample", "10:20:1").apply()
                vm.applyPreset("strict") {}
                storage.edit().putString("sample", "10:20:3").apply()
                vm.setLockdown(true) {}
                storage.edit().remove("sample").apply()
                vm.setLockdown(false) {}
                assertEquals("strict", vm.prefs.settings.value.activePreset)
                assertEquals("10:20:3", storage.getString("sample", null))
                vm.applyPreset("normal") {}
                assertEquals("10:20:1", storage.getString("sample", null))
                assertFalse(vm.hasProfileBackup())
            } finally {
                vm.resetAppRules {}
            }
        }
    }
}
