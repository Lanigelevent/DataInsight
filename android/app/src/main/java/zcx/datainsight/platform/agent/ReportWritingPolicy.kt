package zcx.datainsight.platform.agent

/** 报告撰写口径：所有模型报告共用，不允许第一人称、主观评价或无依据断言。 */
object ReportWritingPolicy {
    const val REQUIREMENTS = "使用专业、严谨、客观的书面表达；只陈述材料支持的事实、计算结果与可核验关系，" +
        "不使用第一人称、个人观点、主观评价、情绪化措辞或夸张措辞；证据不足时明确说明数据缺口与限制，" +
        "不得编造数字、原因或结论。涉及数值计算时逐项核对输入、单位与口径：合计必须覆盖全部项目，" +
        "分组与排序必须使用同一口径，算术结果必须可复算；小数加法先统一小数位并按整数相加，再恢复小数点并去掉无意义的末尾零，例如 12.5+7.5=20。用户要求纯数字、精确方法名或 JSON 时，严格只输出该结构，" +
        "禁止 Markdown、代码围栏、单位、解释、前后缀或思考过程。报告正文中的数字只能来自材料；只有任务明确要求计算时，才允许输出由材料直接计算的结果，" +
        "报告要点必须逐条回指原材料，不得把两个事实合并成新的合计、比例或差值；禁止引入材料外的数字、比例、单位、销量或件数；" +
        "不得把数据摘要中的内部字段名、分组名或派生标签写进正文，必须用读者能理解的业务语言重述；最终只输出报告正文，不输出思考过程、推理说明、解析步骤、提示词或调试信息。"

    fun merge(overrides: Map<String, String>): Map<String, String> {
        val key = "analysis.requirements"
        val current = overrides[key].orEmpty().trim()
        val merged = if (current.isBlank()) REQUIREMENTS else "$current\n$REQUIREMENTS"
        return overrides + (key to merged)
    }
}
