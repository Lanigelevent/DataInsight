package zcx.datainsight.ui.screens

import android.net.Uri
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.AgentReport

/**
 * 数据集页：本机导入的表格。
 *
 * 卡面上只留一条主路径——**交给智能体分析**（批 UI-CHAT-1 起就地打开这条记录的聊天窗口）；
 * **导出**（还原成表格文本）与 **删除** 两项收进卡右上角的「更多动作」菜单，一屏能多看两份数据。
 *
 * 批 CL 回正：原文写「导出 / 用单条能力 / 删除」三项、并说主路径「跳到能力页」、还有一段讲
 * 「用单条能力」从能力目录筛 datasetId 参数。能力目录与能力详情页已随批 BP 第二、三刀整块下架，
 * 那一项与它的筛选逻辑一并消失——现读下方 CardActionsMenu 只有两项（设备侧 D-048 同批回正）。
 */
/** 数据集页的动作面（S5-23 收成一件；体内引用改走 `actions.onX`，接线字面未改）。 */
data class DatasetsActions(
    val onSearch: (String) -> Unit,
    val onImport: (String, String) -> Unit,
    val onImportFile: (Uri, Boolean) -> Unit,
    val onSampleAnalyze: () -> Unit,
    val onSampleImported: () -> Boolean,
    val onDismissSampleImportError: () -> Unit,
    val onDismissFileImportNotice: () -> Unit,
    val onDismissRunError: () -> Unit = {},
    val onDelete: (String) -> Unit,
    /** T1c：按原件字节重导——(datasetId, 是否按正文)。 */
    val onReimport: (String, Boolean) -> Unit = { _, _ -> },
    val onDeleteProblem: (String) -> Unit = {},
    val onHandToAgent: (String) -> Unit,
    val onExport: (String, ExportFormat) -> Unit,
    val ocr: OcrActions,
    val onSelectDataset: (String) -> Unit = {},
    val onSelectAnalysisOption: (String, String) -> Unit = { _, _ -> },
    val onSelectReportEngine: (String) -> Unit = {},
    val onGoalChange: (String) -> Unit = {},
    val onRunAgent: () -> Unit = {},
    val onAskFollowup: (String) -> Unit = {},
    val onStopAgent: () -> Unit = {},
    val onSelectModel: (String) -> Unit = {},
    val onOpenSettings: () -> Unit = {},
    val onRefreshModels: () -> Unit = {},
    val onExportReport: (AgentReport, ExportFormat) -> Unit = { _, _ -> },
    val onShareText: (String, String) -> Unit = { _, _ -> },
    val sanitizeOutgoing: suspend (String, String, zcx.datainsight.platform.export.SanitizedSource) ->
    zcx.datainsight.platform.export.SanitizedReportDocument = { title, markdown, source ->
        zcx.datainsight.platform.export.ReportSanitizer.sanitize(title, markdown, source = source)
    },
    /** P6.4：历史改独立页面——这里只导航，列表与动作在 reports / sessions 路由里装配。 */
    val onOpenReports: () -> Unit = {},
    val onOpenSessions: () -> Unit = {},
    val onDeleteHistory: (String) -> Unit = {},
    val onClearHistory: () -> Unit = {},
    val onExportArchive: (zcx.datainsight.platform.ArchivedReport, ExportFormat) -> Unit = { _, _ -> },
    val onDeleteSession: (String) -> Unit = {},
    val onRenameSession: (String, String) -> Unit = { _, _ -> },
    val onArchiveSession: (String, Boolean) -> Unit = { _, _ -> },
    val onRefreshSessions: () -> Unit = {},
    val onOpenSession: (String) -> Unit = {},
    val onOpenTextRecord: (String) -> Unit = {},
    val onCloseTextRecord: () -> Unit = {},
    val onImportProse: (String, String) -> Unit = { _, _ -> },
    val onRecordPageChange: (Boolean) -> Unit = {},
    val onExportTextRecord: (zcx.datainsight.platform.text.TextRecordView, ExportFormat) -> Unit = { _, _ -> },
    /** T2：模型总结——选档位 / 运行 / 停止（停一条不掐主分析那条）。 */
    val onSetTextSummaryKind: (String) -> Unit = {},
    val onRunTextSummary: (String) -> Unit = {},
    val onStopTextSummary: () -> Unit = {},
    /** T3-a：文本追问——(datasetId, question) / 停止。 */
    val onRunTextFollowup: (String, String) -> Unit = { _, _ -> },
    val onStopTextFollowup: () -> Unit = {},
)
