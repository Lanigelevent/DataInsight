package zcx.datainsight.platform.studio

import java.net.URLEncoder
import java.util.UUID
import org.json.JSONObject

/**
 * Studio 回合供给（T-STUDIO-LLM-PROTO-1）：HTTP 建项目 + WS 一回合。
 *
 * 从 [StudioClient] 拆出（detekt TooManyFunctions）：登录七动作留原处，本件只管"聊天面"。
 * cookie 只从会话文件读进内存交给 WS 握手；错误文案不含 cookie（归因唯一出口仍过脱敏）。
 */
class StudioChatClient(
    private val env: StudioEnv,
    private val store: StudioSessionStore,
    private val transport: StudioTransport,
    chatTransportOverride: StudioChatTransport? = null,
) : StudioChatPort {

    private val projectCache = LinkedHashMap<String, String>(16, 0.75f, true)
    private val chatTransport: StudioChatTransport by lazy { chatTransportOverride ?: OkHttpStudioChatTransport() }

    /** 会话 cookie：只交内存给 WS 握手；空串 = 未登录。 */
    fun sessionCookie(): String = store.readSession().cookie

    override fun chatTurn(model: String, text: String, onText: ((String) -> Unit)?): StudioTurnResult {
        val cookie = sessionCookie()
        if (cookie.isEmpty()) {
            throw StudioChatException("选了 Step Studio 但登录态已失效，不调用（不悄悄换通道）")
        }
        val key = StudioPrompt.projectKey(text, model)
        val projectId = ensureProject(key, model, cookie)
        return chatTransport.turn(StudioTurnPlan(projectId, model, text, null, cookie), onText)
    }

    override fun cancelActive() = chatTransport.cancelActive()

    private fun ensureProject(key: String, model: String, cookie: String): String {
        synchronized(projectCache) { projectCache[key]?.let { return it } }
        val created = createProject(model, cookie)
        val evicted = synchronized(projectCache) {
            projectCache[key] = created
            var oldest: String? = null
            while (projectCache.size > StudioChatProtocol.MAX_PROJECTS) {
                val first = projectCache.entries.first()
                oldest = first.value
                projectCache.remove(first.key)
            }
            oldest
        }
        if (evicted != null) deleteProject(evicted, cookie)
        return created
    }

    private fun createProject(model: String, cookie: String): String {
        val label = "DataInsight"
        val body = JSONObject()
            .put("name", label)
            .put("projectType", "web")
            .put("model", model.ifEmpty { "auto" })
            .put("builderType", "app")
            .put("productType", "app")
            .put("description", label)
            .put("source", "home")
            .put("clientRequestId", UUID.randomUUID().toString())
        val res = transport.httpCall(
            env.apiBase + StudioProtocol.PROJECTS_PATH,
            "POST",
            body.toString(),
            StudioJar(cookie),
            form = false,
        )
        val reply = res as? StudioTransport.Call.Reply
        val status = reply?.status ?: -1
        val doc = reply?.let { runCatching { JSONObject(it.text) }.getOrNull() }
        val id = doc?.let { d ->
            val projectId = d.optJSONObject("project")?.optString("id", "").orEmpty()
            projectId.ifEmpty { d.optString("id", "") }
        } ?: ""
        val problem = when {
            reply == null -> "连不上 Step Studio（创建项目失败）"
            status == 401 || status == 403 -> "Step Studio 登录已过期（HTTP $status），请重新登录"
            status !in 200..299 -> "Step Studio 返回 HTTP $status"
            doc == null -> "创建 Step Studio 项目失败：响应不是 JSON"
            id.isEmpty() -> "创建 Step Studio 项目失败：响应里没有项目编号"
            else -> ""
        }
        if (problem.isNotEmpty()) throw StudioChatException(problem)
        return id
    }

    private fun deleteProject(projectId: String, cookie: String) {
        runCatching {
            transport.httpCall(
                env.apiBase + StudioProtocol.PROJECTS_PATH + "/" + URLEncoder.encode(projectId, "UTF-8"),
                "DELETE",
                null,
                StudioJar(cookie),
                form = false,
            )
        }
    }
}
