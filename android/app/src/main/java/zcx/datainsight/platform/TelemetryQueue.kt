package zcx.datainsight.platform

import java.io.File
import java.util.Locale
import org.json.JSONObject

data class TelemetryQueuedEvent(val name: String, val json: String)

fun interface TelemetryTransport {
    /** 同步实现由调用方放在 IO 线程；返回 false 时队列保留该事件等待下次重试。 */
    fun send(endpoint: String, payload: String): Boolean
}

/** 事件编码：白名单 kind/字段 + 先脱敏后截断，不写正文、提示词、数据集或凭据。 */
object TelemetryCodec {
    fun encode(kind: String, at: Long, fields: Map<String, Any?>): String? {
        if (!TelemetryPolicy.allowKind(kind)) return null
        val clean = TelemetryPolicy.cleanFields(fields)
        return JSONObject()
            .put("schema", TelemetryPolicy.SCHEMA)
            .put("kind", kind)
            .put("at", at)
            .put("fields", JSONObject(clean))
            .toString()
    }

    fun crash(threadName: String, error: Throwable, at: Long): String? =
        encode(
            "crash",
            at,
            mapOf(
                "thread" to threadName,
                "errorType" to error.javaClass.simpleName,
                "message" to (error.message ?: ""),
                "stack" to error.stackTraceToString(),
            ),
        )
}

/** 本机待发队列：每条事件一个 JSON 文件，按文件名排序，超过上限丢最旧。 */
internal class TelemetryQueue(
    private val dir: File,
    private val maxEntries: Int = TelemetryPolicy.MAX_QUEUE,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val lock = Any()
    private var sequence = 0

    init {
        require(maxEntries > 0) { "maxEntries 必须大于 0" }
    }

    fun enqueue(json: String): Boolean = synchronized(lock) {
        runCatching {
            if (!dir.isDirectory && !dir.mkdirs()) error("遥测队列目录不可用")
            val name = nextNameLocked()
            val tmp = File(dir, "$name.tmp")
            tmp.writeText(json, Charsets.UTF_8)
            val target = File(dir, name)
            if (!tmp.renameTo(target)) {
                tmp.delete()
                error("遥测队列写入失败")
            }
            pruneLocked()
            true
        }.getOrDefault(false)
    }

    fun snapshot(): List<TelemetryQueuedEvent> = synchronized(lock) {
        files().mapNotNull { file ->
            runCatching { TelemetryQueuedEvent(file.name, file.readText(Charsets.UTF_8)) }.getOrNull()
        }
    }

    fun pending(): Int = synchronized(lock) { files().size }

    fun remove(name: String): Boolean = synchronized(lock) {
        if (!NAME.matches(name)) return false
        val file = File(dir, name)
        !file.exists() || file.delete()
    }

    fun clear(): Int = synchronized(lock) {
        val all = files()
        all.forEach { it.delete() }
        all.size
    }

    private fun nextNameLocked(): String {
        var name: String
        do {
            name = String.format(Locale.US, "%013d-%06d.json", now(), sequence++)
        } while (File(dir, name).exists())
        return name
    }

    private fun files(): List<File> = dir.listFiles { file -> file.isFile && NAME.matches(file.name) }
        ?.sortedBy { it.name }
        .orEmpty()

    private fun pruneLocked() {
        val all = files()
        if (all.size <= maxEntries) return
        all.take(all.size - maxEntries).forEach { it.delete() }
    }

    private companion object {
        val NAME = Regex("^\\d{13}-\\d{6}\\.json$")
    }
}

/** 仅在 opt-in 且有合法端点时才发；失败停在第一条，不丢未确认事件。 */
internal object TelemetryUploader {
    fun flush(queue: TelemetryQueue, optIn: Boolean, endpoint: String?, transport: TelemetryTransport): Int {
        val cleanEndpoint = TelemetryPolicy.normalizeEndpoint(endpoint) ?: return 0
        if (!TelemetryPolicy.mayUpload(optIn, cleanEndpoint, queue.pending())) return 0
        var sent = 0
        for (item in queue.snapshot()) {
            if (!transport.send(cleanEndpoint, item.json)) break
            if (queue.remove(item.name)) sent += 1
        }
        return sent
    }
}
