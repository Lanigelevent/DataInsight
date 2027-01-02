package zcx.datainsight

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import zcx.datainsight.platform.ThemeMode
import zcx.datainsight.platform.agent.ModelUsageLedger

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class AppSideStateTest {
    private fun await(tag: String, cond: () -> Boolean) {
        val deadline = System.nanoTime() + 30_000_000_000L
        while (System.nanoTime() < deadline) {
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            if (cond()) return
            Thread.sleep(25)
        }
        throw AssertionError("等待超时：$tag")
    }

    @Test
    fun 主题与遥测开关写入并持久化() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        vm.setThemeMode(ThemeMode.DARK)
        assertEquals(ThemeMode.DARK, vm.themeMode.value)
        assertEquals("dark", vm.prefs.getString(AppViewModel.KEY_THEME_MODE, null))

        vm.setTelemetryOptIn(true)
        assertTrue(vm.telemetryOptIn.value)
        vm.setTelemetryOptIn(false)
        assertEquals(false, vm.telemetryOptIn.value)
    }

    @Test
    fun 备份生成与恢复回执及坏件失败() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        var backup: Pair<String?, String?>? = null
        vm.buildBackup("") { text, error -> backup = text to error }
        await("buildBackup") { backup != null }
        val encoded = backup?.first
        assertNull(backup?.second)
        assertNotNull(encoded)
        assertTrue(encoded.orEmpty().isNotBlank())

        var restored: Pair<String?, String?>? = null
        vm.restoreBackup(encoded.orEmpty(), "") { text, error -> restored = text to error }
        await("restoreBackup") { restored != null }
        assertNull(restored?.second)
        assertTrue(restored?.first.orEmpty().contains("已恢复"))

        var bad: Pair<String?, String?>? = null
        vm.restoreBackup("{not-a-backup", "") { text, error -> bad = text to error }
        await("restoreBackupBad") { bad != null }
        assertNull(bad?.first)
        assertNotNull(bad?.second)
    }

    @Test
    fun 用量台账读取成功与读不出分档() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        val usageDir = File(app.filesDir, "usage")
        usageDir.deleteRecursively()
        val now = System.currentTimeMillis()
        assertTrue(
            ModelUsageLedger.append(
                usageDir,
                ModelUsageLedger.UsageRow("auto", true, null, 5, ModelUsageLedger.Times(now - 100, now)),
            ),
        )
        vm.loadUsage(7)
        await("loadUsage ok") { !vm.usage.value.loading && vm.usage.value.periodDays == 7 }
        assertNull(vm.usage.value.error)
        assertNotNull(vm.usage.value.summary)

        usageDir.deleteRecursively()
        vm.loadUsage(0)
        await("loadUsage empty") { !vm.usage.value.loading && vm.usage.value.periodDays == 1 }
        assertNull("目录不存在是正常空态，不是读取错误", vm.usage.value.error)
        assertEquals(0, vm.usage.value.summary?.totals?.calls)

        usageDir.writeText("not a directory")
        vm.loadUsage(0)
        await("loadUsage fail") { !vm.usage.value.loading && vm.usage.value.periodDays == 1 && vm.usage.value.error != null }
        assertNull(vm.usage.value.summary)
        assertTrue(vm.usage.value.error.orEmpty().contains("读不到用量台账"))
        usageDir.delete()
    }
}
