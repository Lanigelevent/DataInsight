package zcx.datainsight.ui.screens

import android.content.Context
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.DatasetContentKind
import zcx.datainsight.platform.DatasetSummary

/**
 * 数据集页的界面状态与副作用（S5-28 第一批搬出；屏幕里保留同名别名，UI 代码未动）。
 * 真源仍是 rememberSaveable 的几格：进程重建后聊天/正文页与历史弹窗都还能回来。
 */
internal class DsUi {
    lateinit var queryState: MutableState<String>
    lateinit var contentFilterState: MutableState<DatasetContentKind?>
    lateinit var chatTargetState: MutableState<String?>
    lateinit var chatSessionIdState: MutableState<String?>
    lateinit var sessionNoticeState: MutableState<String>
    lateinit var context: Context
    lateinit var listState: LazyListState
    lateinit var importOpenState: MutableState<Boolean>
    lateinit var textTargetState: MutableState<String?>
    lateinit var deleteTargetState: MutableState<DatasetSummary?>
    lateinit var clearTargetState: MutableState<String?>
    lateinit var exportTargetState: MutableState<DatasetSummary?>
    lateinit var filePicker: ActivityResultLauncher<Array<String>>
    lateinit var pickAnyFile: () -> Unit
    lateinit var ocrChineseState: MutableState<Boolean>
    lateinit var imagePicker: ActivityResultLauncher<Array<String>>
    lateinit var cameraPicker: ActivityResultLauncher<Intent>
    lateinit var clipboardNoticeState: MutableState<String>
    /* P6.9：数据集批量选择（勾选后一次删；确认句点名份数）。 */
    lateinit var batchSelectState: MutableState<Boolean>
    lateinit var selectedDatasetIds: MutableState<Set<String>>
    lateinit var batchDeleteConfirmState: MutableState<Boolean>

}

/** P6.4：历史页回到数据集页时的一次性交接（直接进这条聊天）。 */
data class PendingChatOpen(val datasetId: String, val sessionId: String?)

@Composable
internal fun rememberDsUi(
    state: AppUiState,
    actions: DatasetsActions,
    context: Context,
    openChat: PendingChatOpen? = null,
    onConsumeOpenChat: () -> Unit = {},
): DsUi {
    val queryState = remember { mutableStateOf(state.datasetQuery) }
    val contentFilterState = rememberSaveable { mutableStateOf<DatasetContentKind?>(null) }
    LaunchedEffect(state.datasetQuery) {
        if (queryState.value != state.datasetQuery) queryState.value = state.datasetQuery
    }
    /* 列表 ↔ 聊天：点一条记录就进它的聊天窗口（同路由内部切页，不动导航）。 */
    val chatTargetState = rememberSaveable { mutableStateOf<String?>(null) }
    /* 批次C：从会话历史进来时带会话号；从记录卡进来为 null。 */
    val chatSessionIdState = rememberSaveable { mutableStateOf<String?>(null) }
    /* 批次C：会话指向的数据已不在本机时，说清楚而不是点了没反应。 */
    val sessionNoticeState = remember { mutableStateOf("") }
    /* P6.4：从「会话历史」页点「打开」回到本页：有效则直接进这条聊天，失效则明说数据已不在本机。 */
    LaunchedEffect(openChat) {
        val request = openChat ?: return@LaunchedEffect
        if (state.datasets.none { it.datasetId == request.datasetId }) {
            sessionNoticeState.value =
                "这段会话的数据已不在本机（${request.datasetId}）：记录与报告还在归档里，但不能在这条聊天里继续。"
        } else {
            sessionNoticeState.value = ""
            chatTargetState.value = request.datasetId
            chatSessionIdState.value = request.sessionId
        }
        onConsumeOpenChat()
    }
    // 列表位置必须住在聊天分支之外：聊天提前 return 会卸载 LazyColumn，
    // 状态若留在列表里，返回时滚动归零（真机 R1 两次复现）。
    val listState = rememberLazyListState()
    // 输入防抖（D3-D-050）：逐字敲不逐次打引擎，停顿 300ms 才发一次；
    // 每一次真实输入最终都会发出去（LaunchedEffect 取消的是上一次的等待，不是这次的查询）。
    LaunchedEffect(queryState.value) {
        if (queryState.value == state.datasetQuery) return@LaunchedEffect
        delay(300)
        actions.onSearch(queryState.value)
    }
    /* P1-3：样例「导入并分析」成功后由 ViewModel 置位，这里只负责**跳一次页**。
     * 完成事件绝不再指向 actions.onSampleAnalyze——那是"用户开始导入"的回调，接回来就会
     * 二次导入、二次开跑（EX-03 / D11 F03）。能不能跳、跳几次由 ViewModel 里的
     * SampleFlowCoordinator 判：一轮交接只给一次，返回本页不重发。 */
    LaunchedEffect(state.sampleImportSucceeded) {
        if (!state.sampleImportSucceeded) return@LaunchedEffect
        /* 批 UI-CHAT-1：样例一键的产物（报告）落在本页的聊天窗口里。
         * 原来这里跳概览——而概览现在是只读仪表盘，跳过去等于把刚出的报告藏起来。 */
        if (actions.onSampleImported()) chatTargetState.value = state.selectedDatasetId
    }
    val importOpenState = remember { mutableStateOf(false) }
    /* T1b：正文记录可从阅读页进入统一聊天分析；两条入口消费同一份材料。 */
    val textTargetState = rememberSaveable { mutableStateOf<String?>(null) }
    /* S2/R6：记录页（聊天 / 正文）占全屏时让外层顶栏让位。真源仍是下面那两个 rememberSaveable
     * （进程重建能回来）；这里只是每次重组把"占不占屏"重新对齐到外层，离场时收回。 */
    LaunchedEffect(chatTargetState.value, textTargetState.value) {
        actions.onRecordPageChange(chatTargetState.value != null || textTargetState.value != null)
    }
    DisposableEffect(Unit) { onDispose { actions.onRecordPageChange(false) } }
    val deleteTargetState = remember { mutableStateOf<DatasetSummary?>(null) }
    /** 待清掉的那件**读不出**的记录（只有编号，没有可读内容 ⇒ 确认句里不能说"这份表有多少行"）。 */
    val clearTargetState = remember { mutableStateOf<String?>(null) }
    val exportTargetState = remember { mutableStateOf<DatasetSummary?>(null) }
    val ocrChineseState = remember { mutableStateOf(true) }
    /* 系统文件选择器（批 F）：拿到的 content:// 由 ViewModel 复制进应用收件箱再交给引擎，
     * 界面不读文件、不碰路径。MIME 用全通配是刻意的——能不能解析由引擎按真实格式判，
     * 选择器里再筛一遍反而会把 .md / .tsv 这类注册不一致的文件挡在门外。 */
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.onImportFile(uri, ocrChineseState.value)
    }
    /* S2 横屏格：两种摆放（竖屏纵排 / 横屏并排）共用同一个选择器动作——字面量只留这一处，
     * 判据/变异数的就是"选择器开的是不是全通配"这一件事。 */
    val pickAnyFile: () -> Unit = { filePicker.launch(arrayOf("*/*")) }
    /* 图片 OCR（批 N）：走同一个 OpenDocument，只是把 MIME 收窄成图片一类——**不加任何新权限**
     * （D3-D-056 第 3 条：不申请 READ_MEDIA_IMAGES，也不做相机直拍）。
     * 语言这一格是**用户选的**：两份捆绑模型对同一张图的覆盖不同，我们替他猜就是猜错一次
     * 掉一批字；默认给中文（我们的表多数是中文），但界面上明写这是选择而不是自动判定。
     * （这里原先写的是 MIME 通配那串字面量，被 Kotlin 的**嵌套块注释**当成注释里又开了一层注释，
     * 整段代码被吞进注释、报错报在三百行外——注释里不要出现那对开注释符。） */
    val imagePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) actions.ocr.recognize(uri, ocrChineseState.value)
    }
    /* 批 CJ（D-061 DC-1）：CameraX 直拍供给——回 Uri 喂同一套 OCR 预览确认链，不另建导入路径。 */
    val cameraPicker = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == android.app.Activity.RESULT_OK) {
            result.data?.data?.let { actions.ocr.recognize(it, ocrChineseState.value) }
        }
    }
    val clipboardNoticeState = remember { mutableStateOf("") }
    val batchSelectState = remember { mutableStateOf(false) }
    val selectedDatasetIds = remember { mutableStateOf(setOf<String>()) }
    val batchDeleteConfirmState = remember { mutableStateOf(false) }

    val ui = remember { DsUi() }
    ui.queryState = queryState
    ui.contentFilterState = contentFilterState
    ui.chatTargetState = chatTargetState
    ui.chatSessionIdState = chatSessionIdState
    ui.sessionNoticeState = sessionNoticeState
    ui.context = context
    ui.listState = listState
    ui.importOpenState = importOpenState
    ui.textTargetState = textTargetState
    ui.deleteTargetState = deleteTargetState
    ui.clearTargetState = clearTargetState
    ui.exportTargetState = exportTargetState
    ui.filePicker = filePicker
    ui.pickAnyFile = pickAnyFile
    ui.ocrChineseState = ocrChineseState
    ui.imagePicker = imagePicker
    ui.cameraPicker = cameraPicker
    ui.clipboardNoticeState = clipboardNoticeState
    ui.batchSelectState = batchSelectState
    ui.selectedDatasetIds = selectedDatasetIds
    ui.batchDeleteConfirmState = batchDeleteConfirmState
    return ui
}
