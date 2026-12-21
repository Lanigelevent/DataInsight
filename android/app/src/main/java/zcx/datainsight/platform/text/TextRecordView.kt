package zcx.datainsight.platform.text

import com.stragent.core.dataset.TextContent

/**
 * T1b：一条正文记录的阅读视图。确定性读数在这里一次算齐，界面只念——
 * 不在 Composable 里现算统计（那会让重组重复算，也没法离线钉住）。
 *
 * 性质说清：[points] 是**抽取式**（原文句子），不是模型总结；本视图不含任何模型产出。
 * T3-b：混合记录的表格半只交一行形状（"N 行 × M 列"）——结构化统计与正文语义分析统一进入报告链，
 * 本页的总结/追问材料仍只有正文段落。
 */
data class TextRecordView(
    val id: String,
    val name: String,
    val prose: String,
    val content: TextContent,
    val stats: TextStats,
    val points: List<ExtractivePoint>,
    val mixedTable: String? = null,
) {
    companion object {
        fun of(id: String, name: String, prose: String, mixedTable: String? = null): TextRecordView {
            val content = ProseSegments.content(prose)
            return TextRecordView(id, name, prose, content, TextStats.of(content), ExtractivePoints.of(content), mixedTable)
        }
    }
}
