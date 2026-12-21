package zcx.datainsight.platform.session

import org.json.JSONArray
import org.json.JSONObject

/**
 * 会话动作的分发（批 CT-1-c）：形状照引擎 `POST /sessions` 的 action 分发，
 * 成功交出 result 段、失败交出 null——与 [EngineClientExtras] 那组扩展的静默契约一致：
 * 会话是「顺手记一笔」，它坏了不该让一次分析失败。
 */
internal object SessionRoute {

    fun dispatch(repo: SessionRepository, action: String, params: JSONObject): JSONObject? {
        return try {
            when (action) {
                "create" -> create(repo, params)
                "get" -> repo.get(required(params, "sessionId") ?: return null)
                "addMessage" -> addMessage(repo, params)
                "setReport" -> setReport(repo, params)
                "rename" -> rename(repo, params)
                "archive" -> archive(repo, params)
                "delete" -> repo.remove(params.optString("sessionId", ""))
                "status" -> repo.status()
                else -> null
            }
        } catch (_: java.io.IOException) {
            null
        } catch (_: org.json.JSONException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
    }

    fun list(repo: SessionRepository, includeArchived: Boolean): JSONArray = repo.list(includeArchived)

    private fun create(repo: SessionRepository, params: JSONObject): JSONObject? {
        val agentId = required(params, "agentId") ?: return null
        val datasetId = required(params, "datasetId") ?: return null
        return repo.create(agentId, datasetId, params.opt("title") as? String, params.opt("goal") as? String)
    }

    private fun addMessage(repo: SessionRepository, params: JSONObject): JSONObject? {
        val sessionId = required(params, "sessionId") ?: return null
        val role = required(params, "role") ?: return null
        if (!params.has("content")) return null
        return repo.addMessage(
            sessionId,
            role,
            params.opt("content")?.toString() ?: "",
            params.optJSONArray("toolCalls"),
            zcx.datainsight.platform.SessionMessageExtras(
                evidence = params.optJSONObject("evidence"),
                usage = params.optString("usage", "").takeIf { it.isNotBlank() },
                diagnostics = params.optString("diagnostics", "").takeIf { it.isNotBlank() },
            ),
        )
    }

    private fun setReport(repo: SessionRepository, params: JSONObject): JSONObject? {
        val sessionId = required(params, "sessionId") ?: return null
        val reportId = required(params, "reportId") ?: return null
        repo.setReport(sessionId, reportId)
        return JSONObject().put("ok", true)
    }

    private fun rename(repo: SessionRepository, params: JSONObject): JSONObject? {
        val sessionId = required(params, "sessionId") ?: return null
        val title = required(params, "title") ?: return null
        repo.rename(sessionId, title)
        return JSONObject().put("ok", true)
    }

    private fun archive(repo: SessionRepository, params: JSONObject): JSONObject? {
        val sessionId = required(params, "sessionId") ?: return null
        repo.archive(sessionId, params.opt("archived") != false)
        return JSONObject().put("ok", true)
    }

    private fun required(params: JSONObject, key: String): String? =
        params.optString(key, "").takeIf { it.isNotEmpty() }
}
