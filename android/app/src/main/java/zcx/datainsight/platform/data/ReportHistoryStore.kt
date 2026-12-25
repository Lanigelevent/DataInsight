package zcx.datainsight.platform.data

import zcx.datainsight.platform.ArchivedReport

/**
 * 报告历史的唯一写入口（P1/ARC-02）：分析归档与文本报告归档都经这里串行变换并落盘。
 * 锁内执行 "读当前 → 变换 → 落盘 → 通知状态"，避免两个入口各自读后写互相覆盖。
 */
class ReportHistoryStore(
    private val load: () -> List<ArchivedReport>,
    private val persist: (List<ArchivedReport>) -> Boolean,
    private val onChanged: (List<ArchivedReport>) -> Unit,
) {
    private val lock = Any()

    fun mutate(transform: (List<ArchivedReport>) -> List<ArchivedReport>): Boolean = synchronized(lock) {
        val next = transform(load())
        val ok = persist(next)
        if (ok) onChanged(next)
        ok
    }
}
