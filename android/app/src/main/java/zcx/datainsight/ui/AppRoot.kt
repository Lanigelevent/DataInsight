package zcx.datainsight.ui

import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.NavigationRailItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role

import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import zcx.datainsight.AppUiState
import zcx.datainsight.AppViewModel
import zcx.datainsight.askFollowup
import zcx.datainsight.sanitizeOutgoing
import zcx.datainsight.platform.ExportShare
import zcx.datainsight.platform.ShareCrypto
import zcx.datainsight.platform.ShareLinkData
import zcx.datainsight.platform.WorkflowErrors
import zcx.datainsight.ui.screens.DatasetsActions
import zcx.datainsight.ui.screens.DatasetsScreen
import zcx.datainsight.ui.screens.OverviewScreen
import zcx.datainsight.ui.screens.OcrActions
import zcx.datainsight.ui.screens.OnboardingScreen
import zcx.datainsight.ui.screens.ReportsScreen
import zcx.datainsight.ui.screens.ReportHistoryActions
import zcx.datainsight.ui.screens.SessionsScreen
import zcx.datainsight.ui.screens.SessionHistoryActions
import zcx.datainsight.ui.screens.SettingsScreen
import zcx.datainsight.ui.screens.UsageScreen
import zcx.datainsight.ui.screens.SettingsActions
import zcx.datainsight.ui.screens.ModelsScreen
import zcx.datainsight.ui.screens.PendingChatOpen
import zcx.datainsight.ui.screens.StudioScreen
import zcx.datainsight.ui.screens.StudioActions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.addOcrRow
import zcx.datainsight.archiveSession
import zcx.datainsight.cancelOcr
import zcx.datainsight.clearModelKey
import zcx.datainsight.clearOcrImages
import zcx.datainsight.clearReportHistory
import zcx.datainsight.closeTextRecord
import zcx.datainsight.completeOnboarding
import zcx.datainsight.confirmOcrImport
import zcx.datainsight.confirmOcrProseImport
import zcx.datainsight.confirmOcrMixedImport
import zcx.datainsight.confirmSharePreview
import zcx.datainsight.consumeSampleImport
import zcx.datainsight.deleteArchivedReport
import zcx.datainsight.deleteDataset
import zcx.datainsight.deleteKeyProfile
import zcx.datainsight.deleteProblemRecord
import zcx.datainsight.deleteSession
import zcx.datainsight.dismissDiagnostics
import zcx.datainsight.dismissExportFile
import zcx.datainsight.dismissFileImportNotice
import zcx.datainsight.dismissRunError
import zcx.datainsight.dismissSampleImportError
import zcx.datainsight.dismissSharePreview
import zcx.datainsight.downloadLocalModel
import zcx.datainsight.editKeyProfile
import zcx.datainsight.editOcrCell
import zcx.datainsight.editOcrHeader
import zcx.datainsight.editOcrRawText
import zcx.datainsight.exportArchivedFile
import zcx.datainsight.exportDatasetFile
import zcx.datainsight.exportDiagnostics
import zcx.datainsight.exportReportFile
import zcx.datainsight.handleShare
import zcx.datainsight.importFile
import zcx.datainsight.importSampleAndAnalyze
import zcx.datainsight.loadStudioModels
import zcx.datainsight.loadStudioStatus
import zcx.datainsight.loginStudio
import zcx.datainsight.logoutStudio
import zcx.datainsight.openSession
import zcx.datainsight.openTextRecord
import zcx.datainsight.pasteStudioSession
import zcx.datainsight.refreshAccessForm
import zcx.datainsight.refreshLocalModel
import zcx.datainsight.refreshSessionList
import zcx.datainsight.releaseLocalModel
import zcx.datainsight.removeOcrRow
import zcx.datainsight.renameSession
import zcx.datainsight.runTextFollowup
import zcx.datainsight.runTextSummary
import zcx.datainsight.saveExportTo
import zcx.datainsight.saveModelKey
import zcx.datainsight.selectAnalysisOption
import zcx.datainsight.selectReportEngine
import zcx.datainsight.selectModel
import zcx.datainsight.selectLocalModel
import zcx.datainsight.selectStudioModel
import zcx.datainsight.sendStudioCode
import zcx.datainsight.setAgentGoal
import zcx.datainsight.setAmooEnabled
import zcx.datainsight.setRecordPageOpen
import zcx.datainsight.setStudioEnabled
import zcx.datainsight.setTextSummaryKind
import zcx.datainsight.shareExportFile
import zcx.datainsight.shareText
import zcx.datainsight.stopAgentRun
import zcx.datainsight.stopTextFollowup
import zcx.datainsight.stopTextSummary
import zcx.datainsight.fetchModelList
import zcx.datainsight.fetchOfficialModels
import zcx.datainsight.testModelConnection

/** 底部三个目的地（批 BP 第一刀起一级导航收成三个；studio 是二级路由，不在 TABS 里）。 */
private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val TABS = listOf(
    Tab("home", "概览", AppIcons.Home),
    Tab("datasets", "分析", AppIcons.ViewList),
    Tab("settings", "设置", AppIcons.Settings),
)

/** 每个目的地的标题与一句话说明。 */
private data class PageMeta(val title: String, val subtitle: String)

private val PAGES = mapOf(
    "home" to PageMeta("概览", "本机材料、可用模型、分析产出与运行诊断"),
    "datasets" to PageMeta("分析", "导入数据或文字，点一条记录进入分析、报告与追问"),
    "settings" to PageMeta("设置", "本机材料、模型接入、运行日志与诊断"),
    "models" to PageMeta("模型与接入", "服务商 API、Step Studio、AMOO 与本机模型"),
    "studio" to PageMeta("模型与接入", "Step Studio 登录、开关与模型"),
    "reports" to PageMeta("报告历史", "本机归档的报告：预览、复制、分享、删除"),
    "sessions" to PageMeta("会话历史", "本机会话：打开、重命名、归档、删除"),
    "usage" to PageMeta("模型用量", "只读本机台账：近 7 / 30 天调用、Token 与耗时"),
)

@Composable
private fun pageAccentFor(route: String): Color {
    val scheme = MaterialTheme.colorScheme
    return when (route) {
        "datasets", "settings" -> scheme.secondary
        "reports", "sessions", "onboarding" -> scheme.tertiary
        else -> scheme.primary
    }
}

/**
 * 应用骨架：顶栏 + 底部导航 + 导航图。
 *
 * 页面清单是**界面结构**（概览 / 分析 / 设置）——批 BP 第一刀起一级导航收成三个，
 * 能力目录与能力详情页已整块下架（D3-D-059 决策 1：工作台先搬进概览，批 UI-CHAT-1 再搬进「分析」的聊天窗口）。
 * `PAGES` 里另有 studio 一项，那是从设置页进去的二级路由，不是底部目的地。
 */
@Composable
fun AppRoot(
    viewModel: AppViewModel = viewModel(),
    incomingShareLink: ShareLinkData? = null,
    incomingShareLinkVersion: Int = 0,
    incomingShareUri: android.net.Uri? = null,
    incomingShareText: String? = null,
) {
    val state by viewModel.state.collectAsState()
    val egressPrompt by viewModel.egressPrompt.collectAsState()
    val nav = rememberNavController()

    val backStack by nav.currentBackStackEntryAsState()
    val route = backStack?.destination?.route?.substringBefore("?") ?: "home"
    /* 批 CJ（D-061 DC-1）：分享接收供给——按 MIME/扩展名路由喂现有导入/OCR 链，只消费一次。 */
    androidx.compose.runtime.LaunchedEffect(incomingShareUri, incomingShareText, incomingShareLinkVersion) {
        if (incomingShareUri != null || incomingShareText != null) {
            viewModel.handleShare(incomingShareUri, incomingShareText)
        }
    }
    /* 二级页面（只剩模型后端）：保留返回箭头、收掉底部导航——
     * 底部导航代表"三个一级目的地"，二级页挂着它会让"当前在哪个 tab"说不清。 */
    val isSecondary = route == "studio" || route == "models" || route == "reports" || route == "sessions" || route == "usage"
    /* 引导页：全屏体验，不显示顶栏和底部导航。 */
    val isOnboarding = route == "onboarding"
    val meta = PAGES.getOrDefault(route, PAGES.getValue("home"))
    val motion = AppTheme.motion
    val windowSize = LocalAppWindowSize.current
    val showPrimaryNav = showPrimaryNavigation(isSecondary, isOnboarding)
    val showRail = showPrimaryNav && windowSize.useNavigationRail
    val showBottomNav = showPrimaryNav && !windowSize.useNavigationRail

    /* E2E 加密分享（D5-T-201）：收到深链时弹出解密对话框；关闭后在本轮组合内消费掉。 */
    ShareLinkDialogHost(incomingShareLink, incomingShareLinkVersion)
    zcx.datainsight.ui.screens.EgressConsentDialog(egressPrompt) { viewModel.resolveEgressConsent(it) }

    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            AppTopBar(meta, isSecondary, isOnboarding, route == "datasets" && state.recordPageOpen, onBack = { nav.popBackStack() })
        },
        bottomBar = {
            if (showBottomNav) {
                BottomNav(route) { tabRoute ->
                    navigateToTab(nav, tabRoute)
                }
            }
        },
    ) { padding ->
        val scheme = MaterialTheme.colorScheme
        val pageAccent = pageAccentFor(route)
        Row(Modifier.fillMaxSize().padding(padding)) {
            if (showRail) {
                AppNavigationRail(
                    route = route,
                    expanded = windowSize.isExpandedWidth,
                ) { tabRoute ->
                    navigateToTab(nav, tabRoute)
                }
                VerticalDivider(color = scheme.outlineVariant)
            }
            Box(Modifier.weight(1f).fillMaxSize().background(scheme.background)) {
            Box(
                Modifier
                    .fillMaxSize()
                    .drawWithCache {
                        val glow = Brush.radialGradient(
                            colors = listOf(pageAccent.copy(alpha = 0.16f), Color.Transparent),
                            center = Offset(size.width * 0.92f, 0f),
                            radius = size.width * 0.95f,
                        )
                        val veil = Brush.verticalGradient(
                            colors = listOf(pageAccent.copy(alpha = 0.07f), Color.Transparent),
                            startY = 0f,
                            endY = size.height * 0.48f,
                        )
                        onDrawBehind {
                            drawRect(glow)
                            drawRect(veil)
                        }
                    },
            ) {
                /* 起始目的地只在进入页面时定一次：运行中随 onboardingCompleted 切换会让
                 * NavHost 重建图并把引导完成后刚导航到的目标页重置回首页（2026-12-29 首启回归复现）。 */
                val startDestination = remember { if (state.onboardingCompleted) "home" else "onboarding" }
                NavHost(
                    navController = nav,
                    startDestination = startDestination,
                    modifier = Modifier.fillMaxSize(),
                    /* 页面切换动效：轻淡入 + 轻微上浮，避免整页硬切；时长统一取 AppTheme.motion。 */
                    enterTransition = {
                        fadeIn(tween(motion.mediumMs, easing = ExpressiveEasing)) +
                            slideInVertically(tween(motion.mediumMs, easing = ExpressiveEasing)) { it / 28 }
                    },
                    exitTransition = { fadeOut(tween(motion.fastMs, easing = ExpressiveEasing)) },
                    popEnterTransition = {
                        fadeIn(tween(motion.mediumMs, easing = ExpressiveEasing)) +
                            slideInVertically(tween(motion.mediumMs, easing = ExpressiveEasing)) { -it / 28 }
                    },
                    popExitTransition = { fadeOut(tween(motion.fastMs, easing = ExpressiveEasing)) },
                ) {
            composable("onboarding") { OnboardingRoute(viewModel, state, nav) }
            /* 概览＝工作台（**D3-D-059 决策 1**）：一条动线把「选数据 → 选要求 → 跑 → 看报告 → 追问」
             * 与两个历史入口放在同一页。原来的启动卡 / 引擎实况 / 三张统计卡整块让位给这里——
             * 它们与设置页、报告卡是同一件事的两处说法（T-SCOPE-1 的砍除清单里本来就写着它们）。
             * 能力目录暂时还留在这页下方（下一刀整页砍掉），所以 onOpen 仍接去详情页。 */
            /* 批 UI-CHAT-1（2026-11-16）：概览改成**只读仪表盘**——选数据/发起分析/报告/追问
             * 全部搬进「分析」页的聊天窗口。概览只回答"我这台机器现在有什么"。
             * 历史与产出的管理入口仍在分析页（报告历史 / 会话历史）。 */
            composable("home") {
                OverviewScreen(
                    state = state,
                    onOpenAnalyze = { navigateToTab(nav, "datasets") },
                    onOpenModels = { nav.navigate("models") },
                    onOpenReports = { nav.navigate("reports") },
                    onOpenSessions = { nav.navigate("sessions") },
                    onOpenSettings = { navigateToTab(nav, "settings") },
                )
            }
            composable("datasets") { DatasetsRoute(viewModel, state, nav) }
            composable("settings") {
                SettingsRoute(viewModel, state, nav)
            }
            composable("models") {
                ModelsRoute(viewModel, state, initialTab = 0)
            }
            /* P6.3：旧 Studio 路由重定向到统一的「模型与接入」页（Step Studio 签页）。 */
            composable("studio") {
                ModelsRoute(viewModel, state, initialTab = 1)
            }
            /* P6.4：历史改独立页面（不再用 AlertDialog 包清单）。 */
            composable("reports") {
                ReportsRoute(viewModel, state, nav)
            }
            composable("sessions") {
                SessionsRoute(viewModel, state, nav)
            }
            composable("usage") {
                val usage by viewModel.usage.collectAsState()
                androidx.compose.runtime.LaunchedEffect(Unit) { viewModel.loadUsage(usage.periodDays) }
                UsageScreen(
                    usage = usage,
                    onSelectPeriod = { viewModel.loadUsage(it) },
                    onRetry = { viewModel.loadUsage(usage.periodDays) },
                )
            }
                }
            }
            }
        }
    }

    ExportHost(state, viewModel)
    SharePreviewHost(state, viewModel)
}


/** 分享前预览是全局一处（报告卡 / 报告历史 / 正文记录 / 加密链接共用同一个入口）。 */
@Composable
private fun SharePreviewHost(state: AppUiState, viewModel: AppViewModel) {
    val preview = state.sharePreview ?: return
    SharePreviewDialog(
        preview = preview,
        onConfirm = viewModel::confirmSharePreview,
        onDismiss = viewModel::dismissSharePreview,
    )
}


/** OnboardingRoute 路由：接线整块搬出 AppRoot（行为逐字未变；判据按文件取串，不受影响）。 */
@Composable
private fun OnboardingRoute(viewModel: AppViewModel, state: AppUiState, nav: NavHostController) {
        /* 本机就绪的真读数：档案已合成（InProcessAgents 恒供一枚，读不到就是还没读完）。 */
        val localReady = state.agents.isNotEmpty()
        OnboardingScreen(
            localReady = localReady,
            onComplete = {
                viewModel.completeOnboarding()
                nav.navigate("home") {
                    popUpTo("onboarding") { inclusive = true }
                }
            },
            onImportSample = {
                viewModel.completeOnboarding()
                viewModel.importSampleAndAnalyze()
                nav.navigate("home") {
                    popUpTo("onboarding") { inclusive = true }
                }
                navigateToTab(nav, "datasets")
            },
        )
}

/** DatasetsRoute 路由：接线整块搬出 AppRoot（行为逐字未变；判据按文件取串，不受影响）。 */
@Composable
private fun DatasetsRoute(viewModel: AppViewModel, state: AppUiState, nav: NavHostController) {
        /* P6.4：会话历史页点「打开」时把 (数据, 会话) 写进本目的地的 savedStateHandle，
         * 这里读出来交给 DatasetsScreen 一次性消费（进聊天或明说数据已不在本机）。 */
        val entry = nav.currentBackStackEntry
        val openDataset = entry?.savedStateHandle?.get<String>(OpenChatDatasetKey)
        val openSession = entry?.savedStateHandle?.get<String>(OpenChatSessionKey)
        /* 动作包整块记忆化：状态更新频繁（流式 token / 进度条）时不再每次重组都重新分配数十个 lambda，
         * 也让 DatasetsScreen 拿到稳定的 actions 引用，减少无谓重组。 */
        val datasetActions = remember(viewModel, nav) {
            DatasetsActions(
                onSearch = viewModel::loadDatasets,
                onRecordPageChange = viewModel::setRecordPageOpen,
                onExportTextRecord = viewModel::exportTextRecordFile,
                onImport = viewModel::importDataset,
                onImportFile = viewModel::importFile,
                onDismissFileImportNotice = viewModel::dismissFileImportNotice,
                onDismissRunError = viewModel::dismissRunError,
                // 「用户开始导入分析」与「导入完成后导航」是两个回调：
                // 完成事件不再指回 importSampleAndAnalyze（那是二次导入的来源，D11 F03），
                // 只按 ViewModel 里协调器给的一次性交接跳一次页。
                onSampleAnalyze = viewModel::importSampleAndAnalyze,
                /* 消费这一次交接即可；"去哪"由分析页自己定（就地进这条记录的聊天）。 */
                onSampleImported = {
                    viewModel.consumeSampleImport()
                },
                onDismissSampleImportError = viewModel::dismissSampleImportError,
                onDelete = viewModel::deleteDataset,
                onReimport = { id, asProse ->
                    viewModel.reimportDataset(
                        id,
                        if (asProse) zcx.datainsight.platform.dataset.ReimportShape.PROSE
                        else zcx.datainsight.platform.dataset.ReimportShape.TABLE,
                    )
                },
                onDeleteProblem = viewModel::deleteProblemRecord,
                /* 批 UI-CHAT-1：点卡不再跳到概览，而是在本页进入这条记录的聊天窗口。 */
                onHandToAgent = { datasetId -> viewModel.selectDataset(datasetId) },
                onExport = viewModel::exportDatasetFile,
                // ---- 批 UI-CHAT-1：聊天窗口需要的分析回调（原住在概览路由）
                onSelectDataset = viewModel::selectDataset,
                onSelectAnalysisOption = viewModel::selectAnalysisOption,
                onSelectReportEngine = viewModel::selectReportEngine,
                onGoalChange = viewModel::setAgentGoal,
                onRunAgent = viewModel::runAgentAnalysis,
                onAskFollowup = viewModel::askFollowup,
                onStopAgent = viewModel::stopAgentRun,
                onSelectModel = viewModel::selectModel,
                onOpenSettings = { nav.navigate("models") },
                onRefreshModels = viewModel::refreshAccessForm,
                onExportReport = viewModel::exportReportFile,
                onShareText = viewModel::shareText,
                sanitizeOutgoing = { title, markdown, source ->
                    viewModel.sanitizeOutgoing(title, markdown, source)
                },
                // ---- 报告历史 / 会话历史（批 UI-CHAT-1：随工作台从概览搬来）
                onDeleteHistory = viewModel::deleteArchivedReport,
                onClearHistory = viewModel::clearReportHistory,
                onExportArchive = viewModel::exportArchivedFile,
                onDeleteSession = viewModel::deleteSession,
                onRenameSession = viewModel::renameSession,
                onArchiveSession = viewModel::archiveSession,
                onRefreshSessions = viewModel::refreshSessionList,
                onOpenSession = viewModel::openSession,
                onOpenReports = { nav.navigate("reports") },
                onOpenSessions = { nav.navigate("sessions") },
                onOpenTextRecord = viewModel::openTextRecord,
                onCloseTextRecord = viewModel::closeTextRecord,
                onImportProse = viewModel::importProseText,
                onSetTextSummaryKind = viewModel::setTextSummaryKind,
                onRunTextSummary = viewModel::runTextSummary,
                onStopTextSummary = viewModel::stopTextSummary,
                onRunTextFollowup = viewModel::runTextFollowup,
                onStopTextFollowup = viewModel::stopTextFollowup,
                // 图片 OCR（批 N）：七个动作同属"这一轮识别"，收成一个 OcrActions 传下去
                // （散成七个参数最容易接错一根——确认与放弃接反，界面上看不出来）。
                ocr = OcrActions(
                    recognize = viewModel::recognizeImage,
                    onCell = viewModel::editOcrCell,
                    onHeader = viewModel::editOcrHeader,
                    onRawText = viewModel::editOcrRawText,
                    onAddRow = viewModel::addOcrRow,
                    onRemoveRow = viewModel::removeOcrRow,
                    onConfirm = viewModel::confirmOcrImport,
                    onConfirmProse = viewModel::confirmOcrProseImport,
                    onConfirmMixed = viewModel::confirmOcrMixedImport,
                    onDismiss = viewModel::cancelOcr,
                ),
            ) }
        DatasetsScreen(
            state = state,
            actions = datasetActions,
            openChat = if (openDataset != null) PendingChatOpen(openDataset, openSession) else null,
            onConsumeOpenChat = {
                entry?.savedStateHandle?.remove<String>(OpenChatDatasetKey)
                entry?.savedStateHandle?.remove<String>(OpenChatSessionKey)
            },
        )
}

private const val OpenChatDatasetKey = "open_chat_dataset"
private const val OpenChatSessionKey = "open_chat_session"

/** P6.4：报告历史独立页（预览/复制/分享/删除/清空都在页内；导出选择器只叠一层）。 */
@Composable
private fun ReportsRoute(viewModel: AppViewModel, state: AppUiState, nav: NavHostController) {
    ReportsScreen(
        entries = state.reportHistory,
        loaded = state.reportHistoryLoaded,
        actions = ReportHistoryActions(
            onDelete = viewModel::deleteArchivedReport,
            onClear = viewModel::clearReportHistory,
            onExport = viewModel::exportArchivedFile,
            onShareText = viewModel::shareText,
            sanitizeReport = { title, markdown ->
                viewModel.sanitizeOutgoing(title, markdown, zcx.datainsight.platform.export.SanitizedSource.ARCHIVE)
            },
            onDismiss = { nav.popBackStack() },
        ),
    )
}

/** P6.4：会话历史独立页（打开/重命名/归档/删除/刷新；打开经 savedStateHandle 交回数据集页）。 */
@Composable
private fun SessionsRoute(viewModel: AppViewModel, state: AppUiState, nav: NavHostController) {
    LaunchedEffect(Unit) { viewModel.refreshSessionList() }
    SessionsScreen(
        sessions = state.sessionCache,
        loaded = state.sessionListLoaded,
        error = state.sessionListError,
        datasetNames = state.datasets.associate { it.datasetId to it.name },
        actions = SessionHistoryActions(
            onDelete = viewModel::deleteSession,
            onRename = viewModel::renameSession,
            onArchive = viewModel::archiveSession,
            onRefresh = viewModel::refreshSessionList,
            onOpen = { session ->
                if (state.datasets.any { it.datasetId == session.datasetId }) {
                    viewModel.selectDataset(session.datasetId)
                    viewModel.openSession(session.id)
                }
                runCatching { nav.getBackStackEntry("datasets") }
                    .getOrNull()
                    ?.savedStateHandle
                    ?.apply {
                        set(OpenChatDatasetKey, session.datasetId)
                        set(OpenChatSessionKey, session.id)
                    }
                nav.popBackStack()
            },
            onDismiss = { nav.popBackStack() },
        ),
    )
}

/** 设置动作的唯一构造点：设置页与「模型与接入」页原本各抄了一份 20+ 行接线，漏接一处就会出现两页行为漂移。 */
private fun buildSettingsActions(viewModel: AppViewModel, onOpenStudio: () -> Unit) = SettingsActions(
    onExportDiagnostics = viewModel::exportDiagnostics,
    onDismissDiagnostics = viewModel::dismissDiagnostics,
    onOpenStudio = onOpenStudio,
    onOpenModels = {},
    onClearOcrImages = viewModel::clearOcrImages,
    // 统一模型入口：三来源共存（API Key 多把 / Studio 登录 / AMOO 开关）。
    onSaveAccess = viewModel::saveAccess,
    onSaveModelKey = { id, key, done -> viewModel.saveModelKey(id, key, done) },
    onClearModelKey = viewModel::clearModelKey,
    onTestModelAccess = viewModel::testModelConnection,
    onFetchModelList = viewModel::fetchModelList,
    onFetchOfficialModels = viewModel::fetchOfficialModels,
    onDeleteKeyProfile = viewModel::deleteKeyProfile,
    onEditKeyProfile = viewModel::editKeyProfile,
    onSetAmooEnabled = viewModel::setAmooEnabled,
    onRefreshLocalModel = viewModel::refreshLocalModel,
    onDownloadLocalModel = viewModel::downloadLocalModel,
    onSelectLocalModel = viewModel::selectLocalModel,
    onReleaseLocalModel = viewModel::releaseLocalModel,
    onOpenAccess = viewModel::refreshAccessForm,
    onSetThemeMode = viewModel::setThemeMode,
    onBuildBackup = viewModel::buildBackup,
    onRestoreBackup = viewModel::restoreBackup,
    onSetTelemetryOptIn = viewModel::setTelemetryOptIn,
)

/** SettingsRoute 路由：接线整块搬出 AppRoot（行为逐字未变；判据按文件取串，不受影响）。 */
@Composable
private fun SettingsRoute(viewModel: AppViewModel, state: AppUiState, nav: NavHostController) {
        val actions = remember(viewModel, nav) {
            buildSettingsActions(viewModel) { nav.navigate("studio") }.copy(
                onOpenModels = { nav.navigate("models") },
                onOpenUsage = { nav.navigate("usage") },
            )
        }
        val themeMode by viewModel.themeMode.collectAsState()
        val telemetryOptIn by viewModel.telemetryOptIn.collectAsState()
        SettingsScreen(state = state, actions = actions, themeMode = themeMode, telemetryOptIn = telemetryOptIn)
}

/** P6.3：模型配置的唯一二级页（接入 / Step Studio 两个签页）；旧 studio 路由也落到这里。 */
@Composable
private fun ModelsRoute(viewModel: AppViewModel, state: AppUiState, initialTab: Int) {
        val actions = remember(viewModel) { buildSettingsActions(viewModel) {} }
        val studio = remember(viewModel) {
            StudioActions(
                onRefresh = viewModel::loadStudioStatus,
                onSendCode = viewModel::sendStudioCode,
                onLogin = viewModel::loginStudio,
                onPasteSession = viewModel::pasteStudioSession,
                onLogout = viewModel::logoutStudio,
                onToggle = viewModel::setStudioEnabled,
                onLoadModels = viewModel::loadStudioModels,
                onSelectModel = viewModel::selectStudioModel,
            )
        }
        ModelsScreen(state = state, settings = actions, studio = studio, initialTab = initialTab)
}

private fun showPrimaryNavigation(isSecondary: Boolean, isOnboarding: Boolean): Boolean =
    !isSecondary && !isOnboarding

private fun navigateToTab(nav: NavHostController, tabRoute: String) {
    nav.navigate(tabRoute) {
        popUpTo("home") { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

/** 中宽屏及以上的一级导航：M3 NavigationRail（Compact 仍走底部导航，同一组目的地与返回栈口径）。 */
@Composable
internal fun AppNavigationRail(route: String, expanded: Boolean, onSelect: (String) -> Unit) {
    val scheme = MaterialTheme.colorScheme
    val widths = Modifier.width(if (expanded) 96.dp else 84.dp)
    NavigationRail(
        modifier = widths,
        containerColor = scheme.surfaceContainerLow,
    ) {
        Spacer(Modifier.height(12.dp))
        for (tab in TABS) {
            NavigationRailItem(
                selected = route == tab.route,
                onClick = { onSelect(tab.route) },
                icon = { Icon(tab.icon, contentDescription = null, modifier = Modifier.size(24.dp)) },
                label = { Text(tab.label, style = MaterialTheme.typography.labelMedium, maxLines = 1) },
                alwaysShowLabel = true,
                colors = NavigationRailItemDefaults.colors(
                    selectedIconColor = scheme.primary,
                    selectedTextColor = scheme.primary,
                    indicatorColor = scheme.primaryContainer,
                    unselectedIconColor = scheme.onSurfaceVariant,
                    unselectedTextColor = scheme.onSurfaceVariant,
                ),
            )
        }
    }
}

/** 底部三个一级目的地：胶囊选中态 + 图标微缩放 + 按压回弹；选中的形/色动画都在 140–240ms 内收敛。 */
@Composable
private fun BottomNav(route: String, onSelect: (String) -> Unit) {
    val motion = AppTheme.motion
    val sp = AppTheme.spacing
    Column {
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(
            Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.97f))
                .navigationBarsPadding()
                .padding(horizontal = sp.sm, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(sp.sm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (tab in TABS) {
                val selected = route == tab.route
                val interaction = remember { MutableInteractionSource() }
                val tint by androidx.compose.animation.animateColorAsState(
                    targetValue = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                    animationSpec = tween(motion.fastMs, easing = ExpressiveEasing),
                    label = "tabTint",
                )
                val container by androidx.compose.animation.animateColorAsState(
                    targetValue = if (selected) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.85f) else Color.Transparent,
                    animationSpec = tween(motion.mediumMs, easing = ExpressiveEasing),
                    label = "tabContainer",
                )
                val iconScale by androidx.compose.animation.core.animateFloatAsState(
                    targetValue = if (selected) 1.08f else 1f,
                    animationSpec = motionSpringOrSnap(motion, dampingRatio = 0.55f, stiffness = 600f),
                    label = "tabIconScale",
                )
                Row(
                    Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(999.dp))
                        .background(container)
                        .selectable(
                            selected = selected,
                            onClick = { onSelect(tab.route) },
                            role = Role.Tab,
                            interactionSource = interaction,
                            indication = null,
                        )
                        .pressScale(interaction, pressedScale = 0.95f)
                        .androidHeightIn()
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center,
                ) {
                    Icon(
                        tab.icon,
                        contentDescription = tab.label,
                        tint = tint,
                        modifier = Modifier
                            .size(22.dp)
                            .graphicsLayer {
                                scaleX = iconScale
                                scaleY = iconScale
                            },
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(tab.label, style = MaterialTheme.typography.labelMedium, color = tint, maxLines = 1)
                }
            }
        }
    }
}

/** 触摸下限 48dp 的快捷修饰（保留 Material 无障碍口径，视觉高度由内边距控制）。 */
private fun Modifier.androidHeightIn(): Modifier = this.then(Modifier.height(56.dp))

/** 外层顶栏：S2/R6 记录页占屏时让位（回收 ≈62dp 给消息流）；引导页整块不摆。 */
@Composable
private fun AppTopBar(
    meta: PageMeta,
    isSecondary: Boolean,
    isOnboarding: Boolean,
    recordFocus: Boolean,
    onBack: () -> Unit,
) {
    if (isOnboarding || recordFocus) return
    /* 批 CT-1-f：引擎运行面退役后顶栏不再报"引擎就绪/异常"——那台进程已经不存在，
     * 继续挂那三档就是拿一个没有生产者的读数当实况。这里改成**运行方式标签**（不是健康读数）：
     * 分析在本进程内由 str-agent core 计算。"这一轮由谁写报告、缺哪一样"在分析页第 2 步逐枚写明。 */
    Column {
        AppChrome(
            title = meta.title,
            subtitle = meta.subtitle,
            statusText = "本机运行",
            statusTone = Tone.INFO,
            onBack = if (isSecondary) onBack else null,
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/** 导出回执是全局的一处（数据集页 / 报告卡 / 报告历史都往同一个 state 里交结果）。 */
@Composable
private fun ExportHost(state: AppUiState, viewModel: AppViewModel) {
    val export = state.exportFile ?: return
    ExportFileDialog(
        ui = ExportFileUi(export, state.exportSaving, state.exportSaved, state.exportFileError),
        actions = ExportFileActions(
            onSave = viewModel::saveExportTo,
            onShare = { viewModel.shareExportFile(export) },
            onDismiss = viewModel::dismissExportFile,
        ),
    )
}

/** 顶栏：品牌标 + 标题/说明 + 状态胶囊（详情页换成返回箭头）。 */
@Composable
private fun AppChrome(
    title: String,
    subtitle: String,
    statusText: String,
    statusTone: Tone,
    onBack: (() -> Unit)?,
) {
    val sp = AppTheme.spacing
    Row(
        Modifier
            .fillMaxWidth()
            .background(MaterialTheme.colorScheme.background.copy(alpha = 0.90f))
            .statusBarsPadding()
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            IconButton(onClick = onBack) {
                Icon(AppIcons.ArrowBack, contentDescription = "返回")
            }
        } else {
            BrandMark()
        }
        Column(
            Modifier
                .weight(1f)
                .padding(start = if (onBack == null) sp.md else sp.xs, end = sp.sm),
            verticalArrangement = Arrangement.spacedBy(1.dp),
        ) {
            Text(
                title,
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (subtitle.isNotEmpty()) {
                /* 副标题允许两行：状态胶囊占掉右侧一截后，一行的可用宽度只剩标题列的一半，
                 * 「分析」页那句说明在真机上被截成「…设置 → 分析 → 追问」的半句（文案是设备判据
                 * 锚点，不能靠改短解决）。两行只在这一页多占一行，其余页仍是一行。 */
                Text(
                    subtitle,
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        StatusPill(text = statusText, tone = statusTone)
    }
}

/** 品牌标：主色到辅色的渐变方块 + 缩写（原注释写的就是渐变，实现此前是纯色，这次补齐）。 */
@Composable
private fun BrandMark() {
    val scheme = MaterialTheme.colorScheme
    val brush = Brush.linearGradient(listOf(scheme.primary, scheme.secondary))
    Box(
        Modifier
            .size(34.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(brush),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            "DI",
            style = MaterialTheme.typography.labelLarge,
            color = scheme.onPrimary,
            fontWeight = androidx.compose.ui.text.font.FontWeight.Bold,
        )
    }
}

// -------------------------------------------------------------- E2E 加密分享（D5-T-201）

/** 深链弹层只消费一次：取消/关闭后立即消失，下一次同值深链到来才会重新弹出。 */
@Composable
internal fun ShareLinkDialogHost(linkData: ShareLinkData?, version: Int = 0) {
    var pending by remember(linkData, version) { mutableStateOf(linkData) }
    pending?.let { data ->
        ShareDecryptDialog(linkData = data, onDismiss = { pending = null })
    }
}

/**
 * 收到分享深链时弹出的解密对话框。
 *
 * 流程：用户输入口令 → 尝试解密 → 成功则展示报告全文，失败则显示错误（口令不对 / 密文被篡改）。
 * 口令不进入链接、不落盘、不进日志——只在内存里活到对话框关闭。
 */
@Composable
private fun ShareDecryptDialog(
    linkData: ShareLinkData,
    onDismiss: () -> Unit,
) {
    var passphrase by remember { mutableStateOf("") }
    var decrypted by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val title = linkData.title.ifEmpty { "收到的加密分享" }

    androidx.compose.material3.AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        text = {
            Column {
                if (decrypted != null) {
                    // 解密成功：展示报告全文（可滚动）。
                    val scrollState = rememberScrollState()
                    Text(
                        decrypted!!,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier
                            .fillMaxWidth()
                            .verticalScroll(scrollState),
                    )
                } else {
                    Text(
                        "发送者用口令加密了这份报告。请输入口令解密查看。",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(12.dp))
                    androidx.compose.material3.OutlinedTextField(
                        value = passphrase,
                        onValueChange = {
                            passphrase = it
                            error = null
                        },
                        label = { Text("口令") },
                        singleLine = true,
                        enabled = !busy,
                        isError = error != null,
                        supportingText = if (error != null) ({ Text(error!!) }) else null,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        },
        confirmButton = {
            if (decrypted == null) {
                androidx.compose.material3.TextButton(
                    onClick = {
                        if (busy) return@TextButton
                        busy = true
                        error = null
                        scope.launch {
                            try {
                                val text = withContext(Dispatchers.Default) {
                                    ShareCrypto.decrypt(linkData.payload, passphrase, linkData.title)
                                }
                                decrypted = text
                            } catch (ignored: Exception) {
                                /* 回执照旧只说"口令错/被篡改"：异常正文可能带口令片段，不往外带。 */
                                WorkflowErrors.report(
                                    workflow = "SHARE_LINK",
                                    stage = "decrypt",
                                    cause = null,
                                    userMessage = "解密失败：口令不正确，或链接已被篡改。",
                                    code = "DECRYPT_FAILED",
                                    nextStep = "确认口令与发送方一致，并重新复制完整链接。",
                                    fields = mapOf("causeType" to ignored.javaClass.simpleName),
                                )
                                error = "解密失败：口令不正确，或链接已被篡改。"
                            } finally {
                                busy = false
                            }
                        }
                    },
                    enabled = passphrase.isNotEmpty() && !busy,
                ) {
                    Text(if (busy) "解密中…" else "解密")
                }
            }
        },
        dismissButton = {
            androidx.compose.material3.TextButton(onClick = onDismiss) {
                Text(if (decrypted != null) "关闭" else "取消")
            }
        },
    )
}
