package zcx.datainsight.platform

import android.content.Context
import android.util.Log
import java.io.File
import java.time.Instant
import org.json.JSONObject

/** 应用私有、结构化、轮转的运行日志；只记元数据与异常，不记数据集正文、提示词或凭据。 */
internal class RuntimeLogStore(
    private val dir: File,
    private val maxBytes: Long = 2L * 1024 * 1024,
    private val keep: Int = 3,
) {
    private val lock = Any()
    private val current = File(dir, "runtime.jsonl")

    init {
        require(maxBytes > 0) { "maxBytes 必须大于 0" }
        require(keep >= 1) { "keep 必须至少为 1" }
        dir.mkdirs()
    }

    fun append(line: String) = synchronized(lock) {
        val bytes = line.toByteArray(Charsets.UTF_8)
        if (current.isFile && current.length() > 0 && current.length() + bytes.size > maxBytes) rotate()
        current.parentFile?.mkdirs()
        current.appendBytes(bytes + '\n'.code.toByte())
    }

    fun tail(maxBytes: Int = 512 * 1024): String = synchronized(lock) {
        if (maxBytes <= 0) return ""
        val parts = ArrayList<String>()
        var remaining = maxBytes
        val files = (0..keep).map { index -> if (index == 0) current else File(dir, "runtime.$index.jsonl") }
        for (file in files.filter { it.isFile }) {
            val data = file.readBytes()
            val taken = if (data.size <= remaining) data else data.copyOfRange(data.size - remaining, data.size)
            if (taken.isNotEmpty()) {
                var text = String(taken, Charsets.UTF_8)
                if (taken.size < data.size) {
                    val firstNewline = text.indexOf('\n')
                    text = if (firstNewline >= 0) text.substring(firstNewline + 1) else ""
                }
                if (text.isNotEmpty()) parts.add(text)
            }
            remaining -= taken.size
            if (remaining <= 0) break
        }
        parts.reversed().joinToString("")
    }

    private fun rotate() {
        val oldest = File(dir, "runtime.$keep.jsonl")
        if (oldest.exists()) oldest.delete()
        for (index in keep - 1 downTo 1) {
            val from = File(dir, "runtime.$index.jsonl")
            if (from.isFile) from.renameTo(File(dir, "runtime.${index + 1}.jsonl"))
        }
        if (current.exists()) current.renameTo(File(dir, "runtime.1.jsonl"))
    }
}

internal data class RuntimeLogError(val type: String?, val message: String?)

@Suppress("LongParameterList") // JSONL 字段顺序与诊断 Schema 一一对应，拆对象会隐藏落盘契约。
internal fun encodeRuntimeLogLine(
    timestamp: String,
    level: String,
    tag: String,
    event: String,
    fields: Map<String, Any?>,
    error: RuntimeLogError? = null,
): String {
    val json = JSONObject()
        .put("ts", timestamp)
        .put("level", level)
        .put("tag", tag)
        .put("event", event)
    val payload = JSONObject()
    for ((key, value) in fields) {
        payload.put(key, when (value) {
            null, is String, is Number, is Boolean -> value ?: JSONObject.NULL
            else -> value.toString()
        })
    }
    json.put("fields", payload)
    if (error != null) {
        json.put(
            "error",
            JSONObject()
                .put("type", error.type ?: "")
                .put("message", error.message ?: ""),
        )
    }
    return DiagnosticsRedaction.redactText(json.toString())
}

internal object AppRuntimeLog {
    @Volatile private var store: RuntimeLogStore? = null
    private const val TAG = "AppRuntimeLog"

    fun initialize(context: Context) {
        store = RuntimeLogStore(File(context.filesDir, "logs"))
        log(
            "process_start",
            fields = mapOf("sdk" to android.os.Build.VERSION.SDK_INT, "pid" to android.os.Process.myPid()),
        )
    }

    fun log(
        event: String,
        level: String = "INFO",
        tag: String = "app",
        fields: Map<String, Any?> = emptyMap(),
        error: Throwable? = null,
    ) {
        synchronized(lock) {
            val target = store ?: return
            runCatching {
                val line = encodeRuntimeLogLine(
                    timestamp = Instant.now().toString(),
                    level = level,
                    tag = tag,
                    event = event,
                    fields = fields,
                    error = error?.let { RuntimeLogError(it.javaClass.simpleName, it.message) },
                )
                target.append(line)
            }.onFailure { Log.w(TAG, "运行日志写入失败：${it.javaClass.simpleName}") }
        }
    }

    fun tail(maxBytes: Int = 512 * 1024): String = store?.tail(maxBytes).orEmpty()

    fun reading(): DiagnosticsLocal.RuntimeLogReading {
        val text = tail()
        return if (text.isBlank()) DiagnosticsLogReadingEmpty else DiagnosticsLocal.RuntimeLogReading(text)
    }

    private val lock = Any()
    private val DiagnosticsLogReadingEmpty = DiagnosticsLocal.RuntimeLogReading("", "运行日志尚未初始化或还没有记录")
}
