package zcx.datainsight.platform

import android.content.Context
import java.io.File
import androidx.core.content.edit

/**
 * 崩溃/核心指标的 opt-in 本地队列入口（默认关闭）。
 * 端点与接收端后续提供；当前打开开关只会把脱敏事件排进 files/telemetry/queue，不联网。
 */
internal object Telemetry {
    @Volatile private var enabled = false
    @Volatile private var queue: TelemetryQueue? = null

    fun initialize(context: Context) {
        val prefs = context.getSharedPreferences(TelemetryPolicy.PREFS_NAME, Context.MODE_PRIVATE)
        enabled = TelemetryPolicy.parseStored(prefs.getString(TelemetryPolicy.KEY_OPT_IN, null))
        queue = TelemetryQueue(File(context.filesDir, "telemetry/queue"))
    }

    fun isEnabled(): Boolean = enabled

    fun setOptIn(context: Context, optIn: Boolean) {
        context.getSharedPreferences(TelemetryPolicy.PREFS_NAME, Context.MODE_PRIVATE)
            .edit { putString(TelemetryPolicy.KEY_OPT_IN, TelemetryPolicy.encode(optIn)) }
        enabled = optIn
        if (!optIn) runCatching { queue?.clear() }
    }

    fun record(kind: String, fields: Map<String, Any?> = emptyMap()) {
        if (!enabled) return
        val target = queue ?: return
        val json = TelemetryCodec.encode(kind, System.currentTimeMillis(), fields) ?: return
        target.enqueue(json)
    }

    fun recordCrash(threadName: String, error: Throwable) {
        if (!enabled) return
        val target = queue ?: return
        val json = TelemetryCodec.crash(threadName, error, System.currentTimeMillis()) ?: return
        target.enqueue(json)
    }

    fun pending(): Int = runCatching { queue?.pending() ?: 0 }.getOrDefault(0)

    fun flush(endpoint: String?, transport: TelemetryTransport): Int {
        val target = queue ?: return 0
        return TelemetryUploader.flush(target, enabled, endpoint, transport)
    }

    internal fun resetForTest() {
        enabled = false
        queue = null
    }
}
