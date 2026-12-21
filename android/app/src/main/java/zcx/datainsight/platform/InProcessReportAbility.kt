package zcx.datainsight.platform

import com.stragent.agent.plugin.PluginCapability
import zcx.datainsight.platform.agent.InProcessAgents

/**
 * S4-C：把上游 `agent-report` 的声明折成**聊天里那份报告能力描述**。
 *
 * 为什么单独成件：`InProcessCatalog` 那张只读卡有锁——"不许替 core 编落位与风险级"；
 * 这里出现的 `surface = AGENT` 不是替 core 声明，而是本机档案的报告位本身就在 agent 面，
 * 把两件事分开放，锁的射程与这里的用途各自成立。
 * 参数一律走引擎同一把解析器 [EnginePayloads.params]，不另写一份 schema 读取口径。
 */
object InProcessReportAbility {

    fun ability(faces: List<PluginCapability>): AbilityDescriptor? {
        val face = faces.firstOrNull { it.kind.endsWith("agent-report") } ?: return null
        val schema = face.inputSchemaJson
        val raw = schema?.let { json ->
            runCatching { EnginePayloads.params(org.json.JSONObject(json)) }.getOrNull()
        } ?: emptyList()
        /* 显示序按声明走：JSONObject 的键序不可靠（实现相关），有 propertyOrder 就用它，没有就原样。 */
        val order = schema?.let { json ->
            runCatching {
                org.json.JSONObject(json).optJSONArray("propertyOrder")?.let { arr ->
                    (0 until arr.length()).map { arr.optString(it) }
                }
            }.getOrNull()
        }
        val params = if (order == null) raw else raw.sortedBy { spec ->
            order.indexOf(spec.name).let { if (it < 0) Int.MAX_VALUE else it }
        }
        return AbilityDescriptor(
            method = InProcessAgents.REPORT_METHOD,
            description = face.description,
            keywords = emptyList(),
            params = params,
            timeoutSeconds = 0,
            execType = "LOCAL",
            confirmRequired = false,
            surface = Surfaces.AGENT,
        )
    }
}
