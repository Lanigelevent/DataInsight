package zcx.datainsight.platform.agent

import zcx.datainsight.platform.AgentProfile

/**
 * 进程内那一路的智能体档案（CT-1-f 前置 · 2026-11-12 设备现场立案）。
 *
 * 立案现场（专用模拟器，分析路径 = `in-process`，引擎起不来）：概览页读
 * 「由谁生成：由谁生成待引擎就绪」+「引擎还没交出智能体档案」，**分析连配都配不起来**——
 * 因为 `agents` 与 `selectedAgentId` 的唯一出处是引擎 `/search`。
 * 那句话在引擎还在的今天是一句实话，在拔掉运行面之后就是"分析功能整体不可用"的预告。
 *
 * 所以这一枚档案由本机合成：`id` 认 [AnalysisPaths.IN_PROCESS_AGENT_ID]（报告与追问的分流就按它走，
 * 不读 prefs、不读环境变量），名字与「这一路是谁在做」都由 core 的事实给出。
 *
 * 两条刻意的"不写"：
 * ① **工具面留空**——core 声明的是能力面（report / followup / review / editorial / mcp-bridge），
 *    不是某个智能体自带的工具清单；把能力 id 抄成 `tools` 就是拿另一种东西冒充这一种，
 *    界面会照既有分支如实说「未声明自带工具」（**D3-D-047** 的口径：权威是档案声明，没写就不编）。
 * ② **`reportMethod` / `followupMethod` 用本机标识**——这两个字段是**引擎侧概念**，
 *    进程内那一路不发方法名（`InProcessAnalysis` 直接调 `AgentHost.report/followup`）。
 *    它们只用于 `canReport` 与 `profile.followupMethod.isEmpty()` 那两处"有没有这个能力"的判断，
 *    所以必须是**非空且不会被当成引擎方法名发出去**的值。
 */
object InProcessAgents {

    /** 引擎方法名位不能留空（留空 = 界面说"这个智能体没有追问能力"），也不能像引擎方法名（不被发出去）。 */
    const val REPORT_METHOD = "in-process:report"
    const val FOLLOWUP_METHOD = "in-process:followup"

    fun profile(): AgentProfile = AgentProfile(
        id = AnalysisPaths.IN_PROCESS_AGENT_ID,
        name = "AI 生成（进程内）",
        summary = "报告与追问都在本进程里由 str-agent core 计算，全部在本机完成，不联网；数字出自本仓事实账本。",
        focus = emptyList(),
        reportMethod = REPORT_METHOD,
        followupMethod = FOLLOWUP_METHOD,
        pluginId = "str-agent-core",
        pluginName = "str-agent core（进程内）",
        transport = "in-process",
        tools = emptyList(),
        kind = "report",
    )
}
