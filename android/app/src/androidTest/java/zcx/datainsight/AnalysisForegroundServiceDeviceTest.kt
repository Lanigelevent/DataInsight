package zcx.datainsight

import android.app.ActivityManager
import android.content.Context
import android.os.Process
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** 后台限速回归：按 HOME 后进程必须仍由前台服务维持，而不是掉进 cached 档。 */
@RunWith(AndroidJUnit4::class)
class AnalysisForegroundServiceDeviceTest {
    @Test
    fun foregroundLease_按HOME后仍保持前台服务档() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        AnalysisForegroundLease.begin(context, "前台服务验证")
        try {
            val deadline = SystemClock.elapsedRealtime() + 5_000
            var running = false
            while (SystemClock.elapsedRealtime() < deadline) {
                running = manager.getRunningServices(Int.MAX_VALUE).any {
                    it.service.className == AnalysisForegroundService::class.java.name
                }
                if (running) break
                Thread.sleep(50)
            }
            assertTrue("前台服务必须已经运行", running)

            instrumentation.uiAutomation.executeShellCommand("input keyevent 3")
            Thread.sleep(1_000)
            val info = manager.runningAppProcesses.firstOrNull { it.pid == Process.myPid() }
            val importance = info?.importance ?: Int.MAX_VALUE
            assertTrue(
                "按 HOME 后应保持前台服务档，实际 importance=$importance",
                importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE,
            )
            println("ANALYSIS_FOREGROUND_DEVICE|running=true|importance=$importance")
        } finally {
            AnalysisForegroundLease.end(context)
            instrumentation.uiAutomation.executeShellCommand("input keyevent 3")
        }
    }
}
