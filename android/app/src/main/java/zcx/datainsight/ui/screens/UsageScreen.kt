package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import zcx.datainsight.ui.AppIcons
import zcx.datainsight.presentation.usage.UsageUiState
import zcx.datainsight.platform.agent.UsageModelSummary
import zcx.datainsight.platform.formatCompactTokens
import zcx.datainsight.ui.KeyValueList
import zcx.datainsight.ui.SectionCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.SectionUi

/** 模型用量页：只读本机台账的 7/30 天统计；未报 token 的次数单独说明，不按 0 伪装。 */
@Composable
fun UsageScreen(
    usage: UsageUiState,
    onSelectPeriod: (Int) -> Unit,
    onRetry: () -> Unit,
) {
    val summary = usage.summary
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (days in listOf(7, 30)) {
                    FilterChip(
                        selected = usage.periodDays == days,
                        onClick = { onSelectPeriod(days) },
                        label = { Text(if (days == 7) "近 7 天" else "近 30 天") },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
        if (usage.loading && summary == null) {
            item { Text("正在读取本机用量台账…", style = MaterialTheme.typography.bodyMedium) }
        }
        usage.error?.let { error ->
            item {
                SectionCard(
                    SectionUi(
                        title = "暂时读不到用量",
                        tone = SectionTone.NEUTRAL,
                        subtitle = "读不出不等于零：台账目录存在但这次没读出来",
                    ),
                ) {
                    Text(error, style = MaterialTheme.typography.bodyMedium)
                    Button(onClick = onRetry, modifier = Modifier.padding(top = 8.dp)) { Text("重试") }
                }
            }
        }
        if (summary != null) {
            item {
                SectionCard(
                    SectionUi(
                        title = "概览",
                        tone = SectionTone.MODEL,
                        icon = AppIcons.Insights,
                        subtitle = "统计窗口 ${summary.fromDay} 至 ${summary.toDay}（${summary.periodDays} 天）",
                    ),
                ) {
                    val totals = summary.totals
                    val avgMs = if (totals.calls > 0) "${totals.totalMs / totals.calls} ms" else "—"
                    val avgTtft = if (totals.ttftReported > 0) "${totals.totalTtftMs / totals.ttftReported} ms" else "未上报"
                    KeyValueList(
                        listOf(
                            "调用次数" to totals.calls.toString(),
                            "成功 / 失败" to "${totals.ok} / ${totals.failed}",
                            "Token 合计" to buildString {
                                append(formatCompactTokens(totals.tokens))
                                if (totals.tokensUnreported > 0) append("（另有 ${totals.tokensUnreported} 次未报 token）")
                            },
                            "平均耗时" to avgMs,
                            "平均首字" to avgTtft,
                        ),
                    )
                    if (totals.calls == 0) {
                        Text(
                            "还没有模型调用记录：用模型跑一次分析后，这里会显示次数、耗时与 token。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(top = 8.dp),
                        )
                    }
                }
            }
            item {
                SectionCard(
                    SectionUi(title = "按模型", tone = SectionTone.MODEL, icon = AppIcons.QueryStats, subtitle = "按调用次数排序；同一模型的不同通道分开列"),
                ) {
                    if (summary.models.isEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            zcx.datainsight.ui.DoodleIllustration(
                                doodle = zcx.datainsight.ui.AppDoodle.Coffee,
                                modifier = Modifier.fillMaxWidth().height(120.dp),
                            )
                            Text("窗口内没有模型调用记录", style = MaterialTheme.typography.bodyMedium)
                        }
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            for (row in summary.models) ModelUsageLine(row)
                        }
                    }
                }
            }
            item {
                SectionCard(
                    SectionUi(title = "按天", tone = SectionTone.DATA, icon = AppIcons.ShowChart, subtitle = "只列窗口内有调用的日期"),
                ) {
                    val activeDays = summary.days.filter { it.calls > 0 }.reversed()
                    if (activeDays.isEmpty()) {
                        Text("窗口内没有模型调用记录", style = MaterialTheme.typography.bodyMedium)
                    } else {
                        KeyValueList(
                            activeDays.map { day ->
                                day.day to "${day.calls} 次 · ${formatCompactTokens(day.tokens.toLong())} token"
                            },
                        )
                    }
                }
            }
            item {
                Text(
                    "数据来源：本机 files/usage 台账；只含调用元数据，不含提示词、回答或凭据。引擎台账只保留最近 14 天，30 天视图只汇总本机现存的台账文件。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun ModelUsageLine(row: UsageModelSummary) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            buildString {
                append(row.model)
                if (row.channel.isNotBlank()) append(" · ${row.channel}")
            },
            style = MaterialTheme.typography.bodyMedium,
        )
        Text(
            buildString {
                append("${row.calls} 次 · 成功 ${row.ok} / 失败 ${row.failed} · ${formatCompactTokens(row.tokens.toLong())} token")
                if (row.tokensUnreported > 0) append("（${row.tokensUnreported} 次未报）")
                if (row.calls > 0) append(" · 平均 ${row.totalMs / row.calls} ms")
            },
            style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
