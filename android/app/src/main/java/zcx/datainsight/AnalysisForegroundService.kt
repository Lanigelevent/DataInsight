package zcx.datainsight

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import java.util.concurrent.atomic.AtomicInteger

/** 只维持进程调度级别，不承载模型线程；真正的分析仍由 ViewModel 的协程执行。 */
class AnalysisForegroundService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "分析进行中", NotificationManager.IMPORTANCE_LOW),
        )
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val label = intent?.getStringExtra(EXTRA_LABEL).orEmpty().ifBlank { "正在分析" }
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("DataInsight")
            .setContentText(label)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .build()
        startForeground(NOTIFICATION_ID, notification)
        return START_NOT_STICKY
    }

    companion object {
        private const val CHANNEL = "analysis_running"
        private const val NOTIFICATION_ID = 0x4441
        private const val EXTRA_LABEL = "label"

        fun start(context: Context, label: String) {
            context.startForegroundService(
                Intent(context, AnalysisForegroundService::class.java).putExtra(EXTRA_LABEL, label),
            )
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, AnalysisForegroundService::class.java))
        }
    }
}

/** 首轮启动、末轮停止；重叠运行不能把彼此的前台保护提前关掉。 */
internal class ActiveRunCounter {
    private val count = AtomicInteger(0)

    fun begin(): Boolean = count.incrementAndGet() == 1

    fun end(): Boolean {
        val remaining = count.decrementAndGet()
        if (remaining <= 0) count.set(0)
        return remaining <= 0
    }
}

internal object AnalysisForegroundLease {
    private val active = ActiveRunCounter()
    private const val TAG = "AnalysisForeground"

    fun begin(context: Context, label: String) {
        if (!active.begin()) return
        runCatching { AnalysisForegroundService.start(context, label) }.onFailure {
            Log.w(TAG, "分析前台服务启动失败；本轮继续，但后台可能被系统限速", it)
        }
    }

    fun end(context: Context) {
        if (!active.end()) return
        runCatching { AnalysisForegroundService.stop(context) }.onFailure {
            Log.w(TAG, "分析前台服务停止失败", it)
        }
    }
}
