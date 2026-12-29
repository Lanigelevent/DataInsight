package zcx.datainsight.platform.session

import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.SessionMessageExtras

/**
 * 会话的本地权威（批 CT-1-c）：六件（create / addMessage / list / rename / archive / delete）
 * 外加 get / setReport / status，语义与回执逐字对齐引擎 `stepx/lib/session-store.js`。
 *
 * 为什么是**权威**而不是缓存：引擎把会话写在 payload 领地（`app/.data/sessions`），
 * 重解 payload 就清掉；而拔运行面之后引擎不再存在。改用应用私有 `files/sessions/`，
 * 引擎旧目录在首次加载时**复制不搬**地迁进来（原件留到 CT-1-f）。
 *
 * 三条沿用引擎的口径：一个会话一个 json、超过上限丢最久未更新（归档不参与）、
 * 损坏件跳过并记住原因（命中该 id 时点名），文件保留未动。
 * I-6（2026-12-29）：全部公开方法加 @Synchronized——SessionStorage 的 LinkedHashMap/HashMap 会被多路
 * Dispatchers.IO 协程并发访问（列表刷新 / 消息补记 / 会话恢复）。
 */
@Suppress("TooManyFunctions")
class SessionRepository(
    dir: File,
    legacyDir: File? = null,
    private val maxEntries: Int = DEFAULT_MAX,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val storage = SessionStorage(dir, legacyDir)

    /** 创建新会话。返回完整会话对象（含 id）。 */
    @Synchronized
    fun create(agentId: String, datasetId: String, title: String?, goal: String?): JSONObject {
        storage.loadOnce()
        require(agentId.isNotEmpty() && datasetId.isNotEmpty()) { "创建会话必须指定 agentId 与 datasetId" }
        val id = SessionFiles.newId()
        val time = now()
        val messages = JSONArray()
        if (!goal.isNullOrEmpty()) messages.put(JSONObject().put("role", "user").put("content", goal).put("timestamp", time))
        val session = JSONObject()
            .put("id", id)
            .put("agentId", agentId)
            .put("datasetId", datasetId)
            .put("title", title?.takeIf { it.isNotEmpty() } ?: sessionDefaultTitle(time))
            .put("goal", goal ?: "")
            .put("createdAt", time)
            .put("updatedAt", time)
            .put("archived", false)
            .put("reportId", JSONObject.NULL)
            .put("messages", messages)
            .put("toolCalls", JSONArray())
            .put("metadata", JSONObject())
        storage.cache[id] = session
        storage.updatedAt[id] = time
        storage.write(id, session)
        storage.evict(maxEntries)
        return JSONObject(session.toString())
    }

    /** 读取会话。返回副本（修改不回写），不存在时 null。 */
    @Synchronized
    fun get(id: String): JSONObject? {
        storage.loadOnce()
        storage.corrupt[id]?.let { throw IllegalStateException("会话 $id 文件损坏：$it") }
        val session = storage.cache[id] ?: return null
        storage.updatedAt[id] = now() // 读只更新内存时间戳，不写盘
        return JSONObject(session.toString())
    }

    /** 列出会话。按 updatedAt 降序（最新的在前）。 */
    @Synchronized
    fun list(includeArchived: Boolean): JSONArray {
        storage.loadOnce()
        val out = JSONArray()
        val sorted = storage.cache.values
            .filter { includeArchived || !it.optBoolean("archived", false) }
            .sortedByDescending { it.optLong("updatedAt", 0L) }
        for (session in sorted) out.put(JSONObject(session.toString()))
        return out
    }

    /**
     * 追加一条消息。role = user / assistant / system；带 toolCalls 时同时记进会话级总表。
     * `evidence` 是这一条助手消息的数字证据摘要（严格 codec 的产物）；调用方不给就不写这个键。
     */
    @Synchronized
    fun addMessage(
        id: String,
        role: String,
        content: String,
        toolCalls: JSONArray?,
        extras: SessionMessageExtras = SessionMessageExtras(),
    ): JSONObject {
        storage.loadOnce()
        val session = requireNotNull(storage.cache[id]) { "会话 $id 不存在" }
        require(role in SESSION_ROLES) { "消息 role 必须是 user/assistant/system，收到：$role" }
        val time = now()
        val message = JSONObject().put("role", role).put("content", content).put("timestamp", time)
        if (extras.evidence != null) message.put("evidence", JSONObject(extras.evidence.toString()))
        if (!extras.usage.isNullOrBlank()) message.put("usage", extras.usage)
        if (!extras.diagnostics.isNullOrBlank()) message.put("diagnostics", extras.diagnostics)
        if (toolCalls != null) {
            message.put("toolCalls", toolCalls)
            val all = session.optJSONArray("toolCalls") ?: JSONArray().also { session.put("toolCalls", it) }
            for (i in 0 until toolCalls.length()) {
                val call = toolCalls.optJSONObject(i) ?: continue
                all.put(JSONObject(call.toString()).put("timestamp", time))
            }
        }
        val messages = session.optJSONArray("messages") ?: JSONArray().also { session.put("messages", it) }
        messages.put(message)
        session.put("updatedAt", time)
        storage.write(id, session)
        return JSONObject(message.toString())
    }

    /** 关联报告：会话生成报告后，把 reportId 写进去。 */
    @Synchronized
    fun setReport(id: String, reportId: String) {
        storage.loadOnce()
        val session = requireNotNull(storage.cache[id]) { "会话 $id 不存在" }
        session.put("reportId", reportId)
        session.put("updatedAt", now())
        storage.write(id, session)
    }

    /** 改名。 */
    @Synchronized
    fun rename(id: String, title: String) {
        storage.loadOnce()
        val session = requireNotNull(storage.cache[id]) { "会话 $id 不存在" }
        val trimmed = title.trim()
        require(trimmed.isNotEmpty()) { "标题不能为空" }
        session.put("title", trimmed)
        session.put("updatedAt", now())
        storage.write(id, session)
    }

    /** 归档 / 取消归档。归档会话不参与 LRU 淘汰。 */
    @Synchronized
    fun archive(id: String, archived: Boolean) {
        storage.loadOnce()
        val session = requireNotNull(storage.cache[id]) { "会话 $id 不存在" }
        session.put("archived", archived)
        session.put("updatedAt", now())
        storage.write(id, session)
    }

    /** 删除会话。返回删除结果（与引擎同口径：如实回答删了什么）。 */
    @Synchronized
    fun remove(id: String): JSONObject {
        storage.loadOnce()
        if (!SessionFiles.isSessionId(id)) return badIdResult(id)
        val hadReadable = storage.cache.containsKey(id)
        val hadUnreadable = storage.corrupt.containsKey(id)
        val outcome = storage.deleteFile(SessionFiles.fileOf(storage.dir, id))
        if (hadReadable || hadUnreadable || outcome.removed) storage.drop(id)
        val found = when {
            hadReadable -> "readable"
            hadUnreadable -> "unreadable"
            outcome.removed -> "file-only"
            else -> null
        }
        return JSONObject()
            .put("found", found ?: JSONObject.NULL)
            .put("fileRemoved", outcome.removed)
            .put("freedBytes", outcome.freedBytes ?: JSONObject.NULL)
            .put("fileError", outcome.error ?: JSONObject.NULL)
    }



    data class ImportOutcome(val added: Int, val skipped: Int)

    /** 从备份恢复会话：只新增缺失 id，不覆盖已有；非法/损坏/重复项计入 skipped。 */
    @Synchronized
    fun importSnapshot(sessions: org.json.JSONArray): ImportOutcome {
        storage.loadOnce()
        var added = 0
        var skipped = 0
        for (i in 0 until sessions.length()) {
            if (importOne(sessions.optJSONObject(i))) added++ else skipped++
        }
        storage.evict(maxEntries)
        return ImportOutcome(added, skipped)
    }

    private fun importOne(raw: JSONObject?): Boolean {
        if (raw == null) return false
        val id = raw.optString("id", "")
        if (!SessionFiles.isSessionId(id)) return false
        if (storage.cache.containsKey(id) || storage.corrupt.containsKey(id)) return false
        val parsed = runCatching { SessionFiles.parse(raw.toString()) }.getOrNull() ?: return false
        val stamp = parsed.optLong("updatedAt", 0L).takeIf { it > 0 } ?: now()
        storage.cache[id] = parsed
        storage.updatedAt[id] = stamp
        if (!storage.write(id, parsed)) {
            // 写盘失败的会话不能留在内存里冒充"已恢复"；下次重启它也不会存在。
            storage.cache.remove(id)
            storage.updatedAt.remove(id)
            return false
        }
        return true
    }

    /** 统计信息（与引擎同口径，供排障与门禁用）。 */
    @Synchronized
    fun status(): JSONObject {
        storage.loadOnce()
        val total = storage.cache.size
        val archived = storage.cache.values.count { it.optBoolean("archived", false) }
        return JSONObject()
            .put("total", total)
            .put("archived", archived)
            .put("active", total - archived)
            .put("corrupt", storage.corrupt.size)
            .put("dir", storage.dir.absolutePath)
            .put("persist", true)
            .put("max", maxEntries)
            .put("lastWriteError", storage.lastWriteError ?: JSONObject.NULL)
    }

    companion object {
        const val DEFAULT_MAX = 50
        private val SESSION_ROLES = setOf("user", "assistant", "system")
    }
}

/** 编号不像会话时如实点名的删除回执（引擎 remove 的同口径）。 */
private fun badIdResult(id: String): JSONObject = JSONObject()
    .put("found", JSONObject.NULL)
    .put("fileRemoved", false)
    .put("freedBytes", JSONObject.NULL)
    .put("fileError", "编号格式不是 sess_ + 12 位十六进制：$id")

/** 默认标题：`分析会话 yyyy/M/d HH:mm:ss`（与引擎 zh-CN 的 toLocaleString 同形）。 */
private val SESSION_TITLE_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy/M/d HH:mm:ss")

internal fun sessionDefaultTitle(now: Long): String =
    "分析会话 " + SESSION_TITLE_TIME.format(Instant.ofEpochMilli(now).atZone(ZoneId.systemDefault()))
