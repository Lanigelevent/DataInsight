package zcx.datainsight.platform

/**
 * 预览里那张**可以被改**的表（D3-D-056 第 4 条：结果必须过"预览可编辑 + 用户点确认"才进数据集）。
 *
 * 这一层存在的意义是把两件事分开：
 *   - [OcrTable] 说"机器读到了什么、哪几格它自己都不信"；
 *   - 这一层说"用户现在看到的是什么、还差几格没人管"。
 * 用户改过的那一格，未确认标记就地摘掉——**是他确认的，不是机器确认的**；没改过的仍挂着，
 * 直到确认导入那一刻被数出来报给他（[unconfirmed]）。
 *
 * 零 Android 依赖（D3-D-045）：所有修改都返回新副本，界面拿到的永远是完整的一份，
 * 不会出现"改了一半、预览与导入用的不是同一份"。
 */
data class OcrPreview(
    val header: List<String>,
    val rows: List<List<String>>,
    val uncertain: List<List<Boolean>>,
    val source: String,
    val notes: List<String>,
    /** OCR 原始文字；可编辑，用于正文或混合材料导入。 */
    val rawText: String = "",
) {
    val columns: Int get() = header.size

    /** 还挂着"未确认"的格数——确认导入前必须报给用户，不能悄悄进表。 */
    fun unconfirmed(): Int = uncertain.count { row -> row.any { it } }

    fun cell(row: Int, col: Int): String = rows.getOrNull(row)?.getOrNull(col).orEmpty()

    /** 改一格：值换掉，那一格的未确认摘掉（用户就是权威）。 */
    fun withCell(row: Int, col: Int, text: String): OcrPreview {
        if (rows.getOrNull(row)?.getOrNull(col) == null) return this
        // 显式标注类型：不写的话 `MutableList` 与 `List` 的最近公共父类会被推成 List<Any>，
        // 于是 copy(...) 那两行报"参数类型不匹配"（本批首跑就是这么红的，编译器没骗人）。
        val newRows: List<List<String>> = rows.mapIndexed { r, line ->
            if (r == row) line.toMutableList().also { it[col] = text } else line
        }
        val newFlags: List<List<Boolean>> = uncertain.mapIndexed { r, line ->
            if (r == row) line.toMutableList().also { it[col] = false } else line
        }
        return copy(rows = newRows, uncertain = newFlags)
    }

    /** 改表头：标题也是用户能修的（OCR 常把"销售额"读成"销 售 额"）。 */
    fun withHeader(col: Int, text: String): OcrPreview {
        if (header.getOrNull(col) == null) return this
        return copy(header = header.toMutableList().also { it[col] = text })
    }

    /** 加一行 / 删一行：识别漏了一行时用户能补，不必回头重拍。
     *  `+` 两侧都要显式给出**元素类型**是 `List<…>`，否则重载会被推成"追加一个 String 元素"，
     *  整个矩阵的类型塌成 `List<Any>`（编译器在这里报的"参数类型不匹配"是准的）。 */
    fun withRowAdded(): OcrPreview = copy(
        rows = rows + listOf<List<String>>(List(columns) { "" }),
        uncertain = uncertain + listOf<List<Boolean>>(List(columns) { false }),
    )

    fun withRowRemoved(row: Int): OcrPreview {
        if (rows.getOrNull(row) == null) return this
        return copy(rows = rows.filterIndexed { i, _ -> i != row }, uncertain = uncertain.filterIndexed { i, _ -> i != row })
    }

    fun withRawText(text: String): OcrPreview = copy(rawText = text)

    companion object {
        /** 从重建结果起一份预览：矩阵补齐成等宽（重建允许"这一行短一截"，编辑界面不许）。 */
        fun of(grid: OcrGrid, source: String, rawText: String = ""): OcrPreview {
            val width = grid.columns.coerceAtLeast(1)
            fun pad(line: List<String>) = List(width) { line.getOrElse(it) { "" } }
            fun padFlags(line: List<Boolean>) = List(width) { line.getOrElse(it) { true } }
            return OcrPreview(
                header = pad(grid.header),
                rows = grid.rows.map(::pad),
                uncertain = grid.uncertain.map(::padFlags),
                source = source,
                notes = grid.notes,
                rawText = rawText,
            )
        }
    }
}
