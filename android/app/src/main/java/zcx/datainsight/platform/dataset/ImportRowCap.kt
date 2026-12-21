package zcx.datainsight.platform.dataset

/**
 * 导入的行上限（批 CT-0b）。
 *
 * 引擎把 10000 这一刀住在各解析器**内部**：csv / xlsx / ods 截到 1 万行并记一条
 * `源表共 N 行，按上限只导入前 10000 行`；json / html / markdown 那一族**不截**
 * （现量：10002 行的 csv 引擎给 10000 行 + 一条 note，10002 个对象的 json 原样 10002 行）。
 * 本机这一侧 csv 由上游 core 的 `parseDelimited` 已经截好，而 `vendor/stragent` 的暂抄件不截
 * ——所以这一刀必须在这里补上，否则一张 10002 行的 Excel 会静默多带 2 行进数据集，
 * 而且少的那条 note 正是用户唯一能看见"少了一部分"的地方。
 *
 * 措辞只住这一个函数：[LocalTextSupport.finalizeTable] 也调它，两处不会各写一遍再漂移。
 */
internal object ImportRowCap {

    const val MAX_ROWS = 10_000

    /** 引擎 finalize 的原话，逐字（改它等于换口径，不是在改文案）。 */
    fun note(total: Int, kept: Int): String = "源表共 $total 行，按上限只导入前 $kept 行"

    /**
     * 解析器内部那一刀：超过上限就截（core 的 csv 已经截过，`alreadyTruncated` 带上来；
     * `vendor/stragent` 那几件**不截**，所以二进制那一族由这里补上同一刀）。
     */
    fun cap(rows: List<List<String>>, totalRows: Int, alreadyTruncated: Boolean): Pair<List<List<String>>, List<String>> {
        val kept = if (rows.size > MAX_ROWS) rows.take(MAX_ROWS) else rows
        val total = maxOf(totalRows, rows.size)
        return kept to if (alreadyTruncated || kept.size < total) listOf(note(total, kept.size)) else emptyList()
    }

    /**
     * finalize 那一刀：**只补告警、不截**。引擎的 `finalize` 里没有 slice，
     * 条件也只是 `truncated === true || totalRows > body.length`；
     * 在这里顺手截一刀就会把 json / html / markdown 那三档（引擎压根不截）改成截的。
     */
    fun noteOf(rows: List<List<String>>, totalRows: Int, alreadyTruncated: Boolean): List<String> {
        val total = maxOf(totalRows, rows.size)
        return if (alreadyTruncated || rows.size < total) listOf(note(total, rows.size)) else emptyList()
    }
}
