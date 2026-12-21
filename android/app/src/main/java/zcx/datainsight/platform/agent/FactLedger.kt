package zcx.datainsight.platform.agent

import com.stragent.core.brief.buildDatasetBrief
import com.stragent.core.dataset.AggregateItem
import com.stragent.core.dataset.ColumnStat
import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.aggregateBy
import com.stragent.core.dataset.pickDefaultColumns
import com.stragent.core.dataset.summarize
import com.stragent.core.report.AnomalyScanResult
import com.stragent.core.report.AnomalySeverity
import com.stragent.core.report.scanAnomaliesPublic
import com.stragent.core.stats.CrossTabReport
import com.stragent.core.stats.GroupTrendReport
import com.stragent.core.stats.crossTabulateWithYield
import com.stragent.core.stats.findMonthIndex
import com.stragent.core.stats.groupTrend
import com.stragent.core.stats.pickSecondDimension

/**
 * 列角色（指标/维度/日期/第二维度）。**只作用于本仓事实账本**：契约 §3 写明上游⑥（列角色参数）
 * 答复前不传给模型，故本类型绝不进 styleOverrides / 任何发往模型的载荷（有静态锁 + 变异钉住）。
 * 下标为 null 时由 core 的默认挑列逻辑兜底。
 */
data class ColumnRoles(
    val metric: Int? = null,
    val dimension: Int? = null,
    val date: Int? = null,
    val secondDimension: Int? = null,
)

/**
 * 事实账本（阶段 D）：把上游 core 的确定性统计组装成一个结构化对象，供报告要点层与 AMOO 事实叙述消费。
 * 上游没有现成账本 API（grep FactLedger/事实账本 零命中），故 App 侧组装；每个数字都可回溯内存原始行
 * （core 恒走 tier-1）。本层纯 Kotlin、零 Android 依赖，JVM 可测。
 */
data class FactLedger(
    val datasetName: String,
    val rows: Int,
    val columns: List<ColumnStat>,
    val aggregates: List<AggregateItem>,
    val trend: GroupTrendReport?,
    val cross: CrossTabReport?,
    val anomalies: AnomalyScanResult,
    val brief: String,
    /**
     * 聚合用的**维度列名与数值列名**（批 CO-2 加，供图与口径说明用）。
     *
     * 为什么要在账本里留名字：账本原来只交"分组结果"，列名在建账本时用完就丢了——
     * 一张「结构分布 · 渠道」的图若说不出画的是哪一列，就等于让用户对着一堆柱子猜口径。
     * 索引（`roles` 挑出来的那两个下标）是本层的实现细节，名字才是能对用户讲的事实。
     */
    val dimensionColumn: String = "",
    val valueColumn: String = "",
) {
    /**
     * AMOO 事实叙述的 Top-K（阶段 D 依赖件）：只取非 LOW 发现与前 K 聚合，拼成短条目控制字数。
     * AMOO 单条上限 2600 字（D-063），调用方负责再裁剪；这里只保证「取的是事实、不是模型编的」。
     */
    fun topFacts(k: Int): List<String> {
        val findings = anomalies.findings
            .filter { it.severity != AnomalySeverity.LOW }
            .take(k)
            .map { "${it.severity}/${it.kind} ${it.metric}：${it.detail}" }
        val aggs = aggregates.take(k).map { "${it.label}=${it.value}（${it.count} 行）" }
        return (findings + aggs).take(k.coerceAtLeast(0))
    }
}

object FactLedgerBuilder {
    /** 空数据给空账本（不假装统计过）；其余索引越界时 core 各函数自行返回 null/空，不在此硬猜。 */
    fun build(dataset: Dataset, roles: ColumnRoles = ColumnRoles()): FactLedger {
        if (dataset.rows.isEmpty()) {
            return FactLedger(dataset.name, 0, emptyList(), emptyList(), null, null, scanAnomaliesPublic(dataset), "")
        }
        val defaults = pickDefaultColumns(dataset)
        val value = roles.metric ?: defaults.value
        val dim = roles.dimension ?: defaults.category
        val date = roles.date ?: findMonthIndex(dataset)
        val second = roles.secondDimension ?: pickSecondDimension(dataset, dim)
        return FactLedger(
            datasetName = dataset.name,
            rows = dataset.rows.size,
            columns = summarize(dataset),
            aggregates = aggregateBy(dataset, dim, value, "sum"),
            trend = groupTrend(dataset, dim, value, date),
            cross = crossTabulateWithYield(dataset, dim, second, value),
            anomalies = scanAnomaliesPublic(dataset, dim),
            brief = buildDatasetBrief(dataset),
            dimensionColumn = dataset.columns.getOrNull(dim).orEmpty(),
            valueColumn = dataset.columns.getOrNull(value).orEmpty(),
        )
    }
}
