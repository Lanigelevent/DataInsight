package zcx.datainsight.platform.agent

import com.stragent.core.dataset.AggregateItem
import com.stragent.core.report.AnomalySeverity

/**
 * 确定性追问（CT-1-d 的设备取证补口）：没有模型通道在位时，追问从**事实账本**取材作答。
 *
 * 立案现场（2026-11-12 专用模拟器，进程内那一路 + 不使用 AI 模型档）：core 的 `askFollowup` 无条件调模型端口，
 * 而这一档给的是大声失败的占位端口 ⇒ 追问必然失败，横幅还把成因说成「配置面还没接上」。
 * 引擎那一路的 DEV 替身（`stragent_ask_followup`）是从**已经算出来的结果**里取材作答，无模型也能答；
 * 退役引擎之前必须把这一档补齐，否则默认配置（没配模型）的追问功能就随引擎一起没了。
 *
 * 三条纪律：① 只写账本里现读得到的数，不推断、不美化；② **算过与没算过分开说**——账本里没有那一格
 * 就明说这一轮没算，不许拿别的数顶（引擎替身那句「算过的不说没算，没算过的如实说没算」同一口径）；
 * ③ 出处写在答案里，读者不用去设置页反推「这一问到底走没走模型」。
 *
 * 纯 Kotlin、零 Android 依赖 ⇒ JVM 单测直接喂账本。数字格式与 [DeterministicNarration] 同源
 * （聚合值原样交出、占比按 `share * 100` 取整），这样追问与报告摆的是同一套数。
 */
object FactFollowup {
    private const val MAX_ITEMS = 6

    /** 一句答复的取材口：交不出条目时返回空表，由调用方换成 [Topic.none] 那句实话。 */
    private class Topic(val match: Regex, val title: String, val none: String, val render: (FactLedger) -> List<String>)

    /**
     * 占比按**一位小数**交出，与上游 brief 的 `toFixed1` 同口径（那个函数是 upstream internal，
     * 这里照它的算法写：BigDecimal HALF_UP 一位小数）。口径必须同源：brief 里是「64.7%」而这里写
     * 「65%」时，`verifyReport` 会把 65 记成 brief 之外的数 ⇒ 门禁假红，而数字其实没错。
     */
    private fun pct1(v: Double): String =
        java.math.BigDecimal(v * 100).setScale(1, java.math.RoundingMode.HALF_UP).toPlainString()

    private fun shareText(share: Double): String =
        if (share.isFinite()) "占 ${pct1(share)}%" else "占比这一轮没算出来（合计不为正或含负值）"

    private fun aggregateLines(items: List<AggregateItem>): List<String> =
        items.take(MAX_ITEMS).map { "- ${it.label} = ${it.value}（${it.count} 行，${shareText(it.share)}）" }

    private fun findingLines(ledger: FactLedger): List<String> =
        ledger.anomalies.findings.filter { it.severity != AnomalySeverity.LOW }.take(MAX_ITEMS)
            .map { "- ${it.severity}/${it.kind} ${it.metric}：${it.detail}" }

    private const val noAggregates = "这一轮没有可给的聚合结果（数据为空或列角色没认出），不编数。"

    private val topics: List<Topic> = listOf(
        Topic(
            Regex("最大|最高|最好|最多|第一|排名|排行|领先|top", RegexOption.IGNORE_CASE),
            "排名（从大到小）",
            noAggregates,
        ) { ledger -> aggregateLines(ledger.aggregates.sortedByDescending { it.value }) },
        Topic(
            Regex("最小|最低|最差|最少|垫底|最后"),
            "排名（从小到大）",
            noAggregates,
        ) { ledger -> aggregateLines(ledger.aggregates.sortedBy { it.value }) },
        Topic(
            Regex("占比|份额|结构|分布|构成|比重"),
            "结构分布",
            noAggregates,
        ) { ledger -> aggregateLines(ledger.aggregates) },
        Topic(
            Regex("趋势|走势|变化|最近|下滑|增长|走弱|波动"),
            "分组趋势",
            "这一轮没有算出分组趋势（缺日期列或分组维度不足），所以不写趋势结论。",
        ) { ledger ->
            val trend = ledger.trend ?: return@Topic emptyList()
            trend.points.take(MAX_ITEMS).map { p ->
                val last = if (p.lastMonth != null && p.lastValue != null) "最近一期 ${p.lastMonth} = ${p.lastValue}" else "最近一期取不到"
                val dev = p.deviation?.let { "，偏离基线 ${pct1(it)}%" } ?: ""
                val run = p.run?.let { "，${it.start}→${it.end} 连续 ${it.months} 期${it.direction}" } ?: ""
                "- ${p.label}：$last$dev$run"
            }
        },
        Topic(
            Regex("异常|风险|问题|突增|突降|毛病"),
            "异常提示",
            "这一轮没有异常扫描结果可给。",
        ) { ledger ->
            val found = findingLines(ledger)
            if (found.isNotEmpty()) return@Topic found
            val cov = ledger.anomalies.coverage
            listOf(
                "- 这套扫描没有扫出条目（月度序列${if (cov.monthly) "有" else "没有"}、共 ${cov.months} 个月份、" +
                    "稀疏列${if (cov.sparse) "有" else "没有"}）。没有发现不等于数据没问题，只等于这一轮没扫出可复述的条目。",
            )
        },
        Topic(
            Regex("缺失|空值|质量|干净|完整"),
            "缺失与完整性",
            "这一轮没有列画像可给（数据为空），所以说不清缺失。",
        ) { ledger -> ledger.columns.take(MAX_ITEMS).map { "- ${it.name}：缺失 ${it.missing} / ${it.count} 行" } },
        Topic(
            Regex("交叉|二维|组合|搭配"),
            "二维交叉",
            "这一轮没有算出二维交叉（缺第二维度列），所以不写交叉结论。",
        ) { ledger ->
            val cross = ledger.cross ?: return@Topic emptyList()
            val out = mutableListOf("- 交叉的是「${cross.aColumn}」×「${cross.bColumn}」，指标「${cross.metric}」，共 ${cross.rows} 行")
            cross.busiest?.let { out.add("- 量最大的一格：${it.a} / ${it.b} = ${it.value}（${it.count} 行）") }
            cross.bestYield?.let { out.add("- 单行产出最高的一格：${it.a} / ${it.b} = ${it.yield}") }
            out
        },
        Topic(
            Regex("平均|均值|中位|极值"),
            "列统计",
            "这一轮没有列画像可给（数据为空），所以说不清均值与极值。",
        ) { ledger ->
            ledger.columns.filter { it.mean != null }.take(MAX_ITEMS).map {
                "- ${it.name}：均值 ${it.mean}，中位 ${it.median ?: "没算"}，最小 ${it.min ?: "没算"}，最大 ${it.max ?: "没算"}"
            }
        },
        Topic(
            Regex("多少行|几行|规模|概览|几列|多少列|数据量"),
            "数据规模",
            "这份数据在账本里是空的（0 行），没有规模可说。",
        ) { ledger -> listOf("- 数据集「${ledger.datasetName}」共 ${ledger.rows} 行 × ${ledger.columns.size} 列") },
    )

    /** 没点名主题时的兜底：把账本算过的都摆出来（与引擎替身「没点名的部分也一并给」同一口径）。 */
    private fun everything(ledger: FactLedger): List<String> {
        val out = mutableListOf("- 数据集「${ledger.datasetName}」共 ${ledger.rows} 行 × ${ledger.columns.size} 列")
        out.addAll(aggregateLines(ledger.aggregates))
        out.addAll(findingLines(ledger))
        if (ledger.trend == null) out.add("- 这一轮没有算出分组趋势（缺日期列或分组维度不足）。")
        return out
    }

    /**
     * 交出一份中文答复。`agentName` 只用于抬头（与引擎替身同形），不参与取材。
     *
     * 账本为空（0 行）时**照样答**，但答的是「没算出什么」，不是编一句「整体平稳」。
     */
    fun answer(ledger: FactLedger, question: String, agentName: String): String {
        val q = question.trim()
        val topic = topics.firstOrNull { it.match.containsMatchIn(q) }
        val lines = mutableListOf(
            "【$agentName · 追问】",
            "",
            "问题：${q.ifEmpty { "（未填问题）" }}",
            /* 归因那一行**排在取材之前**：答复正文按 `PreviewPieces = 20` 段折叠，出处写在最后就等于
             * 交给「展开全文」那一步——用户没点、界面走查也读不到（2026-11-13 设备读数 D-160 抓到的正是这一形，
             * 与"结论里指认供给侧那半必须由观测算出来"同一条纪律，**C-045**）。 */
            "（答案取自本仓事实账本的确定性统计，与那份报告同一套算法；这一问没有调用模型，也没有额外调用能力。）",
        )
        if (topic == null) {
            lines.add("- 下面是这一轮事实账本算出的全部内容（问题里没点名的部分也一并给出来）：")
            lines.addAll(everything(ledger))
        } else {
            val rendered = topic.render(ledger)
            lines.add("这一问要看${topic.title}：")
            if (rendered.isEmpty()) lines.add(topic.none) else lines.addAll(rendered)
        }
        return lines.joinToString("\n")
    }
}
