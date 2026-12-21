package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.session.SessionRoute

/**
 * 会话那五件（批 CT-1-f 第 3 步从 `EngineClientExtras.kt` 拆出来，**不删不改口径**）。
 *
 * 为什么单独成件：CT-1-f 要随运行面退役的是**流式执行与心跳**那一段，而这五件是会话的
 * 本机供给（`LocalServices.sessionRepository` → `SessionRepository`，批 CT-1-c 起的现读），
 * 它们必须活过删除刀——留在 Extras 里会把留下的流段一起带走，或者让那一段死码留在原地。
 * 同包扩展 ⇒ `AppViewModel.kt` 那 21 处调用点一个字都不改。
 */


/**
 * `/sessions` 统一入口：action 分发，成功交出 `result` 段，任何失败交出 null。
 *
 * 批 CT-1-c 起供给方是**本机会话权威**（[zcx.datainsight.platform.session.SessionRepository]），
 * 不再经引擎 `/sessions` 路由——引擎那套写在 payload 领地（`app/.data/sessions`）、重解 payload 就清掉，
 * 而拔运行面之后引擎不再存在。旧目录在本地件首次加载时复制进来（不删原件，留到 CT-1-f）。
 *
 * 为什么静默：会话是「顺手记一笔」，它坏了不该让一次分析失败。界面靠本地缓存兜底。
 */
fun LocalServices.sessions(action: String, params: JSONObject = JSONObject()): JSONObject? =
    sessionRepository?.let { SessionRoute.dispatch(it, action, params) }

/** 建会话，返回会话 id；失败返回 null（调用方按「这一轮不记录会话」继续跑）。 */
fun LocalServices.createSession(agentId: String, datasetId: String, goal: String? = null, title: String? = null): String? {
    val params = JSONObject().put("agentId", agentId).put("datasetId", datasetId)
    if (!goal.isNullOrBlank()) params.put("goal", goal)
    if (!title.isNullOrBlank()) params.put("title", title)
    return sessions("create", params)?.optStringOrNull("id")
}

/**
 * 追加一条消息。返回是否记上了——调用点不依赖它，但排障时能说清「哪一步没落盘」。
 * `evidence` 只给助手消息（追问答复）用；`usage` 同理（本回合窗行），不给就不写键。
 */
fun LocalServices.addSessionMessage(
    sessionId: String,
    role: String,
    content: String,
    evidence: JSONObject? = null,
    extras: SessionMessageExtras = SessionMessageExtras(),
): Boolean {
    val params = JSONObject().put("sessionId", sessionId).put("role", role).put("content", content)
    if (evidence != null) params.put("evidence", evidence)
    if (!extras.usage.isNullOrBlank()) params.put("usage", extras.usage)
    if (!extras.diagnostics.isNullOrBlank()) params.put("diagnostics", extras.diagnostics)
    return sessions("addMessage", params) != null
}

/** 把报告挂到会话上。 */
fun LocalServices.setSessionReport(sessionId: String, reportId: String): Boolean =
    sessions("setReport", JSONObject().put("sessionId", sessionId).put("reportId", reportId)) != null

/**
 * 会话列表。`result` 是**数组**不是对象，所以不能走 [sessions] 的对象口。
 * 失败返回 null：调用方据此区分「没有会话（空数组）」与「没问着（null）」。
 */
fun LocalServices.listSessions(includeArchived: Boolean = false): JSONArray? =
    sessionRepository?.let { SessionRoute.list(it, includeArchived) }

/** 读一条会话（批次C：会话历史"打开/继续"的读侧）。不存在或损坏交 null，不猜。 */
fun LocalServices.readSession(sessionId: String): JSONObject? =
    sessions("get", JSONObject().put("sessionId", sessionId))
