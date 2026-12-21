package zcx.datainsight.platform

import zcx.datainsight.platform.agent.FactLedger

/**
 * 账本供图（批 CO-2 / 排期 D-6 的"诚实补路"那一半）：进程内那路的报告卡图**由事实账本的分组聚合画**。
 *
 * 为什么必须补这一格：Node 那路的图来自引擎（`stepx/lib/agent-runtime.js:1584-1596`），
 * 而进程内那路过去把 `charts` 如实留空——"留空"对质量四维那类**算不出来的东西**是对的，
 * 对图不对：账本里本来就有分组聚合，有却不画，屏上就少一块本可成立的证据，
 * 设备台账那一格还会把它读成缺陷。
 *
 * 规矩照抄引擎那一侧，不另起一套（同一条判据在两处各写一遍是本仓记过账的形状）：
 * 点少于两个不画、只取前 12 个、少画要在 `skipped` 里看得见、标签认不出就不进图。
 * 标题「结构分布 · <维度列>」那两个兜底名与 `agent-runtime.js:1580-1581` 同字，
 * 因为设备侧那一格是按这个形状找图的——两路说法不同就等于同一件事两个名字。
 */
object LedgerCharts {
    /** 与引擎一致：一张图最多画 12 个点（`agent-runtime.js` 的 slice(0, 12)）。 */
    const val MAX_POINTS = 12
    private const val UNLABELED_DIMENSION = "未标注分组列"
    private const val UNLABELED_METRIC = "未标注指标列"

    /**
     * 没有账本或没有可画的分组 ⇒ 交空表（界面那区不摆，比摆一张空图诚实）。
     *
     * 入参可空是调用方的形状决定的：`Modelled` 那路的账本是可选入参。
     * 没账本就不画，**不猜一个点出来**——图上的每个数都必须数得回本轮的原始行。
     */
    fun of(ledger: FactLedger?): List<ReportChart> {
        if (ledger == null) return emptyList()
        val items = ledger.aggregates
        if (items.isEmpty()) return emptyList()
        val usable = items.filter { ChartShapes.isRealLabel(it.label) && it.value.isFinite() && it.value >= 0.0 }
        val points = usable.take(MAX_POINTS).map {
            ChartPoint(
                label = it.label,
                value = it.value,
                display = it.value.toString(),
                share = if (it.share.isFinite()) it.share else null,
            )
        }
        if (points.size < 2) return emptyList()
        val dimension = ledger.dimensionColumn.ifBlank { UNLABELED_DIMENSION }
        return listOf(
            ReportChart(
                id = "structure",
                title = "结构分布 · $dimension",
                series = ChartSeries(
                    kind = ChartKind.Bar,
                    labelColumn = dimension,
                    valueColumn = ledger.valueColumn.ifBlank { UNLABELED_METRIC },
                    points = points,
                    // 分母是账本交来的分组总数：认不出标签的、数值不可用的、超出前 12 个的都要在
                    // 图下那句"有 N 个分组没画"里数得出来，少画不吭声就是这张图在骗人。
                    skipped = items.size - points.size,
                ),
            ),
        )
    }
}
