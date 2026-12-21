package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject

/**
 * 一条会话消息（D5-T-195，从 dsh-go session API 引进）。
 *
 * 与引擎侧 session-store.js 的消息形状一致：role + content + timestamp + toolCalls?。
 * Kotlin 侧只缓存元信息用于列表展示；完整消息历史从引擎 /sessions get 取。
 */
/** 助手消息的扩展字段；不为空才落盘，旧消息没有这些键。 */
data class SessionMessageExtras(
    val evidence: JSONObject? = null,
    val usage: String? = null,
    val diagnostics: String? = null,
)

data class SessionMessage(
    val role: String, // "user" | "assistant" | "system"
    val content: String,
    val timestamp: Long,
    val toolCalls: List<ToolCall> = emptyList(),
) {
    data class ToolCall(
        val method: String,
        val ok: Boolean,
        val timestamp: Long,
    )
}

/**
 * 会话摘要（列表展示用）。
 *
 * 为什么只缓存摘要而不是完整会话：完整会话含消息历史与工具调用轨迹，体积大且变化频繁；
 * 列表只需要 id/title/updatedAt/archived/reportId 五个字段来渲染与排序。
 * 用户点进某个会话时再从引擎拉完整数据（懒加载）。
 */
data class SessionSummary(
    val id: String,
    val agentId: String,
    val datasetId: String,
    val title: String,
    val createdAt: Long,
    val updatedAt: Long,
    val archived: Boolean,
    val reportId: String?,
    val messageCount: Int,
) {
    val updatedLabel: String
        get() = java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.getDefault())
            .format(java.util.Date(updatedAt))

    val visible: Boolean
        get() = messageCount > 0 || reportId != null
}

/**
 * 会话存储（D5-T-195）。
 *
 * 与 ReportArchive 的区别：
 *   - ReportArchive 存报告全文（Markdown），会话存储只存摘要（元信息）
 *   - ReportArchive 用 TextCodec 自定义格式，会话存储用 JSON（字段多、嵌套深）
 *   - ReportArchive 上限 20 份，会话存储上限 50 份（与引擎侧 DATAINSIGHT_MAX_SESSIONS 对齐）
 *
 * 持久化位置：SharedPreferences "datainsight.ui" 的 "session.cache" 键。
 * 数据来源：引擎 /sessions list 端点的响应缓存；引擎是权威源，Kotlin 侧只是缓存。
 *
 * 为什么要有缓存：引擎可能在后台被杀/重启，缓存保证 UI 在引擎未就绪时仍能展示历史列表。
 * 缓存与引擎的同步策略：每次引擎可用时全量刷新缓存（list action）。
 */
object SessionStore {
    const val MaxEntries = 50

    /** 落盘键。公开给 AppViewModel 用——键名写两处，改一处就有一半读不到缓存。 */
    const val PrefsKey = "session.cache"

    /**
     * 从 JSON 数组解析会话摘要列表。引擎 /sessions list 的 result 字段直接传入。
     *
     * `messageCount` 有两个来源（D5-T-202）：
     *   · 引擎给的完整会话带 `messages` 数组（真值，按数组长度算）；
     *   · 本地缓存只存摘要，落盘键就是 `messageCount`。
     * 只认 `messages` 会让缓存回读后的条数永远归零——界面上一排会话都写「0 条消息」。
     * 所以优先认显式的 `messageCount`，没有再回落到数组长度。
     */
    fun decode(jsonArray: JSONArray): List<SessionSummary> {
        val out = mutableListOf<SessionSummary>()
        for (i in 0 until jsonArray.length()) {
            val obj = jsonArray.optJSONObject(i)
            val id = obj?.optString("id", "").orEmpty()
            if (obj != null && id.isNotBlank()) {
                out.add(
                    SessionSummary(
                        id = id,
                        agentId = obj.optString("agentId", ""),
                        datasetId = obj.optString("datasetId", ""),
                        title = obj.optString("title", ""),
                        createdAt = obj.optLong("createdAt", 0L),
                        updatedAt = obj.optLong("updatedAt", 0L),
                        archived = obj.optBoolean("archived", false),
                        reportId = obj.optStringOrNull("reportId"),
                        messageCount = messageCountOf(obj),
                    ),
                )
            }
        }
        return out.sortedByDescending { it.updatedAt }.take(MaxEntries)
    }

    /** 条数：显式 `messageCount` 优先（缓存形态），否则数引擎给的 `messages`（完整会话形态）。 */
    private fun messageCountOf(obj: JSONObject): Int =
        if (obj.has("messageCount")) {
            obj.optInt("messageCount", 0)
        } else {
            obj.optJSONArray("messages")?.length() ?: 0
        }

    /** 会话摘要列表 → JSON 字符串（落盘用）。 */
    fun encode(sessions: List<SessionSummary>): String {
        val arr = JSONArray()
        for (s in sessions) {
            arr.put(
                JSONObject().apply {
                    put("id", s.id)
                    put("agentId", s.agentId)
                    put("datasetId", s.datasetId)
                    put("title", s.title)
                    put("createdAt", s.createdAt)
                    put("updatedAt", s.updatedAt)
                    put("archived", s.archived)
                    if (s.reportId != null) put("reportId", s.reportId)
                    put("messageCount", s.messageCount)
                },
            )
        }
        return arr.toString()
    }

    /** JSON 字符串 → 会话摘要列表（读盘用）。 */
    fun decode(text: String): List<SessionSummary> {
        if (text.isBlank()) return emptyList()
        return try {
            decode(JSONArray(text))
        } catch (_: org.json.JSONException) {
            emptyList()
        }
    }

    /** 按 id 查找。 */
    fun findById(sessions: List<SessionSummary>, id: String): SessionSummary? =
        sessions.find { it.id == id }

    /** 按数据集 id 筛选。 */
    fun findByDataset(sessions: List<SessionSummary>, datasetId: String): List<SessionSummary> =
        sessions.filter { it.datasetId == datasetId }

    /** 按智能体 id 筛选。 */
    fun findByAgent(sessions: List<SessionSummary>, agentId: String): List<SessionSummary> =
        sessions.filter { it.agentId == agentId }

    /** 过滤归档/活跃。 */
    fun filterArchived(sessions: List<SessionSummary>, includeArchived: Boolean): List<SessionSummary> =
        if (includeArchived) sessions else sessions.filter { !it.archived }
}
