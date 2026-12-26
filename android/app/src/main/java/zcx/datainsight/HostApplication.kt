package zcx.datainsight

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Process
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import zcx.datainsight.cap.device.AmooBridgeProbe
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.Telemetry

/**
 * 应用入口。批 CT-1-f 第 4 步摘掉 `EngineSupervisor.bootstrap(this)`：设备内 Node 引擎随运行面退役，
 * 这里不再有起进程的动作——类本身留着，因为下面那组回调算的 `inBackground` 是"报告完成通知只在后台发"
 * 的权威出处（`ReportNotifier` 消费它，D-061 / DC-2），删整件会把那半一起带走。
 */
class HostApplication : Application() {

    /** 批 CJ（D-061 DC-2）：前后台标记，供"报告完成通知只在后台发"决策用。 */
    @Volatile
    var inBackground: Boolean = false
    private var started = 0

    override fun onCreate() {
        super.onCreate()
        PDFBoxResourceLoader.init(this)
        AppRuntimeLog.initialize(this)
        TaskCheckpoints.initialize(this)
        Telemetry.initialize(this)
        AppRuntimeLog.log(
            "app_create",
            fields = mapOf("versionName" to BuildConfig.VERSION_NAME, "versionCode" to BuildConfig.VERSION_CODE),
        )
        Telemetry.record(
            "app_start",
            mapOf(
                "versionName" to BuildConfig.VERSION_NAME,
                "versionCode" to BuildConfig.VERSION_CODE,
                "sdk" to android.os.Build.VERSION.SDK_INT,
            ),
        )
        installUncaughtExceptionLogging()
        probeAmooLease()
        registerActivityLifecycleCallbacks(object : ActivityLifecycleCallbacks {
            override fun onActivityStarted(activity: Activity) {
                started++
                inBackground = false
                AppRuntimeLog.log("activity_started", fields = mapOf("activity" to activity.javaClass.simpleName, "started" to started))
            }
            override fun onActivityStopped(activity: Activity) {
                started--
                if (started == 0) inBackground = true
                AppRuntimeLog.log("activity_stopped", fields = mapOf("activity" to activity.javaClass.simpleName, "started" to started))
            }
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
            override fun onActivityResumed(activity: Activity) = Unit
            override fun onActivityPaused(activity: Activity) = Unit
            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
            override fun onActivityDestroyed(activity: Activity) = Unit
        })
    }

    private fun installUncaughtExceptionLogging() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, error ->
            AppRuntimeLog.log(
                "uncaught_exception",
                level = "ERROR",
                tag = "crash",
                fields = mapOf("thread" to thread.name, "errorCode" to "UNCAUGHT_EXCEPTION"),
                error = error,
            )
            runCatching { Telemetry.recordCrash(thread.name, error) }
            if (previous != null) {
                previous.uncaughtException(thread, error)
            } else {
                Process.killProcess(Process.myPid())
                kotlin.system.exitProcess(10)
            }
        }
    }

    /** 5.3 AMOO 桥接：旗标开着的包启动时落一行现场身份（只读；旗标关直接返回，零设备动作）。 */
    private fun probeAmooLease() {
        if (!BuildConfig.AMOO_BRIDGE_ENABLED) return
        Thread {
            runCatching { AmooBridgeProbe.logOnce(this) }
        }.apply { isDaemon = true }.start()
    }
}
