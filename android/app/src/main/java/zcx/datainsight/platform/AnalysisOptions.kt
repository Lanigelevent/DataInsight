package zcx.datainsight.platform

/**
 * 分析设定：报告能力用 enum 参数声明的可选项（行业 / 报告种类 / 详尽程度……）。
 *
 * 口径（D3-D-038）：
 * - 有哪些设定、每个设定有哪些值、默认选哪个，**全部由报告能力的 inputSchema 声明**；
 *   客户端不写死「金融 / 医疗 / 零售」，也不写死「三个维度」——声明里多一个 enum 参数，
 *   界面自动多一行选项（一切皆插件的第一层落法）。
 * - 客户端只负责：把声明渲染成选项、把用户选择归一化后原样传给引擎。
 *   提示词怎么生成、报告结构怎么排、篇幅怎么裁，都是引擎的事（同一事实只有一处权威）。
 */
data class AnalysisOption(
    val name: String,
    /** 引擎声明的中文名（inputSchema.title）；没声明就退回参数名。 */
    val label: String,
    val values: List<String>,
    val defaultValue: String,
    /** 上游 enumTitles 给的「值 → 中文名」；没给就空表，显示时退回值本身。 */
    val valueLabels: Map<String, String> = emptyMap(),
    /** 给用户选择的短说明；上游没写时由报告引擎的通用语义补充。 */
    val description: String = "",
) {
    /** 把用户选择归一化：选了合法值就用它；没选或不认识就退回声明默认值。 */
    fun resolve(choice: String?): String {
        val picked = choice?.trim().orEmpty()
        return if (picked.isNotEmpty() && picked in values) picked else defaultValue
    }

    /** 显示名：只读上游给的 enumTitles，不在本仓造第二份对照表。 */
    fun labelOf(value: String): String = valueLabels[value] ?: value
}

object AnalysisOptions {
    /**
     * 从报告能力声明里挑出「分析设定」：带 enum 的参数就是。
     *
     * datasetId / agentId / goal 这些没有 enum 的参数不会出现在这里；
     * 旧引擎一个 enum 都没声明时返回空表（界面如实说「还没声明」，不摆假选项）。
     */
    fun specs(reportAbility: AbilityDescriptor?): List<AnalysisOption> {
        val ability = reportAbility ?: return emptyList()
        return ability.params
            .filter { it.enumValues.isNotEmpty() }
            .map { spec ->
                val fallback = spec.enumValues.first()
                val declared = spec.defaultValue.trim()
                AnalysisOption(
                    name = spec.name,
                    label = spec.label,
                    values = spec.enumValues,
                    defaultValue = if (declared.isNotEmpty() && declared in spec.enumValues) declared else fallback,
                    valueLabels = spec.enumTitles,
                    description = spec.doc.purpose.ifBlank { descriptionOf(spec.name) },
                )
            }
    }

    private fun descriptionOf(name: String): String = when (name) {
        "industry" -> "决定报告使用的行业语境、关注指标与风险视角；不确定时选「通用」。"
        "reportType" -> "决定报告结构与用途，例如周期概览、专题研判或评估报告；具体选项由报告引擎声明。"
        "depth" -> "决定篇幅与分析展开程度：简要看结论，标准兼顾要点与依据，详尽适合完整研判。"
        "style" -> "决定报告的表达方式与措辞风格，不改变分析材料。"
        "audience" -> "决定报告的阅读对象与解释深度，不改变分析材料。"
        else -> "由报告引擎声明的分析选项；可在报告中查看本次实际采用的设定。"
    }

    /** 「参数名 → 用户选择」→「参数名 → 最终值」（缺省 / 非法都按声明默认值归一）。 */
    fun resolve(specs: List<AnalysisOption>, choices: Map<String, String>): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        for (spec in specs) out[spec.name] = spec.resolve(choices[spec.name])
        return out
    }

    /**
     * 一行摘要：「零售 · 周报 · 详尽」（按声明的维度顺序）。
     *
     * 显示名只看上游 enumTitles；发出去的值仍是 id（`resolve` 不动）。
     */
    fun summary(specs: List<AnalysisOption>, values: Map<String, String>): String {
        if (specs.isEmpty()) return values.values.filter { it.isNotBlank() }.joinToString(" · ")
        return specs
            .mapNotNull { spec -> values[spec.name]?.takeIf { it.isNotBlank() }?.let { spec.labelOf(it) } }
            .joinToString(" · ")
    }
}
