package zcx.datainsight.platform.agent

import com.stragent.core.ports.PrefsStore
import com.stragent.core.report.ReportLib

/**
 * 进程内这一路**实际用的**分析设定（决策 N1：本批只统一进程内这一侧的值域）。
 *
 * 为什么现在不能"统一两处"：引擎那侧的知识包按**中文轴值**选包（`stepx/lib/agent-runtime.js`
 * 里 `brief.industry === '零售'`，轴值只有 6 档），而上游 `ReportLib` 是 **47 个 id**——差异在值域，
 * 不在格式。把界面清单一次换成 47 个 id 再喂给 Node 那路，等于让 41 档落到引擎不认的值上，
 * **换权威会把现在能跑的那条路换坏**。所以这里只从 `ReportLib` 取值；两份值域合成一份
 * 已登记为外部请求（契约 §7 ⑪），并在 CT/CU 引擎目录消失时收口。
 *
 * ⚠ 不许在本仓另建一张"47 id ↔ 6 中文"的对照表：那是第三份真值，同一件事三处各写一遍，
 * 迟早有一处会改而另两处不动（本仓在 `D5-T-230` / `D5-T-237` 记过两次的形状）。
 *
 * ⚠ 今天**没有写侧**：main 源码里没有任何一处调用 `ReportLib.set*`，所以这里读到的一直是上游默认档。
 * 落盘与"换个实例读得回"已由 `InProcessSettingsTest` 钉住，但"用户选的设定跨启动留住"这句话
 * 要等 CW 那批补上输入面才成立——在那之前不许把它当成已兑现的能力写进界面文案。
 */
object InProcessSettings {
    /**
     * 交给 `generateInsight(styleOverrides=…)` 的那份。
     *
     * 键**一律取上游公开的覆盖键别名**（`ReportLib.*_PREF_KEY`，其注释明写就是给工具层组装
     * `styleOverrides` 用的）：抄一个字母抄错不会报错，只会表现为"设定留住了但带不回引擎"。
     * 契约 §3 的键名由 `InProcessSettingsTest` 拿字面量独立对账——两侧同源就比不出东西。
     *
     * 空的自由文本**不发**："没写"与"写了空串"在引擎侧是两件事。
     */
    fun overrides(prefs: PrefsStore): Map<String, String> = linkedMapOf(
        ReportLib.INDUSTRY_PREF_KEY to ReportLib.getIndustry(prefs).id,
        ReportLib.TYPE_PREF_KEY to ReportLib.getReportType(prefs).id,
        ReportLib.STYLE_PREF_KEY to ReportLib.getReportStyle(prefs).id,
        ReportLib.DEPTH_PREF_KEY to ReportLib.getDepth(prefs),
        ReportLib.AUDIENCE_PREF_KEY to ReportLib.getAudience(prefs),
        ReportLib.REQ_PREF_KEY to ReportLib.getRequirements(prefs),
    ).filterValues { it.isNotBlank() }

    /** 给人看的那一行：用 label 不用 id。值与显示各归各，不许互换着糊（否则用户看到的和发出去的不是一件事）。 */
    fun summary(prefs: PrefsStore): String = listOf(
        ReportLib.getIndustry(prefs).label,
        ReportLib.getReportType(prefs).label,
        ReportLib.getReportStyle(prefs).label,
        depthLabel(ReportLib.getDepth(prefs)),
    ).filter { it.isNotBlank() }.joinToString(" · ")

    fun depthLabel(depth: String): String = when (depth) {
        "brief" -> "简要"
        "standard" -> "标准"
        "deep" -> "详尽"
        else -> depth
    }
}
