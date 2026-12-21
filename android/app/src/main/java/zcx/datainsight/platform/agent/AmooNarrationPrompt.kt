package zcx.datainsight.platform.agent

/**
 * AMOO 事实叙述的 prompt（D3-D-063 ⑤）：只喂事实账本的 Top-K，明确禁止编数与分条。
 * 单条上限 2600 字是 AMOO 的硬限制（D-063）；这里再留 200 字余量，超长先裁事实而不是裁要求句。
 */
object AmooNarrationPrompt {
    const val MAX_CHARS = 2_400
    private const val MAX_FACTS = 6

    fun of(ledger: FactLedger): String {
        val facts = ledger.topFacts(MAX_FACTS)
        val body = buildString {
            appendLine("请只根据下面的事实，用中文写一段 100~180 字的简报叙述。不要编造数字，不要分条列举，不要添加事实之外的信息。")
            appendLine()
            appendLine("数据集：${ledger.datasetName}（${ledger.rows} 行）")
            if (facts.isEmpty()) {
                appendLine("这一轮没有可用的聚合与异常事实：请只说明数据规模，不要编造任何数字。")
            } else {
                appendLine("事实：")
                facts.forEach { appendLine("- $it") }
            }
        }.trimEnd()
        return body.take(MAX_CHARS)
    }
}
