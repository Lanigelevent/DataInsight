package zcx.datainsight.platform.text

/** 一份材料的形状：纯表格 / 纯正文 / 两者并存（照上游 T-096 的三档，不新造第四档）。 */
enum class ContentShape { TABLE, PROSE, MIXED }

/**
 * 形状判定 ＋ **按哪条判的**（用户 2026-11-06 决定 b：自动判 + 用户可覆盖，判错要说清依据）。
 * [reason] 里带现算的读数，不是一句"看起来像文本"。
 */
data class ShapeDecision(val shape: ContentShape, val reason: String)

/**
 * 形状闸：吃**两条解析路各自的结果**，不自己再解析一遍。
 * 表格那条仍是 `LocalTableImport`（引擎冻结基准钉着，逐字不动）；正文那条是 `LocalTextImport`。
 * 两者都读不出时**拒绝**并说清，不折成"空文本"（未加载 ≠ 空库的同一条纪律）。
 */
object TextShape {
    fun decide(tableRows: Int, tableColumns: Int, proseChars: Int, ext: String): ShapeDecision {
        require(tableRows >= 0 && proseChars >= 0) { "形状闸的读数不能为负" }
        val tableSide = "表 $tableRows 行 × $tableColumns 列"
        val proseSide = "正文 $proseChars 字"
        require(tableRows != 0 || proseChars != 0) {
            "这份 .$ext 既解析不出表格也读不出正文：不是空表就是坏文件，请核对原件"
        }
        if (proseChars == 0) {
            return ShapeDecision(ContentShape.TABLE, "只有表格（$tableSide，$proseSide）⇒ 走结构化分析")
        }
        if (tableRows == 0) {
            return ShapeDecision(ContentShape.PROSE, "只有正文（$proseSide，$tableSide）⇒ 走文本分析链")
        }
        return ShapeDecision(ContentShape.MIXED, "两者并存（$tableSide ＋ $proseSide）⇒ 结构化统计与正文语义分析统一进入报告链")
    }

    /** 用户覆盖：只改走哪条链，仍把原判与覆盖事实说出来（不静默改判）。 */
    fun override(decision: ShapeDecision, chosen: ContentShape): ShapeDecision {
        if (chosen == decision.shape) return decision
        return ShapeDecision(chosen, "用户覆盖：原判 ${decision.shape}（${decision.reason}），现按 $chosen 走")
    }
}
