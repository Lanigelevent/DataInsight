package zcx.datainsight.platform.agent

/**
 * 分析路径的标识同源（决策 D-1 / D-8；批 CT-1-f 收窄）。
 *
 * 设备内 Node 引擎的运行面已整体退役，**只剩进程内这一条路**，所以这里不再是一个"两路开关"：
 * 没有 `of(raw)` 换算、没有"认不出的值按哪条跑"、也没有路径选择控件。留着它们就是留一颗
 * 永远选不到东西的死开关（本仓 2026-11-13 刚照出过同形的「重启引擎」死按钮）。
 *
 * 两条纪律仍然有效：
 * ① **标识只有一个出处**——报告构造侧与追问放行判定侧都从这里取 id，否则每次追问被误拒，
 *    症状长得像"追问逻辑坏了"（`RunIdentity` 判的是报告里的 id 与当下生效的 id 是否同一）；
 * ② 归档与设备侧靠这枚 id 分清"是谁产的"，不读环境变量、不从别的进程倒推。
 */
object AnalysisPaths {
    /** 进程内那条路径自己的 agent 标识：它进报告，归档与设备侧才分得清是谁产的。 */
    const val IN_PROCESS_AGENT_ID = "stragent-in-process"

    /** 路径 slug：诊断包 config 与设备侧镜像认这一串（历史上它是 prefs 开关的取值）。 */
    const val IN_PROCESS_SLUG = "in-process"

    /** 一份报告是不是进程内那条路产的：判据与设备侧分档读这个，不读环境变量。 */
    fun fromProcessIn(agentId: String?): Boolean = agentId == IN_PROCESS_AGENT_ID
}
