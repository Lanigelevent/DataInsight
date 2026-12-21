package zcx.datainsight.platform.dataset

/**
 * T1b 后续（设备取证抓到的真缺陷）：散文曾被导成「3 行 × 1 列 · CSV」。
 *
 * 表格路优先是对的（txt 里放 CSV 今天就能导，不能改坏），但**退化成单列**的"表格"
 * 往往就是散文被按行切了一刀。这里给一条可解释、可复算的判据：
 *
 *   扩展名属正文族（txt/md/markdown/text）＋ 表格候选只有 ≤1 列 ＋ 首行没有任何分隔符
 *   ⇒ 先试正文路；正文路读不出再退回表格候选。
 *
 * 三个条件都要满足才改判，所以：带分隔符的真表格（哪怕 txt 装 CSV）仍走表格路；
 * 非正文族扩展名（csv/tsv/json…）一律不受影响。判错时回执要说出按哪条判的（用户决定 b）。
 */
object ImportRoute {
    private val PROSE_EXT = setOf("txt", "md", "markdown", "text")
    private const val DELIMITERS = ",\t;|"

    fun proseFirst(ext: String, tableColumns: Int, firstLine: String): Boolean {
        if (ext !in PROSE_EXT) return false
        if (tableColumns > 1) return false
        return firstLine.none { it in DELIMITERS }
    }

    /** 回执里那句"按哪条判的"，与判据同一处权威，不在界面另写一套。 */
    fun reason(ext: String, tableColumns: Int): String =
        ".$ext 首行无分隔符且表格候选只有 $tableColumns 列 ⇒ 判为正文（不是表格）"
}
