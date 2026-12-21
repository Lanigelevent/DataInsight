package zcx.datainsight.platform

/** 可画的图形：分类比较用条形，时间走势用折线。 */
enum class ChartKind { Bar, Line }

/** 一个点：标签 + 数值（画长度用）+ 原样显示文本 + 可选占比。 */
data class ChartPoint(
    val label: String,
    val value: Double,
    val display: String,
    val share: Double? = null,
)

/**
 * 从一张结果表里认出来的图。
 *
 * 生成规则是**形状驱动**的，不为任何一条能力写专用图：表里有「一列标签 + 一列数值」
 * 就画。这样引擎加一条返回 `items:[{label,value}]` 的能力，界面自动有图（一切皆插件的
 * 第四层落法）；认不出就返回 null，退回纯表格，不编数据、不猜语义。
 *
 * 为什么把判据放在 platform 层：JVM 单测可以直接钉（[ChartShapes] 不碰 Android 类），
 * 界面只照这份模型画。
 */
data class ChartSeries(
    val kind: ChartKind,
    val labelColumn: String,
    val valueColumn: String,
    val points: List<ChartPoint>,
    /** 表里有多少行**没画进图**：不是业务标签 / 数值读不出 / 为负 / 超出前 [MaxPoints] 个。
     * 屏上图下那句说明按这一项列出全部理由（EX-11 第 8 步：少画要如实说，缺标签也是少画）。 */
    val skipped: Int = 0,
    /** 数值列的显示单位（百分数列为 "%"）。 */
    val unit: String = "",
) {
    /**
     * 单位后缀：有单位才带括号，没单位不摆空括号。
     *
     * `unit` 过去生产出来没人读（挂账批 B 第二条）：一张占比图画在屏上、复制成 Markdown 之后，
     * "40" 到底是 40% 还是 40 个单位，用户只能猜。这里把写法收在一处，界面与导出共用。
     */
    val unitSuffix: String
        get() = if (unit.isBlank()) "" else "（$unit）"

    /** 图名那一行：数值列 +（有的话）单位。标题与读屏等价物共用，不各拼一次。 */
    val valueTitle: String
        get() = valueColumn + unitSuffix

    /** 少画了点的简短说法（Markdown 用；图下那句列全理由的完整说明住在界面层，两处都跟着 [skipped]）。 */
    val skippedSuffix: String
        get() = if (skipped <= 0) "" else "（另有 $skipped 个点没画进图）"
}

object ChartShapes {
    /** 一屏能读的点数上限；超出只画前 N 条并在 note 里说明。 */
    const val MaxPoints = 12

    /**
     * 不是业务标签的字面量（D12 EX-11 第 8 步）。
     *
     * 这些都是**空值被转成字符串**之后的样子：JS 的 `String(undefined)` 得到 "undefined"、
     * Kotlin 的 `"$x"` 在 x 为 null 时得到 "null"、数字解析失败留下的 "NaN"，
     * 以及本项目自己的缺值记号「—」/「-」。
     * 它们说的是"这里没有名字"，不是一个组的名字——照画就成了"undefined 店占比 40%"那种谎。
     * 名单只在这里有一份：形状层与报告解析层共用，两边不各写一套。
     *
     * 反过来说，用户数据里真有的名字一律放过：分组聚合把空维度值明写成「（空）」（那是一个真实
     * 存在的组），带空格/连字符/季度的名字也不许误杀——判据只看整串等值，不做模糊匹配。
     */
    private val PlaceholderLabels = setOf("", "undefined", "null", "nan", "n/a", "na", "—", "-", "–")

    /** 这个标签能不能当业务标签画进图：空串、纯空白、以及空值转成的字面量都不行。 */
    fun isRealLabel(text: String): Boolean = text.trim().lowercase() !in PlaceholderLabels

    /** 时间标签的样子：2024-01 / 2024/1/2 / 2024年1月 / 1月 / 2024Q1 / Q1 / 2024。 */
    private val TimeLabel = Regex("""^(\d{4}([-/年]\d{1,2}([-/月]\d{1,2})?)|(\d{1,2}月)|(\d{4}Q[1-4])|(Q[1-4])|(\d{4}))$""")

    /** 占比列的名字（只用于把占比挂到点上，不参与选值列）。 */
    private val ShareHeader = Regex("""(?i)(share|占比|比例|rate)""")

    /**
     * 从结果表认图；认不出返回 null。
     *
     * 约束（宁可不出图，也不画一张误导的图）：
     * - 至少 2 行、2 列；
     * - 标签列必须整列都能当标签（没有一列满足就不画，不拿数值列当标签）；
     * - 数值列至少 2 个可解析的值，且**全部非负**（负值在条形图里方向语义会变，退回表格）；
     * - 时间标签占比够高时才画折线，否则一律条形（顺序不重排，不改数据）。
     */
    fun fromTable(table: ResultShape.Table): ChartSeries? {
        if (table.rows.size < 2 || table.columns.size < 2) return null
        val labelIndex = labelColumn(table) ?: return null
        val valueIndex = valueColumn(table, labelIndex) ?: return null
        return fromColumns(table, labelIndex, valueIndex)
    }

    /** 用户指定维度/指标列时的同一套形状规则（概念绑定走这里，不另写一份取点/计数口径）。 */
    fun fromColumns(table: ResultShape.Table, labelIndex: Int, valueIndex: Int): ChartSeries? {
        if (table.rows.size < 2 || table.columns.size < 2) return null
        if (labelIndex == valueIndex || labelIndex !in table.columns.indices || valueIndex !in table.columns.indices) return null
        val cells = cellsOf(table, labelIndex, valueIndex, shareColumn(table, labelIndex, valueIndex))
        if (cells.points.size < 2) return null
        return ChartSeries(
            kind = kindOf(cells.points),
            labelColumn = table.columns[labelIndex].name,
            valueColumn = table.columns[valueIndex].name,
            points = cells.points.take(MaxPoints),
            skipped = cells.skipped + (cells.points.size - MaxPoints).coerceAtLeast(0),
            unit = if (valueIndexIsPercent(table, valueIndex)) "%" else "",
        )
    }

    /** 逐行取点：不是业务标签、数值读不出、或为负的行都不画，一律计入 skipped（这不是"图里少一条"，图下要说明）。 */
    private fun cellsOf(
        table: ResultShape.Table,
        labelIndex: Int,
        valueIndex: Int,
        shareIndex: Int?,
    ): Cells {
        val points = ArrayList<ChartPoint>()
        var skipped = 0
        for (row in table.rows) {
            val label = row.getOrNull(labelIndex)?.trim().orEmpty()
            val cell = row.getOrNull(valueIndex)?.trim().orEmpty()
            val number = parseNumber(cell)
            if (!isRealLabel(label) || number == null || number < 0) {
                // 原来这里是 `if (label.isNotEmpty()) skipped += 1`：空标签的行既不进图、
                // 也不进"少画了几条"的计数——图上比表里少一根而一句也不说（第 8 步的行为红）。
                skipped += 1
                continue
            }
            val share = shareIndex?.let { parseNumber(row.getOrNull(it)?.trim().orEmpty()) }
            points.add(
                ChartPoint(
                    label = label,
                    value = number,
                    display = cell,
                    share = share?.let { if (it > 1.0) it / 100.0 else it },
                ),
            )
        }
        return Cells(points, skipped)
    }

    /** 时间标签占绝大多数就画折线，其余一律条形（顺序不重排）。 */
    private fun kindOf(points: List<ChartPoint>): ChartKind {
        val timeLike = points.count { TimeLabel.matches(it.label) } >= maxOf(2, points.size - 1)
        return if (timeLike) ChartKind.Line else ChartKind.Bar
    }

    // -------------------------------------------------------------- 选列

    /** 第一列「整列都不是数字」的列当标签；没有就返回 null（不拿数值列硬充标签）。 */
    private fun labelColumn(table: ResultShape.Table): Int? =
        table.columns.indices.firstOrNull { index ->
            table.rows.all { row -> row.getOrNull(index)?.let { parseNumber(it.trim()) } == null }
        }

    /** 第一列「整列都是数字」的列当值；声明成 number 的优先。 */
    private fun valueColumn(table: ResultShape.Table, labelIndex: Int): Int? {
        val numeric = table.columns.indices.filter { index ->
            index != labelIndex && table.rows.all { row ->
                row.getOrNull(index)?.let { parseNumber(it.trim()) } != null
            }
        }
        if (numeric.isEmpty()) return null
        return numeric.sortedBy { index -> if (table.columns[index].type == "number") 0 else 1 }.first()
    }

    /** 占比列：名字命中且有半数以上能解析。 */
    private fun shareColumn(table: ResultShape.Table, labelIndex: Int, valueIndex: Int): Int? =
        table.columns.indices.firstOrNull { index ->
            index != labelIndex && index != valueIndex &&
                ShareHeader.containsMatchIn(table.columns[index].name) &&
                table.rows.count { parseNumber(it.getOrNull(index)?.trim().orEmpty()) != null } >= table.rows.size / 2
        }

    private fun valueIndexIsPercent(table: ResultShape.Table, valueIndex: Int): Boolean =
        table.rows.any { it.getOrNull(valueIndex)?.trim()?.endsWith("%") == true }

    // -------------------------------------------------------------- 数值

    /** 单元格 → 数值：认千分位、货币前缀、百分号；带「万」等单位的**不认**（不换算、不猜）。 */
    internal fun parseNumber(raw: String): Double? {
        var text = raw.trim().replace(",", "").replace("，", "").replace(" ", "")
        if (text.isEmpty()) return null
        var percent = false
        if (text.endsWith("%")) {
            percent = true
            text = text.dropLast(1)
        }
        if (text.startsWith("¥") || text.startsWith("￥") || text.startsWith("$")) text = text.drop(1)
        if (text.startsWith("+")) text = text.drop(1)
        val value = text.toDoubleOrNull() ?: return null
        if (!value.isFinite()) return null
        return if (percent) value / 100.0 else value
    }

    /** 一次逐行取点的结果：画得出来的点 + 读不出数值的行数。 */
    private data class Cells(val points: List<ChartPoint>, val skipped: Int)
}
