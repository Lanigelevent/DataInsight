package zcx.datainsight.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zcx.datainsight.platform.ChartKind
import zcx.datainsight.platform.ChartPoint
import zcx.datainsight.platform.ChartSeries
import zcx.datainsight.platform.ChartShapes
import kotlin.math.roundToInt

/**
 * 结果图：分类比较画条形，时间走势画折线（判据在 platform 层的 [zcx.datainsight.platform.ChartShapes]）。
 *
 * 图的每一个数字都来自结果表本身，客户端不排序、不合并、不换算；读不出的行不画，
 * 但在图下如实说明有几行没进图——图不能比表更"干净"。
 */
@Composable
fun ChartView(series: ChartSeries, modifier: Modifier = Modifier) {
    /* 读屏等价物（P2-5）：图是画出来的，TalkBack 读不出一根条有多长；这里把**这一轮的原值**
     * 串成一句读出来——不给图加"看起来大概"的形容，也不重算百分比（share 是引擎给的）。 */
    val kindLabel = if (series.kind == ChartKind.Line) "走势" else "结构对比"
    val summary = "图表：$kindLabel · ${series.valueTitle}；共 ${series.points.size} 项——" +
        series.points.joinToString("，") { point ->
            val share = point.share?.let { "（占 ${(it * 100).roundToInt()}%）" } ?: ""
            "${point.label} ${point.display}$share"
        }
    Column(
        modifier.fillMaxWidth().semantics { contentDescription = summary },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            "$kindLabel · ${series.valueTitle}",
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        when (series.kind) {
            ChartKind.Bar -> BarChart(series.points)
            ChartKind.Line -> LineChart(series.points)
        }
        if (series.skipped > 0) {
            Text(
                "有 ${series.skipped} 个点没画进图（没有可用的标签、数值读不出、为负或超出前 ${ChartShapes.MaxPoints} 个）；表里仍能看到原始行。",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** 水平条形：标签 + 轨道 + 原样数值；长度按本图最大值归一（同一张表内可比）。 */
@Composable
private fun BarChart(points: List<ChartPoint>) {
    val max = points.maxOf { it.value }
    if (max <= 0.0) return
    val hues = AppTheme.chart.hues
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        for ((index, point) in points.withIndex()) {
            val hue = hues[index % hues.size]
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                /* 标签前是同色标记：形状按序号轮换（圆/方/菱形/三角），与颜色一起编码类别；
                 * 色弱、黑白打印与低饱和屏幕上仍能靠形状+直接标签认出行。 */
                Canvas(Modifier.size(12.dp)) {
                    drawCategoryMarker(center, 4.5.dp.toPx(), index, hue)
                }
                Text(
                    point.label,
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.width(76.dp),
                )
                Box(
                    Modifier
                        .weight(1f)
                        .height(12.dp)
                        .background(
                            MaterialTheme.colorScheme.surfaceVariant,
                            RoundedCornerShape(999.dp),
                        ),
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth((point.value / max).toFloat().coerceIn(0.02f, 1f))
                            .fillMaxHeight()
                            .background(hue, RoundedCornerShape(999.dp)),
                    )
                }
                Text(
                    point.display + (point.share?.let { " · ${(it * 100).roundToInt()}%" } ?: ""),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurface,
                    textAlign = TextAlign.End,
                    maxLines = 1,
                    modifier = Modifier.width(96.dp),
                )
            }
        }
    }
}


/** 分类冗余编码：同一色板最多 8 类，形状按 4 种循环，确保类别不只依赖颜色。 */
private fun DrawScope.drawCategoryMarker(center: Offset, radius: Float, index: Int, color: androidx.compose.ui.graphics.Color) {
    when (index % 4) {
        0 -> drawCircle(color = color, radius = radius, center = center)
        1 -> drawRect(
            color = color,
            topLeft = Offset(center.x - radius, center.y - radius),
            size = Size(radius * 2f, radius * 2f),
        )
        2 -> rotate(45f, pivot = center) {
            drawRect(
                color = color,
                topLeft = Offset(center.x - radius, center.y - radius),
                size = Size(radius * 2f, radius * 2f),
            )
        }
        else -> {
            val path = Path().apply {
                moveTo(center.x, center.y - radius)
                lineTo(center.x + radius, center.y + radius)
                lineTo(center.x - radius, center.y + radius)
                close()
            }
            drawPath(path, color = color)
        }
    }
}

/** 折线：纵轴按本图最小/最大值拉伸；首尾标签与数值写在图下，图本身不做刻度（小屏不做假精度）。 */
@Composable
private fun LineChart(points: List<ChartPoint>) {
    val min = points.minOf { it.value }
    val max = points.maxOf { it.value }
    val range = (max - min).takeIf { it > 0.0 } ?: 1.0
    val lineColor = MaterialTheme.colorScheme.primary
    val gridColor = MaterialTheme.colorScheme.surfaceVariant
    val surface = MaterialTheme.colorScheme.surface
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Canvas(Modifier.fillMaxWidth().height(120.dp).padding(vertical = 6.dp)) {
            val pad = 6.dp.toPx()
            val usable = (size.height - pad * 2).coerceAtLeast(1f)
            val stepX = if (points.size > 1) size.width / (points.size - 1) else 0f
            fun y(value: Double): Float = pad + (1.0 - ((value - min) / range)).toFloat() * usable
            val gridStroke = Stroke(
                width = 1.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 6f)),
            )
            drawLine(
                color = gridColor,
                start = Offset(0f, y(max)),
                end = Offset(size.width, y(max)),
                strokeWidth = gridStroke.width,
                pathEffect = gridStroke.pathEffect,
            )
            drawLine(
                color = gridColor,
                start = Offset(0f, y(min)),
                end = Offset(size.width, y(min)),
                strokeWidth = gridStroke.width,
                pathEffect = gridStroke.pathEffect,
            )
            val path = Path()
            points.forEachIndexed { index, point ->
                val x = stepX * index
                val py = y(point.value)
                if (index == 0) path.moveTo(x, py) else path.lineTo(x, py)
            }
            drawPath(
                path,
                color = lineColor,
                style = Stroke(width = 2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round),
            )
            points.forEachIndexed { index, point ->
                val center = Offset(stepX * index, y(point.value))
                val endpoint = index == 0 || index == points.lastIndex
                drawCircle(surface, radius = if (endpoint) 5.5.dp.toPx() else 4.5.dp.toPx(), center = center)
                drawCircle(lineColor, radius = if (endpoint) 3.5.dp.toPx() else 2.5.dp.toPx(), center = center)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(
                "${points.first().label} · ${points.first().display}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "${points.last().label} · ${points.last().display}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
