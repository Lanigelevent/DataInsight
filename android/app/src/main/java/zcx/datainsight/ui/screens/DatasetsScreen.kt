package zcx.datainsight.ui.screens

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import zcx.datainsight.cap.device.CameraCaptureActivity
import zcx.datainsight.cap.device.StandardChannel
import zcx.datainsight.platform.DeviceCap
import zcx.datainsight.platform.DeviceCapWording
import zcx.datainsight.platform.HtmlTable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.SmartToy
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.ui.CardAction
import zcx.datainsight.ui.CardActionsMenu
import zcx.datainsight.ui.EmptyState
import zcx.datainsight.ui.ErrorBanner
import zcx.datainsight.ui.FormatPickerDialog
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.SearchField
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.TintedCard
import zcx.datainsight.ui.SectionTone
import zcx.datainsight.ui.AppTheme
import zcx.datainsight.ui.Tone

@Composable
fun DatasetsScreen(
    state: AppUiState,
    actions: DatasetsActions,
    openChat: PendingChatOpen? = null,
    onConsumeOpenChat: () -> Unit = {},
) {
    val ui = rememberDsUi(state, actions, LocalContext.current, openChat, onConsumeOpenChat)
    val compactHeight = LocalConfiguration.current.screenHeightDp < 480
    val listState = ui.listState

    if (DsChildPages(state, actions, ui)) return

    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(if (compactHeight) 8.dp else 16.dp),
        verticalArrangement = Arrangement.spacedBy(if (compactHeight) 6.dp else 10.dp),
    ) {
        dsHead1(state = state, actions = actions, ui = ui, compactHeight = compactHeight)
        dsHead2(state = state, actions = actions, ui = ui)
        item {
            DsImportBlock(state = state, ui = ui, compactHeight = compactHeight)
        }
        if (state.datasets.isNotEmpty()) {
            if (!compactHeight) {
                item { DsDataOverview(state) }
                item { DsContentFilter(ui.contentFilterState.value) { ui.contentFilterState.value = it } }
            }
            dsList1(state = state, compactHeight = compactHeight)
            dsList2(state = state)
            dsList3(state = state, actions = actions)
            dsList4(state = state, actions = actions, ui = ui)
        }
        dsTail(state = state, actions = actions, ui = ui)
        /* 样例「导入并分析」没走完：留在数据集页把原因说清楚（不跳页），
         * 给一次原样重试 + 一条"先忽略"的退路。
         * 文案不写「导入失败」——协调器也可能是在交接这一步拒绝的（编号缺失 / 没有能报告的档案），
         * 那时候导入其实成功了，说"导入失败"就是把事实讲反（EX-03 第 5 步：错误要可见且属实）。 */
        dsBottom(state = state, actions = actions, compactHeight = compactHeight)
    }

    DsEntryDialogs(actions = actions, ui = ui)

    DsDialogs(state = state, actions = actions, ui = ui)
}

/** 一份数据集（批 U2 行式会话条目）：图标 + 标题 + 编号 + 一行元信息 + ⋯ 菜单，主路径按钮另起一行。
 *  整卡可点进聊天；「交给智能体分析」保留为卡内按钮（设备判据按它的文案与卡归属定位）。
 *  参考会话列表谱系：行本身是入口，不再每卡一颗全宽大按钮——现在这颗是次级 tonal。 */
@Composable
internal fun DatasetCard(
    dataset: DatasetSummary,
    exporting: Boolean,
    onHandToAgent: () -> Unit,
    onExport: () -> Unit,
    onDelete: () -> Unit,
    onReimport: (Boolean) -> Unit = {},
    reportCount: Int = 0,
    onViewReports: () -> Unit = {},
    onOpenTextRecord: () -> Unit = {},
    /* P6.9：批量选择态（勾选时点卡=切换选中，不再进聊天）。 */
    selecting: Boolean = false,
    selected: Boolean = false,
    onToggleSelected: () -> Unit = {},
) {
    var reimportAsProse by remember { mutableStateOf<Boolean?>(null) }
    /* 字数只从记录本身取：再传一个同名参数就多一处"两份真源"的入口。 */
    val proseChars = dataset.proseChars
    TintedCard(
        tone = SectionTone.DATA,
        modifier = Modifier.fillMaxWidth().clickable(onClick = { if (selecting) onToggleSelected() else onHandToAgent() }),
        elevation = 1.dp,
    ) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (selecting) {
                    Checkbox(checked = selected, onCheckedChange = { onToggleSelected() })
                }
                Box(
                    Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MaterialTheme.colorScheme.primaryContainer),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        Icons.Filled.List,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(20.dp),
                    )
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        dataset.name.ifBlank { "（未命名数据）" },
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    /* 编号是夹具归属判据的锚（selectFixtureCard 按整串相等匹配），保留独立节点。 */
                    MonoText(
                        text = dataset.datasetId,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        when {
                            /* T3-b：混合记录两种内容各说各的数——不把表行数藏进"正文"后面。 */
                            proseChars > 0 && dataset.rows > 0 ->
                                "${dataset.rows} 行 × ${dataset.columns} 列 · 正文 $proseChars 字 · 混合"
                            proseChars > 0 -> "$proseChars 字 · 正文"
                            else -> "${dataset.rows} 行 × ${dataset.columns} 列"
                        } +
                            (if (dataset.format.isNotBlank()) " · ${dataset.format.uppercase()}" else "") +
                            " · ${relativeTime(dataset.importedAt)}",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                /* 低频 / 危险动作收进 ⋯：收的是版面，不是通路（D5-T-082）。 */
                CardActionsMenu(
                    label = "${dataset.name.ifBlank { dataset.datasetId }}的更多动作",
                    actions = listOfNotNull(
                        CardAction(
                            text = if (exporting) "导出中…" else "导出",
                            icon = Icons.Filled.Download,
                            onClick = onExport,
                            enabled = !exporting,
                        ),
                        CardAction(
                            text = "按表格重导",
                            icon = Icons.Filled.Refresh,
                            onClick = { reimportAsProse = false },
                        ),
                        CardAction(
                            text = "按正文重导",
                            icon = Icons.Filled.Refresh,
                            onClick = { reimportAsProse = true },
                        ),
                        if (dataset.proseChars > 0) CardAction(
                            text = "阅读原文",
                            icon = Icons.Filled.MenuBook,
                            onClick = onOpenTextRecord,
                        ) else null,
                        CardAction(
                            text = "删除",
                            icon = Icons.Filled.Delete,
                            onClick = onDelete,
                            danger = true,
                        ),
                    ),
                )
            }
            /* 主路径按钮从行尾挪到卡内第二行整宽：原来它和 ⋯ 并排占掉右侧 ~108dp，
             * 标题与元信息只剩 ~125dp 可用，「样例 · 门店月度销售」在真机上被截成
             * 「样例 · 门店月度…」、元信息被截成「12 行 × 5 列 · CSV · 1 天…」。
             * 整宽之后两者都拿回整行；同时降成 tonal——同一屏已经有「导入文件」这颗主按钮，
             * 两颗同色主 CTA 会让"下一步该点哪"没有答案。 */
            TextButton(
                onClick = onHandToAgent,
                modifier = Modifier.fillMaxWidth().padding(top = 2.dp).height(48.dp),
                shape = MaterialTheme.shapes.small,
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 0.dp),
            ) {
                Text("交给智能体分析", style = MaterialTheme.typography.labelLarge)
            }
            if (reportCount > 0) {
                TextButton(onClick = onViewReports, modifier = Modifier.fillMaxWidth()) {
                    Text("查看历史报告（$reportCount 份）", style = MaterialTheme.typography.labelSmall)
                }
            }
        }
        /* T1c：显式覆盖形状。重导用的是记录旁保留的原件字节（不是已存文本）；编号不变。 */
        reimportAsProse?.let { asProse ->
            AlertDialog(
                onDismissRequest = { reimportAsProse = null },
                title = { Text(if (asProse) "按正文重导" else "按表格重导") },
                text = {
                    Text(
                        "将用这份记录保留的原件字节重新按${if (asProse) "正文" else "表格"}解析，" +
                            "并替换这条记录的内容（编号不变，报告历史保留）。" +
                            "没有保留原件的旧记录会被拒绝并说明原因。",
                    )
                },
                confirmButton = {
                    TextButton(onClick = {
                        reimportAsProse = null
                        onReimport(asProse)
                    }) { Text("重导") }
                },
                dismissButton = {
                    TextButton(onClick = { reimportAsProse = null }) { Text("取消") }
                },
            )
        }
    }
}

/** 批 U2：相对时间优先（"3 天前"），超过 30 天退回绝对时间；完整时间戳不再占一枚 chip。 */
private fun relativeTime(at: Long): String {
    val d = System.currentTimeMillis() - at
    val day = 86_400_000L
    return when {
        d < 60_000L -> "刚刚"
        d < 3_600_000L -> "${d / 60_000L} 分钟前"
        d < day -> "${d / 3_600_000L} 小时前"
        d < 30 * day -> "${d / day} 天前"
        else -> formatTime(at)
    }
}

/** 统一粘贴导入：表格、正文与混合文本都走自动材料判定。 */
@Composable
internal fun ImportDialog(
    onDismiss: () -> Unit,
    onImport: (String, String) -> Unit,
    onClipboard: (() -> Unit)? = null,
    onCamera: (() -> Unit)? = null,
) {
    var name by remember { mutableStateOf("") }
    var csv by remember { mutableStateOf("") }
    /* 预览按输入缓存解析：大段 HTML 不在每次重组时重算；规则与导入动线同一份（HtmlTable.parse）。 */
    val htmlAttempt = csv.trimStart().startsWith("<")
    val htmlTable = remember(csv) { if (htmlAttempt) HtmlTable.parse(csv) else null }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("粘贴数据或文字") },
        text = {
            Column(
                Modifier.heightIn(max = 420.dp).imePadding().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (onClipboard != null || onCamera != null) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (onClipboard != null) {
                            OutlinedButton(onClick = { onDismiss(); onClipboard() }, modifier = Modifier.weight(1f)) {
                                Text(DeviceCapWording.Clipboard.ENTRY, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                        if (onCamera != null) {
                            OutlinedButton(onClick = { onDismiss(); onCamera() }, modifier = Modifier.weight(1f)) {
                                Text(DeviceCapWording.Camera.ENTRY, style = MaterialTheme.typography.labelSmall)
                            }
                        }
                    }
                }
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("名称（可留空，默认「未命名数据」）") },
                    singleLine = true,
                    shape = MaterialTheme.shapes.medium,
                )
                Row(
                    Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.End,
                ) {
                    TextButton(onClick = onDismiss) { Text("取消") }
                    TextButton(
                        onClick = { onImport(name.trim(), csv) },
                        enabled = csv.isNotBlank(),
                    ) { Text("导入") }
                }
                OutlinedTextField(
                    value = csv,
                    onValueChange = { csv = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("数据或文字（表格第一行为表头；正文可空行分段）") },
                    placeholder = { Text("门店,销售额\n东店,1200\n\n或粘贴一段完整文字材料……", style = MaterialTheme.typography.bodySmall) },
                    minLines = 5,
                    shape = MaterialTheme.shapes.medium,
                    textStyle = MaterialTheme.typography.bodySmall,
                )
                if (htmlAttempt) {
                    /* 5.4-B 预览说明：导入前告诉用户"这段 HTML 会被读成什么表、嵌套表怎么处理"，
                     * 不在导入后才由回执解释（预览与回执同源：识别口径都是 HtmlTable.parse）。 */
                    if (htmlTable != null) {
                        Text(
                            "识别为网页表格：${htmlTable.columns.size} 列 × ${htmlTable.rows.size} 行数据（首行为表头）。${HtmlTable.IMPORT_NOTE}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    } else {
                        Text(
                            "这段 HTML 里没有可导入的顶层表格：将按数据或文字自动判定，解析不出会如实拒收，不产出空材料。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }
                Text(
                    "同一份内容重复导入会回到同一个数据集编号（幂等），不会产生重复。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    "导入后按内容自动判定为表格、正文或混合材料，并统一进入报告生成；" +
                        "确定性读数与抽取式要点仍可在报告生成前核对。",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {},
    )
}

/* S2 横屏格：两个入口组各收成一件，竖屏与横屏只是**摆放不同**、文案与动作同一份。 */
@Composable
internal fun HistoryEntryButtons(
    reportCount: Int,
    sessionCount: Int,
    onOpen: (reports: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    height: Dp = 40.dp,
) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (reportCount > 0) {
            OutlinedButton(
                onClick = { onOpen(true) },
                modifier = Modifier.weight(1f).height(height),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text("报告历史（${reportCount} 份）", style = MaterialTheme.typography.labelSmall, maxLines = 1)
            }
        }
        if (sessionCount > 0) {
            OutlinedButton(
                onClick = { onOpen(false) },
                modifier = Modifier.weight(1f).height(height),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
            ) {
                Text("会话历史（${sessionCount} 条）", style = MaterialTheme.typography.labelSmall, maxLines = 1)
            }
        }
    }
}

@Composable
internal fun ImportTableButton(
    importing: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Button(
        onClick = onClick,
        enabled = !importing,
        modifier = modifier,
        shape = MaterialTheme.shapes.medium,
    ) {
        Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.padding(end = 6.dp))
        Text(if (importing) "正在导入文件…" else "导入文件", style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
internal fun PasteEntryButton(onClick: () -> Unit, modifier: Modifier = Modifier) {
    TextButton(onClick = onClick, contentPadding = PaddingValues(0.dp), modifier = modifier) {
        Text("粘贴数据或文字")
    }
}

