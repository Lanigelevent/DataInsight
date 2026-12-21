package zcx.datainsight.cap.device

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import androidx.core.app.NotificationCompat
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording

/**
 * 报告完成通知执行半（D-061 DC-2）。决策在纯层 [DeviceCap.notifyDecision]（只后台+done/partial 发），
 * 措辞在 [DeviceCapWording.Notify]（收场码同源，cancelled/liveness_lost 不编成功）。
 */
object ReportNotifier {

    private const val CHANNEL = "report_done"

    fun notifyReport(context: Context, background: Boolean, outcome: String, notifyId: Int) {
        if (!DeviceCap.notifyDecision(background, outcome)) return
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        // minSdk 26（D3-D-062）：通知渠道恒可用，原先的 SDK_INT >= 26 分支是死代码（Lint ObsoleteSdkInt）。
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL, "报告完成", NotificationManager.IMPORTANCE_DEFAULT),
        )
        val n = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_notify_chat)
            .setContentTitle("DataInsight")
            .setContentText(DeviceCapWording.Notify.body(outcome))
            .setAutoCancel(true)
            .build()
        nm.notify(notifyId, n)
    }
}
