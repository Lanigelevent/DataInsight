package zcx.datainsight.platform.agent

import java.security.MessageDigest
import java.util.Locale
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

/** 完成行留在历史中供 UI 展示，但不再属于活任务。 */
enum class ExecState { RECEIVED, STARTED, COMPLETED }

enum class ExecResult { SUCCEEDED, FAILED, CANCELLED }

data class JournalTiming(
    val receivedAt: Long?,
    val startedAt: Long? = null,
    val finishedAt: Long? = null,
    val result: ExecResult? = null,
)

data class JournalEntry(
    val runId: String,
    val action: String,
    val tier: String,
    val state: ExecState,
    val timing: JournalTiming,
    val device: String?,
    val userTriggered: Boolean?,
) {
    val receivedAt: Long? get() = timing.receivedAt
    val startedAt: Long? get() = timing.startedAt
    val finishedAt: Long? get() = timing.finishedAt
    val result: ExecResult? get() = timing.result
    val at: Long? get() = startedAt ?: receivedAt
}

class CorruptJournalException : IllegalStateException("执行账本损坏，原始存储未改动；禁止按空账继续执行")

class JournalCapacityException(
    val capacity: Int,
    val rejectedRunId: String,
    val activeRunIds: List<String>,
) : IllegalStateException("执行账本容量 $capacity 已满，拒绝新增 runId=$rejectedRunId")

/**
 * load 只有不存在的账本可以返回空串；读取失败必须抛异常。
 * save 是原子替换契约：失败必须抛异常并保留旧字符串，不允许截断后再写。
 * Android 适配层须使用临时文件 + 原子替换等事务存储；账本不声称能修复非原子的适配器。
 * 同一存储使用同一实例，以便 synchronized(store) 串行化读改写；跨进程另需存储事务。
 */
interface JournalStore {
    fun load(): String
    fun save(text: String)
}

/** 一行仅记 runId、登记动作、档位、来源标记、状态、独立时刻与可空设备指纹；不存正文/参数/凭据。 */
class ExecJournal(
    private val store: JournalStore,
    private val device: String?,
    private val cap: Int = CAP,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    init {
        require(cap > 0) { "账本容量必须为正" }
    }

    fun received(runId: String, action: String, tier: ActionTier, at: Long, userTriggered: Boolean = false) = synchronized(store) {
        require(runId.isNotBlank() && action in AgentActionGate.DEFAULT_REGISTRY) { "仅记录有效 runId 和登记动作，不记录参数" }
        val current = entries()
        check(current.none { it.runId == runId }) { "同一 runId 不得重复登记或覆盖来源" }
        if (current.size >= cap) {
            throw JournalCapacityException(cap, runId, current.filter { it.state != ExecState.COMPLETED }.map { it.runId })
        }
        save(current + JournalEntry(runId, action, tier.name, ExecState.RECEIVED, JournalTiming(at), device, userTriggered))
    }

    fun started(runId: String, at: Long) = synchronized(store) {
        val current = entries()
        val cur = current.firstOrNull { it.runId == runId } ?: return@synchronized
        if (cur.state != ExecState.RECEIVED) return@synchronized
        val next = cur.copy(state = ExecState.STARTED, timing = cur.timing.copy(startedAt = at))
        save(current.map { if (it.runId == runId) next else it })
    }

    /** 保留来源与两个起始时刻，显式变为完成历史；结果用固定枚举，不写异常正文。 */
    fun completed(runId: String, at: Long = clock(), result: ExecResult = ExecResult.SUCCEEDED) = synchronized(store) {
        val current = entries()
        val cur = current.firstOrNull { it.runId == runId } ?: return@synchronized
        if (cur.state == ExecState.COMPLETED) return@synchronized
        val next = cur.copy(state = ExecState.COMPLETED, timing = cur.timing.copy(finishedAt = at, result = result))
        save(current.map { if (it.runId == runId) next else it })
    }

    fun unfinished(): List<JournalEntry> = synchronized(store) { entries().filter { it.state != ExecState.COMPLETED } }

    fun history(): List<JournalEntry> = synchronized(store) { entries() }

    private fun entries(): List<JournalEntry> = JournalCodec.read(store.load())

    private fun save(list: List<JournalEntry>) = store.save(JournalCodec.write(list))

    companion object {
        const val CAP = 64
        private const val FP_LEN = 16

        /** ANDROID_ID 读不到时返回 null（明确未知）；指纹不是用户身份或授权凭据。 */
        fun fingerprint(androidId: String?): String? {
            if (androidId.isNullOrBlank()) return null
            return MessageDigest.getInstance("SHA-256").digest(androidId.toByteArray(Charsets.UTF_8))
                .joinToString("") { "%02x".format(Locale.ROOT, it) }.take(FP_LEN)
        }
    }
}

/** 解析失败不改动存储，也不把 JSONException 的原文（可能含 PII）放进异常消息。 */
private object JournalCodec {
    fun read(text: String): List<JournalEntry> {
        if (text.isEmpty()) return emptyList()
        return parse(text) ?: throw CorruptJournalException()
    }

    /** null 表示解析不成账；CorruptJournalException 由 decode 直接抛出，不经这里降级。 */
    private fun parse(text: String): List<JournalEntry>? = try {
        val tokener = JSONTokener(text)
        val arr = tokener.nextValue() as? JSONArray ?: return null
        require(tokener.nextClean() == '\u0000')
        val entries = (0 until arr.length()).map { decode(arr.getJSONObject(it)) }
        require(entries.map { it.runId }.distinct().size == entries.size)
        entries
    } catch (_: JSONException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

    private fun decode(obj: JSONObject): JournalEntry {
        val state = ExecState.valueOf(JournalFields.string(obj, "state"))
        val timing = if (obj.has("receivedAt")) timing(obj) else legacyTiming(obj, state)
        val entry = JournalEntry(
            JournalFields.string(obj, "runId"), JournalFields.string(obj, "action"), JournalFields.string(obj, "tier"),
            state, timing, JournalFields.nullableString(obj, "device"), JournalFields.source(obj),
        )
        validate(entry)
        return entry
    }

    private fun timing(obj: JSONObject): JournalTiming {
        val result = JournalFields.nullableString(obj, "result")?.let { ExecResult.valueOf(it) }
        return JournalTiming(
            JournalFields.time(obj, "receivedAt"), JournalFields.time(obj, "startedAt"),
            JournalFields.time(obj, "finishedAt"), result,
        )
    }

    /** 旧 STARTED 行已丢失 receivedAt，不能把 started 时刻伪造成 received；保留明确未知。 */
    private fun legacyTiming(obj: JSONObject, state: ExecState): JournalTiming {
        val at = requireNotNull(JournalFields.time(obj, "at"))
        require(state != ExecState.COMPLETED)
        return if (state == ExecState.RECEIVED) JournalTiming(at) else JournalTiming(null, startedAt = at)
    }

    private fun validate(entry: JournalEntry) {
        require(entry.runId.isNotBlank() && entry.action.isNotBlank())
        ActionTier.valueOf(entry.tier)
        when (entry.state) {
            ExecState.RECEIVED -> require(entry.receivedAt != null && entry.startedAt == null && entry.finishedAt == null)
            ExecState.STARTED -> require(entry.startedAt != null && entry.finishedAt == null)
            ExecState.COMPLETED -> require(entry.finishedAt != null && entry.result != null)
        }
        require(entry.state == ExecState.COMPLETED || entry.result == null)
        require(entry.receivedAt != null || entry.startedAt != null)
    }

    fun write(entries: List<JournalEntry>): String {
        val arr = JSONArray()
        entries.forEach { arr.put(encode(it)) }
        return arr.toString()
    }

    private fun encode(entry: JournalEntry): JSONObject = JSONObject()
        .put("runId", entry.runId).put("action", entry.action).put("tier", entry.tier).put("state", entry.state.name)
        .put("receivedAt", entry.receivedAt ?: JSONObject.NULL).put("startedAt", entry.startedAt ?: JSONObject.NULL)
        .put("finishedAt", entry.finishedAt ?: JSONObject.NULL).put("result", entry.result?.name ?: JSONObject.NULL)
        .put("device", entry.device ?: JSONObject.NULL).put("userTriggered", entry.userTriggered ?: JSONObject.NULL)
}

/** org.json 的 getString/getLong 会强制转换错误类型，这里拒绝而不是悄悄修账。 */
private object JournalFields {
    fun string(obj: JSONObject, key: String): String = obj.get(key) as? String ?: throw CorruptJournalException()

    fun nullableString(obj: JSONObject, key: String): String? {
        val value = obj.get(key)
        return if (value === JSONObject.NULL) null else value as? String ?: throw CorruptJournalException()
    }

    fun time(obj: JSONObject, key: String): Long? = when (val value = obj.get(key)) {
        JSONObject.NULL -> null
        is Long -> value
        is Int -> value.toLong()
        else -> throw CorruptJournalException()
    }

    fun source(obj: JSONObject): Boolean? {
        if (!obj.has("userTriggered") || obj.isNull("userTriggered")) return null
        return obj.get("userTriggered") as? Boolean ?: throw CorruptJournalException()
    }
}
