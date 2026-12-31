package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runner.RunWith
import org.junit.runners.model.Statement
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import zcx.datainsight.AppUiState
import zcx.datainsight.copy
import zcx.datainsight.platform.AbilityCatalog
import zcx.datainsight.platform.AbilityDescriptor
import zcx.datainsight.platform.AgentProfile
import zcx.datainsight.platform.AgentReport
import zcx.datainsight.platform.AgentStep
import zcx.datainsight.platform.AnalysisOption
import zcx.datainsight.platform.ArchivedReport
import zcx.datainsight.platform.AuditWording
import zcx.datainsight.platform.BodyPieces
import zcx.datainsight.platform.ChartKind
import zcx.datainsight.platform.ChartPoint
import zcx.datainsight.platform.ChartSeries
import zcx.datainsight.platform.DatasetContentKind
import zcx.datainsight.platform.DatasetSummary
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.ExecutionEngine
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.LoopTurnShape
import zcx.datainsight.platform.ModelLoop
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.QualityDimension
import zcx.datainsight.platform.ReportChart
import zcx.datainsight.platform.ReportHighlight
import zcx.datainsight.platform.ReportLines
import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.StorageRows
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.agent.AgentProgress
import zcx.datainsight.platform.agent.CallTrace
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.ModelCategory
import zcx.datainsight.platform.agent.ModelEntry
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelOrigin
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ProvenanceVerdict
import zcx.datainsight.platform.agent.RunTrace
import zcx.datainsight.platform.agent.SemanticDefinitions
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.evidence.ClaimVerification
import zcx.datainsight.platform.evidence.ReportEvidenceState
import zcx.datainsight.platform.evidence.ReportEvidenceSummary
import zcx.datainsight.platform.evidence.ReportEvidenceWording
import zcx.datainsight.ui.DataInsightTheme
import zcx.datainsight.ui.ReportCardExtras

/**
 * Q-3 分支覆盖率补测：报告/接入弹窗/模型选择/数据集节段的内部渲染函数，
 * 用真实 Compose 渲染覆盖空/有数据/错误/运行中/折叠展开/点击回调等分支。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ReportProviderCoverageTest {
    val compose = createComposeRule()

    private val hostRule = object : TestRule {
        override fun apply(base: Statement, description: Description): Statement =
            object : Statement() {
                override fun evaluate() {
                    val app = ApplicationProvider.getApplicationContext<Application>()
                    Shadows.shadowOf(app.packageManager)
                        .addActivityIfNotPresent(ComponentName(app, ComponentActivity::class.java))
                    base.evaluate()
                }
            }
    }

    @get:Rule
    val chain: TestRule = RuleChain.outerRule(hostRule).around(compose)

    // ------------------------------------------------------------ 共用夹具与辅助

    private fun dataset(
        id: String,
        name: String,
        rows: Int = 10,
        columns: Int = 3,
        proseChars: Int = 0,
        tableCount: Int = 0,
    ) = DatasetSummary(id, name, rows, columns, 0L, false, proseChars = proseChars, tableCount = tableCount)

    private fun baseReport(
        datasetId: String = "ds-1",
        goal: String = "比较各门店销售额",
        reportBody: String = "# 核心结论\n\n- 东店领先。",
        reportHeader: String = "",
        prompt: String = "",
        diagnostics: String = "",
        steps: List<AgentStep> = emptyList(),
        calls: Int = 0,
        failed: Int = 0,
        highlights: List<ReportHighlight> = emptyList(),
        quality: List<QualityDimension> = emptyList(),
        charts: List<ReportChart> = emptyList(),
        loop: ModelLoop? = null,
        provenance: ProvenanceVerdict? = null,
        evidence: ReportEvidenceSummary? = null,
        semanticContext: zcx.datainsight.platform.agent.SemanticContext? = null,
        engine: ExecutionEngine? = null,
        brief: Map<String, String> = emptyMap(),
    ) = AgentReport(
        agentId = "a1",
        agentName = "分析智能体",
        datasetId = datasetId,
        datasetName = "销售表",
        goal = goal,
        report = "# 兜底正文\n\n旧引擎全文",
        steps = steps,
        calls = calls,
        failed = failed,
        degraded = false,
        generatedAt = "2026-12-26 10:00",
        brief = brief,
        prompt = prompt,
        engine = engine,
        reportHeader = reportHeader,
        reportBody = reportBody,
        diagnostics = diagnostics,
        highlights = highlights,
        quality = quality,
        charts = charts,
        loop = loop,
        provenance = provenance,
        semanticContext = semanticContext,
        evidence = evidence,
    )

    private fun renderProvider(
        stateProvider: () -> AppUiState,
        actions: ApiKeyActions = ApiKeyActions(),
        onDismiss: () -> Unit = {},
    ) {
        compose.setContent {
            DataInsightTheme {
                ProviderEditorDialog(state = stateProvider(), actions = actions, onDismiss = onDismiss)
            }
        }
    }

    private fun typeInto(label: String, text: String) {
        compose.onNode(hasText(label) and hasSetTextAction()).performTextInput(text)
    }

    private fun typeDirect(label: String, text: String) {
        compose.onNode(hasText(label) and hasSetTextAction()).performTextInput(text)
    }

    private class UiHolder {
        var ui: DsUi? = null
    }

    private fun defaultOcr(
        onAddRow: () -> Unit = {},
        onRemoveRow: (Int) -> Unit = {},
        onConfirm: () -> Unit = {},
        onDismiss: () -> Unit = {},
    ) = OcrActions(
        recognize = { _, _ -> },
        onCell = { _, _, _ -> },
        onHeader = { _, _ -> },
        onAddRow = onAddRow,
        onRemoveRow = onRemoveRow,
        onConfirm = onConfirm,
        onDismiss = onDismiss,
    )

    private fun datasetsActions(
        onSearch: (String) -> Unit = {},
        onImport: (String, String) -> Unit = { _, _ -> },
        onSampleAnalyze: () -> Unit = {},
        onSampleImported: () -> Boolean = { false },
        onDismissSampleImportError: () -> Unit = {},
        onDismissFileImportNotice: () -> Unit = {},
        onDismissRunError: () -> Unit = {},
        onDelete: (String) -> Unit = {},
        onDeleteProblem: (String) -> Unit = {},
        onHandToAgent: (String) -> Unit = {},
        onExport: (String, ExportFormat) -> Unit = { _, _ -> },
        onOpenReports: () -> Unit = {},
        onOpenSessions: () -> Unit = {},
        onRecordPageChange: (Boolean) -> Unit = {},
        ocr: OcrActions = defaultOcr(),
    ) = DatasetsActions(
        onSearch = onSearch,
        onImport = onImport,
        onImportFile = { _, _ -> },
        onSampleAnalyze = onSampleAnalyze,
        onSampleImported = onSampleImported,
        onDismissSampleImportError = onDismissSampleImportError,
        onDismissFileImportNotice = onDismissFileImportNotice,
        onDismissRunError = onDismissRunError,
        onDelete = onDelete,
        onDeleteProblem = onDeleteProblem,
        onHandToAgent = onHandToAgent,
        onExport = onExport,
        ocr = ocr,
        onOpenReports = onOpenReports,
        onOpenSessions = onOpenSessions,
        onRecordPageChange = onRecordPageChange,
    )

    @Composable
    private fun DsHarness(
        stateProvider: () -> AppUiState,
        actions: DatasetsActions,
        compactHeight: Boolean,
        head1: Boolean,
        head2: Boolean,
        importBlock: Boolean,
        overview: Boolean,
        filter: Boolean,
        list1: Boolean,
        list2: Boolean,
        list3: Boolean,
        list4: Boolean,
        tail: Boolean,
        bottom: Boolean,
        entryDialogs: Boolean,
        dialogs: Boolean,
        openChat: PendingChatOpen?,
        onConsumeOpenChat: () -> Unit,
        onUi: (DsUi) -> Unit,
    ) {
        val state = stateProvider()
        val context = LocalContext.current
        val ui = rememberDsUi(state, actions, context, openChat, onConsumeOpenChat)
        SideEffect { onUi(ui) }
        Box(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize()) {
                if (head1) dsHead1(state, actions, ui, compactHeight)
                if (head2) dsHead2(state, actions, ui)
                if (importBlock) item { DsImportBlock(state, ui, compactHeight) }
                if (overview) item { DsDataOverview(state) }
                if (filter) item { DsContentFilter(ui.contentFilterState.value) { ui.contentFilterState.value = it } }
                if (list1) dsList1(state, compactHeight)
                if (list2) dsList2(state)
                if (list3) dsList3(state, actions)
                if (list4) dsList4(state, actions, ui)
                if (tail) dsTail(state, actions, ui)
                if (bottom) dsBottom(state, actions, compactHeight)
            }
            if (entryDialogs) DsEntryDialogs(actions, ui)
            if (dialogs) DsDialogs(state, actions, ui)
        }
    }

    @Suppress("LongParameterList")
    private fun renderDs(
        stateProvider: () -> AppUiState,
        actions: DatasetsActions = datasetsActions(),
        compactHeight: Boolean = false,
        head1: Boolean = false,
        head2: Boolean = false,
        importBlock: Boolean = false,
        overview: Boolean = false,
        filter: Boolean = false,
        list1: Boolean = false,
        list2: Boolean = false,
        list3: Boolean = false,
        list4: Boolean = false,
        tail: Boolean = false,
        bottom: Boolean = false,
        entryDialogs: Boolean = false,
        dialogs: Boolean = false,
        openChat: PendingChatOpen? = null,
        onConsumeOpenChat: () -> Unit = {},
    ): UiHolder {
        val holder = UiHolder()
        compose.setContent {
            DataInsightTheme {
                DsHarness(
                    stateProvider = stateProvider,
                    actions = actions,
                    compactHeight = compactHeight,
                    head1 = head1,
                    head2 = head2,
                    importBlock = importBlock,
                    overview = overview,
                    filter = filter,
                    list1 = list1,
                    list2 = list2,
                    list3 = list3,
                    list4 = list4,
                    tail = tail,
                    bottom = bottom,
                    entryDialogs = entryDialogs,
                    dialogs = dialogs,
                    openChat = openChat,
                    onConsumeOpenChat = onConsumeOpenChat,
                    onUi = { holder.ui = it },
                )
            }
        }
        return holder
    }

    private fun scrollLazyTo(text: String) {
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText(text))
    }

    // ============================================================ ProviderEditorDialog

    @Test
    fun providerEditorCustomWithoutProfileValidatesFeedbackAndActions() {
        val saved = mutableListOf<List<String>>()
        val tested = mutableListOf<List<String>>()
        val cleared = mutableListOf<String>()
        val fetched = mutableListOf<List<String>>()
        val official = mutableListOf<List<String>>()
        var dismisses = 0
        val actions = ApiKeyActions(
            onSaveAccess = { id, label, base, model -> saved += listOf(id, label, base, model) },
            onClearModelKey = { cleared += it },
            onTestModelAccess = { id, base, model, key -> tested += listOf(id, base, model, key) },
            onFetchModelList = { id, base, key -> fetched += listOf(id, base, key) },
            onFetchOfficialModels = { id, base -> official += listOf(id, base) },
        )
        val state = AppUiState(
            editingProfileId = "custom-local",
            keyNotice = "提示一句",
            keyError = "Key 出错",
            accessError = "接入出错",
            accessTestNotice = "测试回执",
            accessSaved = true,
        )
        renderProvider({ state }, actions, onDismiss = { dismisses += 1 })
        compose.waitForIdle()
        compose.onNodeWithText("自定义接入").assertExists()
        compose.onNodeWithText("填名字 / 地址 / 模型名；Key 单独存。").assertExists()
        compose.onNodeWithText("提示一句").assertExists()
        compose.onNodeWithText("Key 出错").assertExists()
        compose.onNodeWithText("接入出错").assertExists()
        compose.onNodeWithText("测试回执").assertExists()
        compose.onNodeWithText("已保存：到分析页「选模型」那一步就能挑到它。").assertExists()

        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("先填服务地址").assertExists()
        assertTrue(saved.isEmpty())

        typeInto("服务地址（http/https）", "https://example.com/v1")
        compose.onNodeWithText("测试连接").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("先填模型名").assertExists()
        assertTrue(tested.isEmpty())

        typeInto("模型名", "gpt-test")
        typeInto("名字（可选，便于分辨几把 Key）", "我的自定义")
        compose.onNodeWithText("测试连接").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("custom-local", "https://example.com/v1", "gpt-test", "")), tested)

        compose.onNodeWithText("获取模型列表").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("custom-local", "https://example.com/v1", "")), fetched)

        compose.onNodeWithText("清除已存 Key").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("custom-local"), cleared)

        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("custom-local", "我的自定义", "https://example.com/v1", "gpt-test")), saved)

        compose.onNodeWithText("完成").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
        assertTrue(official.isEmpty())
    }

    @Test
    fun providerEditorKeySaveCallbackBranchesControlConfigSave() {
        val keySaves = mutableListOf<Pair<String, String>>()
        val savedConfigs = mutableListOf<List<String>>()
        var allowSave = false
        val actions = ApiKeyActions(
            onSaveModelKey = { id, key, done ->
                keySaves += id to key
                done(allowSave)
            },
            onSaveAccess = { id, label, base, model -> savedConfigs += listOf(id, label, base, model) },
        )
        val state = AppUiState(editingProfileId = "custom-local")
        renderProvider({ state }, actions)
        compose.waitForIdle()
        typeInto("服务地址（http/https）", "https://example.com/v1")
        typeInto("模型名", "m1")
        typeInto("API Key（只写不读回）", "sk-key-123")

        compose.onNodeWithText("保存这把 Key").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(1, keySaves.size)
        assertEquals("custom-local" to "sk-key-123", keySaves.last())

        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(2, keySaves.size)
        assertTrue(savedConfigs.isEmpty())

        allowSave = true
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(3, keySaves.size)
        assertEquals(1, savedConfigs.size)
        assertEquals(listOf("custom-local", "", "https://example.com/v1", "m1"), savedConfigs.single())
        compose.onNodeWithText("sk-key-123").assertDoesNotExist()
    }

    @Test
    fun providerEditorQwenPaygoProfilePreservesCustomLabelWhenSwitchingModes() {
        val state = AppUiState(
            editingProfileId = "qwen",
            keyProfiles = listOf(
                KeyProfile(
                    "qwen",
                    "我的 Qwen",
                    "https://dashscope.aliyuncs.com/compatible-mode/v1",
                    "qwen3.8-flash",
                ),
            ),
        )
        renderProvider({ state })
        compose.waitForIdle()
        compose.onNodeWithText("正在编辑：我的 Qwen（已保存过，改完再存一次）").assertExists()
        compose.onAllNodesWithText("我的 Qwen").onFirst().assertExists()
        compose.onNodeWithText("接入方式：按量付费。").assertExists()

        compose.onNodeWithText("Token Plan").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("接入方式：订阅 Plan。Plan 与按量付费使用不同端点与专属 Key，不能混用。").assertExists()
        compose.onAllNodesWithText("我的 Qwen").onFirst().assertExists()

        compose.onNodeWithText("按量付费").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("接入方式：按量付费。").assertExists()
    }

    @Test
    fun providerEditorQwenTokenPlanUpdatesLabelShowsDocsAndBlocksMismatchedKey() {
        val saved = mutableListOf<List<String>>()
        val tested = mutableListOf<List<String>>()
        val fetched = mutableListOf<List<String>>()
        val official = mutableListOf<List<String>>()
        val actions = ApiKeyActions(
            onSaveAccess = { id, label, base, model -> saved += listOf(id, label, base, model) },
            onTestModelAccess = { id, base, model, key -> tested += listOf(id, base, model, key) },
            onFetchModelList = { id, base, key -> fetched += listOf(id, base, key) },
            onFetchOfficialModels = { id, base -> official += listOf(id, base) },
        )
        val state = AppUiState(
            editingProfileId = "qwen-token-plan",
            modelCatalogBase = "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
        )
        renderProvider({ state }, actions)
        compose.waitForIdle()
        compose.onNodeWithText("这套默认值来自 阿里云百炼（Qwen Token Plan）；可以直接改。").assertExists()
        compose.onNodeWithText("接入方式：订阅 Plan。Plan 与按量付费使用不同端点与专属 Key，不能混用。").assertExists()
        compose.onNodeWithText("官方文档清单：个人版 29 个 / 团队版 39 个（2026-12-26 核对；团队版专属模型仅在实时回执确认套餐后补齐）").assertExists()
        compose.onNodeWithText("模型清单：还没问过（点「获取模型列表」或「测试连接」拿实时回执；也可点「获取官方目录」）").assertExists()

        compose.onNodeWithText("获取模型列表").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(
            listOf(
                listOf(
                    "qwen-token-plan",
                    "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
                    "",
                ),
            ),
            fetched,
        )
        compose.onNodeWithText("获取官方目录").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(
            listOf(listOf("qwen-token-plan", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1")),
            official,
        )

        compose.onNodeWithText("Coding Plan").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("阿里云百炼（Qwen Coding Plan）").assertExists()

        typeInto("API Key（只写不读回）", "sk-abc-123")
        compose.waitForIdle()
        compose.onAllNodesWithText(
            "Qwen Key 与端点类型不匹配：按量付费、Token Plan、Coding Plan 必须使用各自官方地址。",
        ).onFirst().assertExists()
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue(saved.isEmpty())
        compose.onNodeWithText("测试连接").performScrollTo().performClick()
        compose.waitForIdle()
        assertTrue(tested.isEmpty())
        compose.onAllNodesWithText(
            "Qwen Key 与端点类型不匹配：按量付费、Token Plan、Coding Plan 必须使用各自官方地址。",
        ).assertCountEquals(2)
    }

    @Test
    fun providerEditorQwenTokenPlanSaveWithKeyInvokesKeyCallbackThenConfigSave() {
        val keySaves = mutableListOf<Pair<String, String>>()
        val saved = mutableListOf<List<String>>()
        val actions = ApiKeyActions(
            onSaveModelKey = { id, key, done ->
                keySaves += id to key
                done(true)
            },
            onSaveAccess = { id, label, base, model -> saved += listOf(id, label, base, model) },
        )
        val state = AppUiState(
            editingProfileId = "qwen-token-plan",
            keyProfiles = listOf(
                KeyProfile(
                    "qwen-token-plan",
                    "百炼 Plan",
                    "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
                    "deepseek-v4.1-flash-1017",
                ),
            ),
        )
        renderProvider({ state }, actions)
        compose.waitForIdle()
        compose.onNodeWithText("正在编辑：百炼 Plan（已保存过，改完再存一次）").assertExists()
        compose.onNodeWithText("Key：还没读回这一份的 Key 状态").assertExists()

        typeInto("API Key（只写不读回）", "sk-sp-valid-key")
        compose.waitForIdle()
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("qwen-token-plan" to "sk-sp-valid-key"), keySaves)
        assertEquals(
            listOf(
                listOf(
                    "qwen-token-plan",
                    "百炼 Plan",
                    "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
                    "deepseek-v4.1-flash-1017",
                ),
            ),
            saved,
        )
        compose.onNodeWithText("sk-sp-valid-key").assertDoesNotExist()
    }

    @Test
    fun providerEditorModelSectionPickerAndSummaryBranches() {
        val base = "https://dashscope.aliyuncs.com/compatible-mode/v1"
        val entries = listOf(
            ModelEntry(
                id = "auto",
                name = "自动模型",
                contextTokens = 1_000_000,
                maxTokens = 32_000,
                inputModalities = listOf("image"),
                reasoningEfforts = listOf("high", "low"),
                origins = setOf(ModelOrigin.LIVE, ModelOrigin.DOCUMENTED, ModelOrigin.OFFICIAL),
                category = ModelCategory.CHAT,
            ),
            ModelEntry(
                id = "decision-model",
                name = "决策助手",
                origins = setOf(ModelOrigin.DOCUMENTED),
                category = ModelCategory.DECISION,
            ),
            ModelEntry(
                id = "qwen-image-3.0-pro",
                name = "图像助手",
                contextTokens = 500,
                maxTokens = 2_000,
                origins = setOf(ModelOrigin.OFFICIAL),
                category = ModelCategory.IMAGE,
            ),
            ModelEntry(
                id = "my-model",
                name = "我的模型",
                contextTokens = 512,
                maxTokens = 1_500,
                origins = setOf(ModelOrigin.LIVE),
                note = "自定义备注",
            ),
        )
        val fetched = mutableListOf<List<String>>()
        val official = mutableListOf<List<String>>()
        val saved = mutableListOf<List<String>>()
        var dismisses = 0
        val actions = ApiKeyActions(
            onFetchModelList = { id, b, key -> fetched += listOf(id, b, key) },
            onFetchOfficialModels = { id, b -> official += listOf(id, b) },
            onSaveAccess = { id, label, b, model -> saved += listOf(id, label, b, model) },
        )
        val state = AppUiState(
            editingProfileId = "qwen",
            keyProfiles = listOf(KeyProfile("qwen", "我的 Qwen", base, "auto")),
            modelCatalogBase = base,
            modelEntries = entries,
            keyStates = mapOf("qwen" to KeyState("已配置（尾号 1234）", true)),
        )
        renderProvider({ state }, actions, onDismiss = { dismisses += 1 })
        compose.waitForIdle()
        compose.onNodeWithText("Key：已配置（尾号 1234）").assertExists()
        compose.onNodeWithText(
            "已选：自动模型 · 实时+官方文档+模型目录 · 上下文 1M · 输出 32K · 图像输入 · 推理 high/low",
        ).assertExists()
        compose.onNodeWithText("官方文档：按请求内容自动匹配底层模型；不支持 tool_choice 与 thinking budget 参数。").assertExists()
        compose.onNodeWithText(
            "共 4 个模型（实时 2 · 官方文档 2 · 模型目录 2；按 ID 去重合并） · 其中 1 个非对话模型仅供核对，不能选作报告模型",
        ).assertExists()

        compose.onNodeWithText("获取模型列表").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("qwen", base, "")), fetched)
        compose.onNodeWithText("获取官方目录").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("qwen", base)), official)

        compose.onNodeWithText("浏览并选择模型（共 4 个）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("选择模型").assertExists()
        compose.onNodeWithText("显示 4 / 共 4 个；点一枚即填入模型名").assertExists()
        compose.onNodeWithText("来源：实时 2 · 官方文档 2 · 模型目录 2（按 ID 去重合并）").assertExists()
        compose.onNodeWithContentDescription("已选中").assertExists()

        typeDirect("搜索模型（ID/名称/能力）", "不存在的关键词")
        compose.waitForIdle()
        compose.onNodeWithText("没有匹配的模型；换个关键词，或点「返回」后直接手动输入模型名。").assertExists()
        compose.onNodeWithContentDescription("清空模型搜索").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("决策助手").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已选：决策助手 · 官方文档 · 决策模型").assertExists()
        compose.onNodeWithText("官方文档：领域决策模型；若该端点不支持对话调用，测试连接会直接报错。").assertExists()

        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf(listOf("qwen", "我的 Qwen", base, "decision-model")), saved)

        compose.onNodeWithText("浏览并选择模型（共 4 个）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("返回").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("选择模型").assertDoesNotExist()
        compose.onNodeWithText("完成").performClick()
        compose.waitForIdle()
        assertEquals(1, dismisses)
    }

    @Test
    fun providerEditorCatalogNotFreshEmptySummariesAndTestingState() {
        val state = mutableStateOf(
            AppUiState(
                editingProfileId = "qwen",
                keyProfiles = listOf(
                    KeyProfile(
                        "qwen",
                        "我的 Qwen",
                        "https://dashscope.aliyuncs.com/compatible-mode/v1",
                        "auto",
                    ),
                ),
                modelCatalogBase = "https://old.example/v1",
                modelOptions = listOf("old-model"),
            ),
        )
        renderProvider({ state.value })
        compose.waitForIdle()
        compose.onNodeWithText(
            "地址已修改：先重新获取模型列表（不展示旧地址的回显，避免把旧清单填到新地址）",
        ).assertExists()
        compose.onAllNodesWithText("浏览并选择模型", substring = true).assertCountEquals(0)

        compose.runOnIdle { state.value = AppUiState(editingProfileId = "custom-local") }
        compose.waitForIdle()
        compose.onNodeWithText(
            "模型清单：还没问过（点「获取模型列表」或「测试连接」拿实时回执）",
        ).assertExists()

        compose.runOnIdle {
            state.value = AppUiState(
                editingProfileId = "qwen",
                modelCatalogBase = "",
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText(
            "模型清单：还没问过（点「获取模型列表」或「测试连接」拿实时回执；也可点「获取官方目录」）",
        ).assertExists()

        compose.runOnIdle {
            state.value = AppUiState(
                editingProfileId = "qwen",
                accessTesting = true,
            )
        }
        compose.waitForIdle()
        compose.onAllNodesWithText("正在获取…").onFirst().assertExists()
        compose.onNodeWithText("保存接入配置").assertIsNotEnabled()
    }

    @Test
    fun providerEditorOllamaWithoutKeyAndNonSelectableAndUnknownProfileBranches() {
        val saved = mutableListOf<List<String>>()
        val actions = ApiKeyActions(
            onSaveAccess = { id, label, base, model -> saved += listOf(id, label, base, model) },
        )
        val state = mutableStateOf(AppUiState(editingProfileId = "ollama"))
        renderProvider({ state.value }, actions)
        compose.waitForIdle()
        compose.onAllNodesWithText("本机 Ollama").onFirst().assertExists()
        compose.onNodeWithText("这套默认值来自 本机 Ollama；可以直接改。").assertExists()
        compose.onNodeWithText("接入方式：本机免费。").assertExists()
        compose.onNodeWithText("Key：这家服务无需 Key").assertExists()
        compose.onAllNodesWithText("API Key（只写不读回）").assertCountEquals(0)
        compose.onAllNodesWithText("保存这把 Key").assertCountEquals(0)
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(
            listOf(listOf("ollama", "本机 Ollama", "http://127.0.0.1:11434/v1", "llama3.2")),
            saved,
        )

        compose.runOnIdle {
            state.value = AppUiState(
                editingProfileId = "qwen",
                keyProfiles = listOf(
                    KeyProfile(
                        "qwen",
                        "我的 Qwen",
                        "https://dashscope.aliyuncs.com/compatible-mode/v1",
                        "qwen-image-3.0-pro",
                    ),
                ),
                modelCatalogBase = "https://dashscope.aliyuncs.com/compatible-mode/v1",
                modelEntries = listOf(
                    ModelEntry(
                        id = "qwen-image-3.0-pro",
                        name = "图像助手",
                        origins = setOf(ModelOrigin.OFFICIAL),
                        category = ModelCategory.IMAGE,
                    ),
                ),
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("Key：还没读回这一份的 Key 状态").assertExists()
        compose.onNodeWithText("已选：图像助手 · 模型目录 · 图像模型").assertExists()
        compose.onAllNodesWithText(
            "这枚是图像模型：当前应用只支持文本对话调用，不能选作报告模型。",
        ).onFirst().assertExists()
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText(
            "这枚是图像模型：当前应用只支持文本对话调用，不能选作报告模型。",
        ).assertCountEquals(2)
        assertEquals(1, saved.size)

        compose.runOnIdle {
            state.value = AppUiState(
                editingProfileId = "legacy-unknown",
                keyProfiles = listOf(KeyProfile("legacy-unknown", "", "", "")),
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("正在编辑：legacy-unknown（已保存过，改完再存一次）").assertExists()
        compose.onNodeWithText("自定义接入").assertDoesNotExist()
    }

    // ============================================================ AgentModule / ReportCardParts

    @Test
    fun agentReportCardExpandedContentAndActions() {
        val quality = listOf(
            QualityDimension("completeness", "完整性", "pass", "无缺失"),
            QualityDimension("duplicates", "重复值", "gap", "有 2 条重复"),
            QualityDimension("outliers", "异常值", "weird", "未知态"),
        )
        val chart = ReportChart(
            "chart-1",
            "门店销售额",
            ChartSeries(
                kind = ChartKind.Bar,
                labelColumn = "门店",
                valueColumn = "销售额",
                points = listOf(
                    ChartPoint("东店", 5400.0, "5400", 0.45),
                    ChartPoint("西店", 3600.0, "3600", 0.30),
                ),
            ),
        )
        val reportBody = "# 核心结论\n\n- 东店领先。\n\n---\n\n```kotlin\nval x = 1\n```\n\n> 引用一句\n\n" +
            "1. 有序一项\n\n普通段落一句\n\n| 门店 | 销售额 |\n| --- | --- |\n| 东店 | 1200 |"
        val diagnostics = "推理过程：捕获 2 次调用\n细节一\n细节二"
        val prompt = "请根据销售表生成报告"
        val header = "口径抬头：由分析智能体生成"
        val steps = listOf(
            AgentStep(1, "insight_list_datasets", "", true, 12, "", ""),
            AgentStep(2, "insight_report", "生成报告", false, 34, "", "权限不足"),
        )
        val loop = ModelLoop(
            stopReason = "steps-exhausted",
            auditStatus = "passed",
            steps = 5,
            maxSteps = 5,
            repairs = 1,
            elapsedMs = 1200,
            turnShape = LoopTurnShape(lastTurnLabel = "最终轮"),
        )
        val engine = ExecutionEngine("local", "local", "", "chat-failed", "")
        val evidence = ReportEvidenceSummary(
            ReportEvidenceState.PARTIAL,
            listOf(
                ClaimVerification("c1", true, 1.0, "MATCH"),
                ClaimVerification("c2", false, null, "VALUE_MISMATCH"),
            ),
            reasonCode = "PARTIAL_BINDINGS",
        )
        val report = baseReport(
            reportBody = reportBody,
            reportHeader = header,
            prompt = prompt,
            diagnostics = diagnostics,
            steps = steps,
            calls = 2,
            failed = 1,
            highlights = listOf(
                ReportHighlight("东店领先", "销售额 5400 元", "good"),
                ReportHighlight("南店偏低", "销售额 1200 元", "warn"),
                ReportHighlight("口径提示", "默认口径", "info"),
                ReportHighlight("其他提示", "其他", "neutral"),
            ),
            quality = quality,
            charts = listOf(chart),
            loop = loop,
            provenance = ProvenanceVerdict.PASSED,
            evidence = evidence,
            semanticContext = SemanticDefinitions.context(),
            engine = engine,
            brief = mapOf("industry" to "retail"),
        )
        val options = listOf(
            AnalysisOption("industry", "行业", listOf("retail", "finance"), "retail", mapOf("retail" to "零售"), "说明"),
        )
        var exported: Pair<AgentReport, ExportFormat>? = null
        var shared: Pair<String, String>? = null
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    AgentReportCard(
                        report = report,
                        options = options,
                        extras = ReportCardExtras(
                            redactionHits = 2,
                            usesOldGoal = true,
                            onShareText = { title, markdown -> shared = title to markdown },
                        ),
                        onExport = { r, format -> exported = r to format },
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("分析智能体 · 销售表").assertExists()
        compose.onNodeWithText("过程与口径（8 项 · 默认折叠）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已回落：模型通道失败").assertExists()
        compose.onNodeWithText(
            "这份报告用的是当时的目标「比较各门店销售额」；你已经改过目标——要看新目标的结论请再跑一轮，追问仍按这份报告来问。",
        ).assertExists()
        compose.onNodeWithText("出站已脱敏 2 处").assertExists()
        compose.onNodeWithText("分析要点").assertExists()
        compose.onNodeWithText("销售额 5400 元").assertExists()
        compose.onNodeWithText("数字证据：${ReportEvidenceWording.line(evidence)}").assertExists()
        compose.onNodeWithText(ReportEvidenceWording.reason("PARTIAL_BINDINGS")).assertExists()
        compose.onNodeWithText("质量维度").assertExists()
        compose.onNodeWithText("完整性 · 通过").assertExists()
        compose.onNodeWithText("重复值 · 有缺口").assertExists()
        compose.onNodeWithText("异常值 · 未检查").assertExists()
        compose.onNodeWithText("未检查 = 这轮没有证据，不代表通过；明细见正文。").assertExists()
        compose.onNodeWithText("分析设定").assertExists()
        compose.onNodeWithText("零售").assertExists()
        compose.onNodeWithText("语义口径：", substring = true).assertExists()
        compose.onNodeWithText("图表").assertExists()
        compose.onNodeWithText("门店销售额").assertExists()
        compose.onNodeWithText("核心结论").assertExists()
        compose.onNodeWithText("东店领先。").assertExists()
        compose.onNodeWithText("val x = 1").assertExists()
        compose.onNodeWithText("引用一句").assertExists()
        compose.onNodeWithText("1. 有序一项").assertExists()
        compose.onNodeWithText("普通段落一句").assertExists()
        compose.onNodeWithText("1200").assertExists()

        val diagnosticsButton = "推理过程：捕获 2 次调用 · 过程与调试信息（${diagnostics.length} 字）"
        compose.onNodeWithText(diagnosticsButton).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(diagnostics).assertExists()
        compose.onNodeWithText("收起过程与调试信息").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(diagnostics).assertDoesNotExist()

        val promptButton = "查看交给智能体的提示词（${prompt.length} 字）"
        compose.onNodeWithText(promptButton).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(prompt).assertExists()
        compose.onNodeWithText("收起提示词").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(prompt).assertDoesNotExist()

        compose.onNodeWithText("调用轨迹（2 步 · 失败 1 步）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("收起调用轨迹（2 步）").assertExists()
        compose.onAllNodesWithText("insight_list_datasets").assertCountEquals(2)
        compose.onNodeWithText("生成报告").assertExists()
        compose.onNodeWithText("失败原因：权限不足").assertExists()
        compose.onNodeWithText("成功").assertExists()
        compose.onNodeWithText("失败").assertExists()
        compose.onNodeWithText("12ms").assertExists()
        compose.onNodeWithText("34ms").assertExists()
        compose.onNodeWithText("收起调用轨迹（2 步）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("调用轨迹（2 步 · 失败 1 步）").assertExists()

        compose.onNodeWithText("口径与依据（由谁生成 / 设定 / 提示词指纹）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("收起口径与依据").assertExists()
        compose.onNodeWithText(AuditWording.Passed).assertExists()
        compose.onNodeWithText(ProvenanceVerdict.PASSED.words).assertExists()
        compose.onNodeWithText(
            "模型循环：停因 steps-exhausted｜预算 5 步、用了 5 步｜耗时 1200 ms｜修复 1 次｜最后一轮：最终轮",
        ).assertExists()
        compose.onNodeWithText(
            "预算用满仍未收口：该档案预算 5 步、本次用到第 5 步（最后一轮：最终轮）。",
        ).assertExists()
        compose.onNodeWithText(header).assertExists()
        compose.onNodeWithText("收起口径与依据").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(header).assertDoesNotExist()

        compose.onNodeWithText("复制 Markdown").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已复制 Markdown").assertExists()

        compose.onNodeWithText("分享").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(report.headline, shared?.first)
        assertEquals(reportBody, shared?.second)

        compose.onNodeWithText("加密分享").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(
            "设置一个口令，报告将用 AES-256-GCM 加密。口令不会进入链接——你需要另开渠道告诉接收者。",
        ).assertExists()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("口令").assertCountEquals(0)

        compose.onNodeWithText("导出文件").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出这份报告").assertExists()
        compose.onNodeWithText("Markdown（.md）").performClick()
        compose.waitForIdle()
        assertEquals(report to ExportFormat.MD, exported)
        compose.onNodeWithText("导出这份报告").assertDoesNotExist()
    }

    @Test
    fun agentReportCardExportDialogDisablesDatasetFormatsWithoutDataset() {
        var exports = 0
        val report = baseReport(datasetId = "", reportBody = "# 标题\n\n正文")
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    AgentReportCard(report = report, options = emptyList(), onExport = { _, _ -> exports += 1 })
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("导出文件").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出这份报告").assertExists()
        compose.onNodeWithText("当前内容导不了 CSV：数据表，UTF-8 带 BOM").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("导出这份报告").assertDoesNotExist()
        assertEquals(0, exports)
    }

    @Test
    fun reportBodyRendersEveryLineKindAndTables() {
        val markdown = "# 标题一\n\n## 标题二\n\n### 标题三\n\n- 项目一\n- 项目二\n\n---\n\n" +
            "```kotlin\nval x = 1\n```\n\n> 引用一句\n\n1. 有序一项\n\n普通段落一句\n\n" +
            "| 门店 | 销售额 |\n| --- | --- |\n| 东店 | 1200 |\n| 西店 | 900 |"
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReportBody(markdown)
                }
            }
        }
        compose.waitForIdle()
        for (text in listOf("标题一", "标题二", "标题三", "项目一", "项目二", "val x = 1", "引用一句", "1. 有序一项", "普通段落一句", "门店", "销售额", "东店", "1200", "西店", "900")) {
            compose.onNodeWithText(text).assertExists()
        }
        compose.onAllNodesWithText("展开全文", substring = true).assertCountEquals(0)
    }

    @Test
    fun reportBodyFoldsLongContentAndFoldFalseShowsEverything() {
        val longText = (1..31).joinToString("\n\n") { "第${it}段内容" }
        val pieces = BodyPieces.of(ReportLines.parse(longText))
        val hidden = pieces.drop(20).sumOf { BodyPieces.chars(it) }
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReportBody(longText)
                    ReportBody(longText, fold = false)
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("第31段内容").assertExists()
        compose.onAllNodesWithText("展开全文（还有 $hidden 字 · 共 31 段）").onFirst().assertExists()
        compose.onAllNodesWithText("展开全文（还有 $hidden 字 · 共 31 段）").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("收起报告正文").assertExists()
        compose.onAllNodesWithText("第31段内容").assertCountEquals(2)
        compose.onNodeWithText("收起报告正文").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("第31段内容").assertCountEquals(1)
    }

    @Test
    fun agentDeclarationCoversNullAgentEmptyToolsAndCatalogLookup() {
        val catalog = AbilityCatalog(
            listOf(
                AbilityDescriptor(
                    method = "insight_query",
                    description = "查询数据。",
                    keywords = emptyList(),
                    params = emptyList(),
                    timeoutSeconds = 5,
                    execType = "read",
                    confirmRequired = false,
                    displayName = "查询",
                ),
            ),
        )
        val withTools = AgentProfile(
            id = "agent-2",
            name = "审查员",
            summary = "",
            focus = emptyList(),
            reportMethod = "",
            followupMethod = "",
            pluginId = "p",
            pluginName = "p",
            transport = "local",
            tools = listOf("insight_query", "unknown_tool"),
            kind = "review",
        )
        val noTools = AgentProfile(
            id = "agent-1",
            name = "  ",
            summary = "",
            focus = emptyList(),
            reportMethod = "",
            followupMethod = "",
            pluginId = "p",
            pluginName = "p",
            transport = "local",
            tools = emptyList(),
            kind = "report",
        )
        compose.setContent {
            DataInsightTheme {
                Column {
                    AgentDeclaration(null, catalog)
                    AgentDeclaration(noTools, catalog)
                    AgentDeclaration(withTools, catalog)
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(
            "智能体档案还在加载或尚未合成：重进一次分析页让它再读一遍（不是你没选——这一步本来不用选）",
        ).assertExists()
        compose.onNodeWithText("分析由「agent-1」完成 · 报告类 · 本机执行").assertExists()
        compose.onNodeWithText("分析由「审查员」完成 · 语义审查 · 自带 2 个工具：查询、unknown_tool").assertExists()
    }

    @Test
    fun reportLeadCoversFallbackOldGoalBlankAndFilledAndHighlights() {
        val noGoal = baseReport(
            goal = "",
            engine = ExecutionEngine("local", "local", "", "timeout", ""),
            highlights = emptyList(),
        )
        val withGoal = baseReport(
            goal = "旧目标",
            highlights = listOf(ReportHighlight("要点A", "详情A", "good")),
        )
        val fresh = baseReport(goal = "新目标", highlights = emptyList())
        compose.setContent {
            DataInsightTheme {
                Column {
                    ReportLead(noGoal, usesOldGoal = true)
                    ReportLead(withGoal, usesOldGoal = true)
                    ReportLead(fresh, usesOldGoal = false)
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("已回落：模型分析超时").assertExists()
        compose.onNodeWithText(
            "你已经改过分析目标，而这份报告没有回显它用的目标——它不是按现在这句话算的；要看新目标的结论请再跑一轮，追问仍按这份报告来问。",
        ).assertExists()
        compose.onNodeWithText(
            "这份报告用的是当时的目标「旧目标」；你已经改过目标——要看新目标的结论请再跑一轮，追问仍按这份报告来问。",
        ).assertExists()
        compose.onNodeWithText("分析要点").assertExists()
        compose.onNodeWithText("详情A").assertExists()
    }

    @Test
    fun reportQualityChartsRendersQualityTonesBriefAndCharts() {
        val full = baseReport(
            quality = listOf(
                QualityDimension("a", "完整性", "pass", ""),
                QualityDimension("b", "重复值", "gap", ""),
                QualityDimension("c", "异常值", "unchecked", ""),
                QualityDimension("d", "其他", "mystery", ""),
            ),
            charts = listOf(
                ReportChart(
                    "c1",
                    "图表一",
                    ChartSeries(
                        ChartKind.Line,
                        "日期",
                        "值",
                        listOf(ChartPoint("1月", 10.0, "10"), ChartPoint("2月", 20.0, "20")),
                    ),
                ),
            ),
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReportQualityCharts(full, "零售 · 周报")
                    ReportQualityCharts(baseReport(), "")
                }
            }
        }
        compose.waitForIdle()
        compose.onAllNodesWithText("质量维度").assertCountEquals(1)
        compose.onNodeWithText("完整性 · 通过").assertExists()
        compose.onNodeWithText("重复值 · 有缺口").assertExists()
        compose.onNodeWithText("异常值 · 未检查").assertExists()
        compose.onNodeWithText("其他 · 未检查").assertExists()
        compose.onNodeWithText("未检查 = 这轮没有证据，不代表通过；明细见正文。").assertExists()
        compose.onAllNodesWithText("分析设定").assertCountEquals(1)
        compose.onNodeWithText("零售 · 周报").assertExists()
        compose.onAllNodesWithText("图表").assertCountEquals(1)
        compose.onNodeWithText("图表一").assertExists()
    }

    @Test
    fun reportEvidenceLineCoversNullSummaryWithAndWithoutReason() {
        val noReason = ReportEvidenceSummary(
            ReportEvidenceState.VERIFIED,
            listOf(ClaimVerification("c1", true, 1.0, "MATCH")),
            reasonCode = null,
        )
        val withReason = ReportEvidenceSummary(
            ReportEvidenceState.PARTIAL,
            listOf(
                ClaimVerification("c1", true, 1.0, "MATCH"),
                ClaimVerification("c2", false, null, "VALUE_MISMATCH"),
            ),
            reasonCode = "PARTIAL_BINDINGS",
        )
        compose.setContent {
            DataInsightTheme {
                Column {
                    ReportEvidenceLine(null)
                    ReportEvidenceLine(noReason)
                    ReportEvidenceLine(withReason)
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("数字证据：${ReportEvidenceWording.line(noReason)}").assertExists()
        compose.onNodeWithText("数字证据：${ReportEvidenceWording.line(withReason)}").assertExists()
        compose.onNodeWithText(ReportEvidenceWording.reason("PARTIAL_BINDINGS")).assertExists()
        compose.onAllNodesWithText("数字证据：", substring = true).assertCountEquals(2)
    }

    @Test
    fun auditFactsCoversNullLoopProvenanceAndZeroLoopSuppression() {
        compose.setContent {
            DataInsightTheme {
                Column {
                    AuditFacts(baseReport(loop = null, provenance = null))
                    AuditFacts(
                        baseReport(
                            loop = ModelLoop(auditStatus = "passed"),
                            provenance = ProvenanceVerdict.SKIPPED,
                        ),
                    )
                    AuditFacts(baseReport(loop = ModelLoop(auditStatus = "unknown-status")))
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(AuditWording.NoLoop).assertExists()
        compose.onNodeWithText(AuditWording.Passed).assertExists()
        compose.onNodeWithText(ProvenanceVerdict.SKIPPED.words).assertExists()
        compose.onNodeWithText("写作审计：状态未知（给出「unknown-status」，界面不替它解释）").assertExists()
        compose.onAllNodesWithText("模型循环：", substring = true).assertCountEquals(0)
    }

    @Test
    fun auditFactsCoversLoopShapesStepsExhaustedWithAndWithoutBudget() {
        val noBudget = ModelLoop(
            stopReason = "steps-exhausted",
            auditStatus = "failed",
            steps = 5,
            maxSteps = 0,
            repairs = 2,
            elapsedMs = 0,
            turnShape = null,
        )
        val withBudget = ModelLoop(
            stopReason = "finish",
            auditStatus = "",
            steps = 2,
            maxSteps = 10,
            repairs = 1,
            elapsedMs = 50,
            turnShape = LoopTurnShape(lastTurnLabel = "完成轮"),
        )
        val blankReason = ModelLoop(
            auditStatus = "",
            maxSteps = 3,
        )
        compose.setContent {
            DataInsightTheme {
                Column {
                    AuditFacts(baseReport(loop = noBudget, provenance = ProvenanceVerdict.FAILED))
                    AuditFacts(baseReport(loop = withBudget, provenance = null))
                    AuditFacts(baseReport(loop = blankReason, provenance = null))
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(AuditWording.Failed).assertExists()
        compose.onNodeWithText(ProvenanceVerdict.FAILED.words).assertExists()
        compose.onNodeWithText(
            "模型循环：停因 steps-exhausted｜预算 未自报、用了 5 步｜修复 2 次｜最后一轮：未标注",
        ).assertExists()
        compose.onNodeWithText(
            "预算用满仍未收口：agent 未自报上限，本次用到第 5 步；已交回部分结果（最后一轮：未标注）。",
        ).assertExists()
        compose.onAllNodesWithText(AuditWording.NoStatus).assertCountEquals(2)
        compose.onNodeWithText(
            "模型循环：停因 finish｜预算 10 步、用了 2 步｜耗时 50 ms｜修复 1 次｜最后一轮：完成轮",
        ).assertExists()
        compose.onNodeWithText(
            "模型循环：停因 未自报｜预算 3 步、用了 0 步｜修复 0 次｜最后一轮：未标注",
        ).assertExists()
        compose.onAllNodesWithText("预算用满仍未收口：", substring = true).assertCountEquals(1)
    }

    @Test
    fun collapsedAuxiliaryAndReportDiagnosticsCoverEmptySummaryNullAndExpand() {
        val diag = "推理过程：先核对\n细节行"
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReportDiagnostics(baseReport(diagnostics = ""))
                    ReportDiagnostics(baseReport(diagnostics = diag))
                    CollapsedReportAuxiliary("", null)
                    CollapsedReportAuxiliary("普通调试", null)
                }
            }
        }
        compose.waitForIdle()
        val summaryButton = "推理过程：先核对 · 过程与调试信息（${diag.length} 字）"
        compose.onNodeWithText(summaryButton).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(diag).assertExists()
        compose.onNodeWithText("收起过程与调试信息").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(diag).assertDoesNotExist()

        compose.onNodeWithText("过程与调试信息（4 字 · 默认折叠）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("普通调试").assertExists()
        compose.onNodeWithText("收起过程与调试信息").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("普通调试").assertDoesNotExist()
    }

    @Test
    fun reportPromptAndReportFactsCoverEmptyAndExpandedStates() {
        val prompt = "提示词内容"
        val header = "口径抬头内容"
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReportPrompt(baseReport(prompt = ""))
                    ReportPrompt(baseReport(prompt = prompt))
                    ReportFacts(baseReport(reportHeader = ""))
                    ReportFacts(
                        baseReport(
                            reportHeader = header,
                            provenance = ProvenanceVerdict.PASSED,
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("查看交给智能体的提示词（${prompt.length} 字）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(prompt).assertExists()
        compose.onNodeWithText("收起提示词").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(prompt).assertDoesNotExist()

        compose.onNodeWithText("口径与依据（由谁生成 / 设定 / 提示词指纹）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(header).assertExists()
        compose.onNodeWithText(AuditWording.NoLoop).assertExists()
        compose.onNodeWithText(ProvenanceVerdict.PASSED.words).assertExists()
        compose.onNodeWithText("收起口径与依据").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText(header).assertDoesNotExist()
    }

    @Test
    fun reportTraceAndStepRowCoverSuccessFailureAndExpandCollapse() {
        val steps = listOf(
            AgentStep(1, "m_ok", "查询", true, 12, "", ""),
            AgentStep(2, "m_fail", "生成", false, 34, "", "boom"),
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    ReportTrace(baseReport(steps = steps, calls = 2, failed = 1))
                    StepRow(AgentStep(3, "m_blank", "", true, 5, "", ""))
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("调用轨迹（2 步 · 失败 1 步）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("收起调用轨迹（2 步）").assertExists()
        compose.onNodeWithText("查询").assertExists()
        compose.onNodeWithText("生成").assertExists()
        compose.onNodeWithText("失败原因：boom").assertExists()
        compose.onAllNodesWithText("成功").assertCountEquals(2)
        compose.onNodeWithText("失败").assertExists()
        compose.onNodeWithText("12ms").assertExists()
        compose.onNodeWithText("34ms").assertExists()
        compose.onNodeWithText("5ms").assertExists()
        compose.onAllNodesWithText("m_blank").assertCountEquals(2)
        compose.onNodeWithText("收起调用轨迹（2 步）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("调用轨迹（2 步 · 失败 1 步）").assertExists()
    }

    @Test
    fun highlightCardCoversAllToneBranches() {
        compose.setContent {
            DataInsightTheme {
                Column {
                    HighlightCard(ReportHighlight("好", "好处", "good"))
                    HighlightCard(ReportHighlight("警", "警示", "warn"))
                    HighlightCard(ReportHighlight("信", "信息", "info"))
                    HighlightCard(ReportHighlight("平", "平静", "neutral"))
                    HighlightCard(ReportHighlight("未知", "未知态", "other"))
                }
            }
        }
        compose.waitForIdle()
        for (title in listOf("好", "警", "信", "平", "未知")) {
            compose.onNodeWithText(title).assertExists()
        }
        for (detail in listOf("好处", "警示", "信息", "平静", "未知态")) {
            compose.onNodeWithText(detail).assertExists()
        }
    }

    @Test
    fun agentProcessBubbleCoversEmptyTraceCallsAndReasoningBranches() {
        val reasoning = "r".repeat(300)
        val trace = RunTrace(
            runId = "run-1",
            stage = "analyzing",
            done = 1,
            total = 2,
            title = "甲",
            calls = listOf(
                CallTrace(
                    id = 1,
                    model = "m1",
                    stage = "",
                    elapsedMs = 100,
                    tokens = null,
                    ok = true,
                ),
                CallTrace(
                    id = 2,
                    model = "m2",
                    stage = "review",
                    elapsedMs = 200,
                    tokens = 30,
                    ok = false,
                    code = "E500",
                    attempts = 2,
                    reasoning = reasoning,
                ),
            ),
        )
        val progress = AgentProgress(
            phase = "analyzing",
            done = 1,
            total = 2,
            title = "甲",
            trace = trace,
        )
        compose.setContent {
            DataInsightTheme {
                Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    AgentProcessBubble(AgentProgress(phase = "agent", trace = RunTrace(runId = "empty")))
                    AgentProcessBubble(progress)
                    AgentProcessBubble(
                        AgentProgress(
                            phase = "tool",
                            trace = RunTrace(
                                runId = "run-2",
                                calls = listOf(CallTrace(id = 1, model = "m3", ok = true, tokens = 5)),
                            ),
                        ),
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("智能体执行").assertExists()
        compose.onNodeWithText("正在分析 · 第 1/2 章：甲").assertExists()
        compose.onNodeWithText(trace.summaryLine()).assertExists()
        compose.onAllNodesWithText("展开分析过程").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("调用 2 次 · 重试 1 · 已记录 30 tokens").assertExists()
        compose.onNodeWithText("模型调用 · m1 · 100ms · ? tokens").assertExists()
        compose.onNodeWithText("review · m2 · 200ms · 30 tokens · 失败 E500").assertExists()
        compose.onNodeWithText("推理摘录（默认折叠）").assertExists()
        compose.onNodeWithText(reasoning.take(240) + "…").assertExists()
        compose.onNodeWithText("展开全部推理（300 字）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("推理全文（300 字）").assertExists()
        compose.onNodeWithText("收起推理").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("推理摘录（默认折叠）").assertExists()
        compose.onAllNodesWithText("收起分析过程").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("展开分析过程").onFirst().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("展开分析过程").onLast().performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("该通道未返回推理内容").assertExists()
    }

    @Test
    fun modelPickerCoversReadyUnreadyDialogAndActions() {
        val choices = listOf(
            ModelOption("rule", ModelSources.RULE_LABEL, "本机", null, "确定性", true, null),
            ModelOption("openai:key1", "qwen-ready", "服务商 API", Channel.OPENAI, "detail", true, null),
            ModelOption("studio:auto", "自动（由站点决定）", "Studio", Channel.STUDIO, "内置兜底清单", false, "还没登录 Step Studio"),
            ModelOption("amoo", "手机系统助手 AMOO", "AMOO", Channel.AMOO, "屏幕", false, null),
        )
        val selected = mutableListOf<String>()
        var openSettings = 0
        compose.setContent {
            DataInsightTheme {
                ModelPicker(
                    choices = choices,
                    selectedId = "openai:key1",
                    onSelect = { selected += it },
                    onOpenSettings = { openSettings += 1 },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("qwen-ready").assertExists()
        compose.onNodeWithText("服务商 API · 就绪").assertExists()
        compose.onNodeWithText("qwen-ready").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertExists()
        compose.onNodeWithText("未就绪（不计入可选模型）").assertExists()
        compose.onNodeWithText("自动（由站点决定）：还没登录 Step Studio").assertExists()
        compose.onNodeWithText("手机系统助手 AMOO：原因没读到").assertExists()
        compose.onNodeWithContentDescription("当前选中").assertExists()
        compose.onNodeWithText(ModelSources.RULE_LABEL).performClick()
        compose.waitForIdle()
        assertEquals(listOf("rule"), selected)
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertDoesNotExist()

        compose.onNodeWithText("qwen-ready").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("去设置接入模型").performClick()
        compose.waitForIdle()
        assertEquals(1, openSettings)
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertDoesNotExist()

        compose.onNodeWithText("qwen-ready").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("关闭").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("选模型（这一轮由谁写报告）").assertDoesNotExist()
    }

    @Test
    fun modelPickerCoversNullSelectionAndEmptyConfiguredSources() {
        var openSettings = 0
        val choices = listOf(
            ModelOption("rule", ModelSources.RULE_LABEL, "本机", null, "确定性", true, null),
        )
        compose.setContent {
            DataInsightTheme {
                ModelPicker(
                    choices = choices,
                    selectedId = "missing",
                    onSelect = {},
                    onOpenSettings = { openSettings += 1 },
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText(ModelSources.RULE_LABEL).assertExists()
        compose.onNodeWithText("还没选：不用模型也能出报告").assertExists()
        compose.onNodeWithText(
            "还没配好任何模型来源。可以先用「不使用 AI 模型」出报告；要用真模型，去设置页「模型接入」存一把 API Key、登录 Step Studio，或打开 AMOO——三者可以同时配好。",
        ).assertExists()
        compose.onNodeWithText("去设置接入模型").performClick()
        compose.waitForIdle()
        assertEquals(1, openSettings)
    }

    @Test
    fun modelPickerCoversBlockedSelectedWithReasonAndFallbackReason() {
        val withReason = listOf(
            ModelOption("studio:auto", "自动（由站点决定）", "Studio", Channel.STUDIO, "内置", false, "还没登录 Step Studio"),
        )
        val noReason = listOf(
            ModelOption("openai:key2", "qwen-blocked", "服务商 API", Channel.OPENAI, "detail", false, null),
        )
        compose.setContent {
            DataInsightTheme {
                Column {
                    ModelPicker(
                        choices = withReason,
                        selectedId = "studio:auto",
                        onSelect = { _ -> },
                        onOpenSettings = {},
                    )
                    ModelPicker(
                        choices = noReason,
                        selectedId = "openai:key2",
                        onSelect = { _ -> },
                        onOpenSettings = {},
                    )
                }
            }
        }
        compose.waitForIdle()
        compose.onAllNodesWithText("未就绪").assertCountEquals(2)
        compose.onAllNodesWithText("还没登录 Step Studio").onFirst().assertExists()
        compose.onNodeWithText("Studio · 未就绪").assertExists()
        compose.onNodeWithText("还没登录 Step Studio").assertExists()
        compose.onNodeWithText("这一枚还没就绪，原因没读到").assertExists()
    }

    @Test
    fun modelsScreenStartsOnStudioTabShowsErrorAndSwitchesBackToAccess() {
        var openAccess = 0
        val state = AppUiState(
            studio = StudioStatus(
                enabled = false,
                ready = false,
                mode = "sms",
                model = "",
                source = "",
                savedAt = 0L,
                verifiedStudio = null,
                configProblem = "",
                sessionProblem = "",
                canPersist = true,
            ),
            studioError = "Studio 读取失败",
        )
        compose.setContent {
            DataInsightTheme {
                ModelsScreen(
                    state = state,
                    settings = SettingsActions(onOpenAccess = { openAccess += 1 }),
                    initialTab = 1,
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("Studio 读取失败").assertExists()
        compose.onNodeWithText("接入").performClick()
        compose.waitForIdle()
        assertEquals(1, openAccess)
        compose.onNodeWithText("模型接入").assertExists()
        compose.onNodeWithText("还没接入 AI 模型", substring = true).assertExists()
        compose.onNodeWithText("Step Studio").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("Studio 读取失败").assertExists()
    }

    // ============================================================ DsSections / DsUi

    @Test
    fun dsHead1NonCompactWithDatasetsHistoryNoticeAndBatchToggle() {
        var openReports = 0
        var openSessions = 0
        val actions = datasetsActions(
            onOpenReports = { openReports += 1 },
            onOpenSessions = { openSessions += 1 },
        )
        val state = AppUiState(
            datasets = listOf(dataset("ds-1", "记录1")),
            reportHistory = listOf(ArchivedReport("r1", 0L, "旧报告", "本机 · 01-01 00:00", "#")),
            sessionCache = listOf(SessionSummary("s1", "a1", "ds-1", "会话一", 0L, 0L, false, "r1", 2)),
            datasetQuery = "销售",
        )
        val holder = renderDs({ state }, actions, head1 = true, compactHeight = false)
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.onNodeWithText("报告历史（1 份）").performClick()
        compose.waitForIdle()
        assertEquals(1, openReports)
        compose.onNodeWithText("会话历史（1 条）").performClick()
        compose.waitForIdle()
        assertEquals(1, openSessions)
        compose.onNodeWithText("销售").assertExists()
        compose.onNodeWithText("批量选择").performClick()
        compose.waitForIdle()
        compose.runOnIdle {
            assertTrue(ui.batchSelectState.value)
            ui.selectedDatasetIds.value = setOf("ds-1")
            ui.batchDeleteConfirmState.value = true
        }
        compose.onNodeWithText("取消批量").performClick()
        compose.waitForIdle()
        compose.runOnIdle {
            assertTrue(!ui.batchSelectState.value)
            assertTrue(ui.selectedDatasetIds.value.isEmpty())
            assertTrue(!ui.batchDeleteConfirmState.value)
            ui.sessionNoticeState.value = "这段会话的数据已不在本机"
        }
        compose.waitForIdle()
        compose.onNodeWithText("这段会话的数据已不在本机").assertExists()
    }

    @Test
    fun dsHead1CompactShowsSearchAndHistoryEntries() {
        val state = AppUiState(
            datasets = listOf(dataset("ds-1", "记录1")),
            reportHistory = listOf(ArchivedReport("r1", 0L, "旧报告", "本机", "#")),
            sessionCache = listOf(SessionSummary("s1", "a1", "ds-1", "会话一", 0L, 0L, false, "r1", 2)),
        )
        renderDs({ state }, datasetsActions(), head1 = true, compactHeight = true)
        compose.waitForIdle()
        compose.onAllNodes(hasSetTextAction()).onFirst().assertExists()
        compose.onNodeWithText("报告历史（1 份）").assertExists()
        compose.onNodeWithText("会话历史（1 条）").assertExists()
        compose.onNodeWithText("批量选择").assertExists()
    }

    @Test
    fun dsHead1NonCompactEmptyStateHidesSearchAndHistory() {
        val state = AppUiState(
            sessionCache = listOf(SessionSummary("s1", "a1", "ds-1", "空会话", 0L, 0L, false, null, 0)),
        )
        renderDs({ state }, datasetsActions(), head1 = true, compactHeight = false)
        compose.waitForIdle()
        compose.onAllNodesWithText("批量选择").assertCountEquals(0)
        compose.onAllNodesWithText("报告历史", substring = true).assertCountEquals(0)
        compose.onAllNodesWithText("会话历史", substring = true).assertCountEquals(0)
        compose.onAllNodes(hasSetTextAction()).assertCountEquals(0)
    }

    @Test
    fun dsHead2RendersLoadingErrorEmptySampleAndProblems() {
        val state = mutableStateOf(AppUiState(datasetsLoading = true))
        val searches = mutableListOf<String>()
        var sampleAnalyzes = 0
        val actions = datasetsActions(
            onSearch = { searches += it },
            onSampleAnalyze = { sampleAnalyzes += 1 },
        )
        val holder = renderDs({ state.value }, actions, head2 = true)
        compose.waitForIdle()
        compose.onNodeWithText("正在读取本机数据集…").assertExists()

        compose.runOnIdle { state.value = AppUiState(datasetsError = "磁盘读失败", datasetQuery = "销售") }
        compose.waitForIdle()
        compose.onNodeWithText("数据集清单暂时读不出").assertExists()
        compose.onNodeWithText("磁盘读失败").assertExists()
        compose.onNodeWithText("重试读取").performClick()
        compose.waitForIdle()
        assertEquals(listOf("销售"), searches)

        compose.runOnIdle {
            state.value = AppUiState(
                sampleImporting = true,
                dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集")),
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机还没有数据集").assertExists()
        compose.onNodeWithText("正在导入样例并分析…").assertExists()
        compose.onNodeWithText("有 1 件记录读不出或不安全", substring = true).assertExists()
        compose.onNodeWithText("bad.json：损坏的数据集").assertExists()
        compose.onNodeWithText("清掉这一件").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertEquals("bad.json", holder.ui!!.clearTargetState.value) }

        compose.runOnIdle { state.value = AppUiState(sampleImporting = false) }
        compose.waitForIdle()
        compose.onNodeWithText("导入样例并立即分析").performClick()
        compose.waitForIdle()
        assertEquals(1, sampleAnalyzes)
    }

    @Test
    fun dsList1List2List3RenderAndDismissRunError() {
        var dismissRunError = 0
        val state = AppUiState(
            datasets = listOf(dataset("ds-1", "记录1")),
            datasetMigrationNote = "旧库迁移说明",
            runError = "引擎执行失败",
        )
        renderDs(
            { state },
            datasetsActions(onDismissRunError = { dismissRunError += 1 }),
            list1 = true,
            list2 = true,
            list3 = true,
            compactHeight = false,
        )
        compose.waitForIdle()
        compose.onNodeWithText("共 1 份 · 落在本机应用私有目录，换机不会跟着走").assertExists()
        scrollLazyTo("旧库迁移说明")
        compose.onNodeWithText("旧库迁移说明").assertExists()
        scrollLazyTo("上一次执行失败：引擎执行失败")
        compose.onNodeWithText("上一次执行失败：引擎执行失败").assertExists()
        scrollLazyTo("知道了")
        compose.onNodeWithText("知道了").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissRunError)
    }

    @Test
    fun dsList4AndContentFilterCoverAllKindsAndCardClick() {
        val table = DatasetSummary("ds-t", "表格记录", 10, 3, 0L, false, format = "csv", tableCount = 1)
        val prose = DatasetSummary("ds-p", "正文记录", 0, 0, 0L, false, format = "docx", proseChars = 100)
        val mixed = DatasetSummary("ds-m", "混合记录", 5, 2, 0L, false, format = "docx", proseChars = 50, tableCount = 1)
        val state = AppUiState(datasets = listOf(table, prose, mixed))
        val handed = mutableListOf<String>()
        val holder = renderDs(
            { state },
            datasetsActions(onHandToAgent = { handed += it }),
            filter = true,
            list4 = true,
            compactHeight = false,
        )
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.onNodeWithText("全部").assertIsSelected()
        compose.onNodeWithText("表格记录").assertExists()
        compose.onNodeWithText("正文记录").assertExists()
        scrollLazyTo("混合记录")
        compose.onNodeWithText("混合记录").assertExists()

        scrollLazyTo("表格")
        compose.onNodeWithText("表格").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("表格记录").assertExists()
        compose.onNodeWithText("正文记录").assertDoesNotExist()
        compose.onNodeWithText("混合记录").assertDoesNotExist()

        compose.onNodeWithText("正文").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("正文记录").assertExists()
        compose.onNodeWithText("表格记录").assertDoesNotExist()

        compose.onNodeWithText("混合材料").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("混合记录").assertExists()
        compose.onNodeWithText("正文记录").assertDoesNotExist()

        compose.onNodeWithText("全部").performClick()
        compose.waitForIdle()
        scrollLazyTo("表格记录")
        compose.runOnIdle { ui.chatSessionIdState.value = "old-session" }
        compose.onNodeWithText("表格记录").performClick()
        compose.waitForIdle()
        compose.runOnIdle {
            assertEquals(listOf("ds-t"), handed)
            assertEquals("ds-t", ui.chatTargetState.value)
            assertTrue(ui.chatSessionIdState.value == null)
        }
    }

    @Test
    fun dsTailAndBottomRenderSearchHitsNoticesErrorsAndCallbacks() {
        val state = mutableStateOf(
            AppUiState(
                datasets = listOf(dataset("ds-1", "记录1")),
                datasetQuery = "销售",
                reportHistory = listOf(ArchivedReport("r1", 0L, "销售报告", "副标题", "#")),
                sessionCache = listOf(SessionSummary("s-1", "a1", "ds-1", "销售会话", 0L, 0L, false, "rep", 2)),
                fileImportNotice = "导入成功回执",
                fileImportError = "文件坏了",
                exportFileError = "磁盘满",
                sampleImportError = "样例没走完",
            ),
        )
        var openReports = 0
        var openSessions = 0
        var dismissFileNotice = 0
        var dismissSample = 0
        var sampleAnalyze = 0
        val actions = datasetsActions(
            onOpenReports = { openReports += 1 },
            onOpenSessions = { openSessions += 1 },
            onDismissFileImportNotice = { dismissFileNotice += 1 },
            onDismissSampleImportError = { dismissSample += 1 },
            onSampleAnalyze = { sampleAnalyze += 1 },
        )
        val holder = renderDs(
            { state.value },
            actions,
            tail = true,
            bottom = true,
            compactHeight = true,
        )
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.runOnIdle {
            ui.batchSelectState.value = true
            ui.selectedDatasetIds.value = setOf("ds-1")
        }
        compose.waitForIdle()
        scrollLazyTo("删除所选（1）")
        compose.onNodeWithText("删除所选（1）").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.batchDeleteConfirmState.value) }

        scrollLazyTo("报告历史（匹配 1 份）")
        compose.onNodeWithText("报告历史（匹配 1 份）").assertExists()
        scrollLazyTo("销售报告")
        compose.onNodeWithText("销售报告").performClick()
        compose.waitForIdle()
        assertEquals(1, openReports)
        scrollLazyTo("会话历史（匹配 1 条）")
        compose.onNodeWithText("会话历史（匹配 1 条）").assertExists()
        scrollLazyTo("销售会话")
        compose.onNodeWithText("销售会话").performClick()
        compose.waitForIdle()
        assertEquals(1, openSessions)

        scrollLazyTo("导入成功回执")
        compose.onNodeWithText("导入成功回执").assertExists()
        scrollLazyTo("文件导入失败：文件坏了")
        compose.onNodeWithText("文件导入失败：文件坏了").assertExists()
        scrollLazyTo("导出失败：磁盘满")
        compose.onNodeWithText("导出失败：磁盘满").assertExists()
        scrollLazyTo("知道了")
        compose.onAllNodesWithText("知道了").onFirst().performClick()
        compose.waitForIdle()
        scrollLazyTo("知道了")
        compose.onAllNodesWithText("知道了").onFirst().performClick()
        compose.waitForIdle()

        scrollLazyTo("样例一键动线没走完：样例没走完")
        compose.onNodeWithText("样例一键动线没走完：样例没走完").assertExists()
        compose.onNodeWithText("重试").performClick()
        compose.waitForIdle()
        assertEquals(1, sampleAnalyze)
        compose.onNodeWithText("先忽略，稍后手动导入").performClick()
        compose.waitForIdle()
        scrollLazyTo("共 1 份 · 落在本机应用私有目录，换机不会跟着走")
        compose.onNodeWithText("共 1 份 · 落在本机应用私有目录，换机不会跟着走").assertExists()
    }

    @Test
    fun dsTailStaysSilentWhenQueryBlankNoHitsNoNotices() {
        val state = AppUiState(
            datasets = listOf(dataset("ds-1", "记录1")),
            datasetQuery = "   ",
        )
        renderDs({ state }, datasetsActions(), tail = true)
        compose.waitForIdle()
        compose.onAllNodesWithText("报告历史（匹配", substring = true).assertCountEquals(0)
        compose.onAllNodesWithText("会话历史（匹配", substring = true).assertCountEquals(0)
        compose.onAllNodesWithText("删除所选", substring = true).assertCountEquals(0)
        compose.onAllNodesWithText("导入失败", substring = true).assertCountEquals(0)
        compose.onAllNodesWithText("导出失败", substring = true).assertCountEquals(0)
        compose.onAllNodesWithText("知道了").assertCountEquals(0)
    }

    @Test
    fun dsImportBlockAndOcrBlockCoverChipsBusyErrorsAndNotices() {
        val holder = renderDs(
            { AppUiState(ocrNotice = "识别完成 2 行", ocrError = "模型缺失") },
            datasetsActions(),
            importBlock = true,
            compactHeight = false,
        )
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.onNodeWithText("导入文件").assertExists()
        compose.onNodeWithText("粘贴数据或文字").assertExists()
        compose.onNodeWithText("图片识别（先预览再导入）").assertExists()
        compose.onNodeWithText("中文").assertIsSelected()
        compose.onNodeWithText("英文 / 数字").assertIsNotSelected()
        compose.onNodeWithText("英文 / 数字").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(!ui.ocrChineseState.value) }
        compose.onNodeWithText("中文").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.ocrChineseState.value) }
        compose.onNodeWithText("粘贴数据或文字").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.importOpenState.value) }
        compose.onNodeWithText("图片识别失败：模型缺失").assertExists()
        compose.onNodeWithText("识别完成 2 行").assertExists()
        compose.runOnIdle { ui.clipboardNoticeState.value = "已读取剪贴板" }
        compose.waitForIdle()
        compose.onNodeWithText("已读取剪贴板").assertExists()
    }

    @Test
    fun dsImportBlockCompactAndBusyStates() {
        val holder = renderDs(
            { AppUiState(fileImporting = true, ocrBusy = true) },
            datasetsActions(),
            importBlock = true,
            compactHeight = true,
        )
        compose.waitForIdle()
        compose.onNodeWithText("正在导入文件…").assertExists()
        compose.onNodeWithText("粘贴数据或文字").assertExists()
        compose.onNodeWithText("正在识别这张图…").assertExists()
        val ui = holder.ui!!
        compose.onNodeWithText("英文 / 数字").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.ocrChineseState.value) }
    }

    @Test
    fun dsDataOverviewAndContentFilterCallbacks() {
        var selected: DatasetContentKind? = DatasetContentKind.TABLE
        val datasets = listOf(
            DatasetSummary(
                "ds-1", "表格", 10, 3, 0L, false,
                tableCount = 2, imageCount = 4, ocrImageCount = 2,
            ),
            DatasetSummary("ds-2", "正文", 0, 0, 0L, false, proseChars = 100),
        )
        val state = AppUiState(
            datasets = datasets,
            dataProblems = listOf(DatasetProblem("bad.json", "坏了")),
            sandboxUsed = 2,
            sandboxCapacity = 10,
        )
        compose.setContent {
            DataInsightTheme {
                Column {
                    DsDataOverview(state)
                    DsContentFilter(selected) { selected = it }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机数据概况").assertExists()
        compose.onNodeWithText("2 份材料").assertExists()
        compose.onNodeWithText("表格张数").assertExists()
        compose.onNodeWithText("图片张数").assertExists()
        compose.onNodeWithText("正文/OCR 字").assertExists()
        compose.onNodeWithText("异常记录").assertExists()
        compose.onNodeWithText(StorageRows.collapsedHint(2, 10, 1)).assertExists()
        compose.onNodeWithText("表格").assertIsSelected()
        compose.onNodeWithText("正文").performClick()
        compose.waitForIdle()
        assertEquals(DatasetContentKind.PROSE, selected)
        compose.onNodeWithText("混合材料").performClick()
        compose.waitForIdle()
        assertEquals(DatasetContentKind.MIXED, selected)
        compose.onNodeWithText("全部").performClick()
        compose.waitForIdle()
        assertTrue(selected == null)
        compose.onNodeWithText("表格").performClick()
        compose.waitForIdle()
        assertEquals(DatasetContentKind.TABLE, selected)
    }

    @Test
    fun dsDialogsExportDeleteClearAndOcrPreviewBranches() {
        val state = mutableStateOf(
            AppUiState(dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集"))),
        )
        val exports = mutableListOf<Pair<String, ExportFormat>>()
        val deleted = mutableListOf<String>()
        val deletedProblems = mutableListOf<String>()
        val ocrCalls = mutableListOf<String>()
        val ocr = OcrActions(
            recognize = { _, _ -> },
            onCell = { _, _, _ -> ocrCalls += "cell" },
            onHeader = { _, _ -> ocrCalls += "header" },
            onAddRow = { ocrCalls += "addRow" },
            onRemoveRow = { ocrCalls += "removeRow:$it" },
            onConfirm = { ocrCalls += "confirm" },
            onDismiss = { ocrCalls += "dismiss" },
        )
        val actions = datasetsActions(
            onExport = { id, format -> exports += id to format },
            onDelete = { deleted += it },
            onDeleteProblem = { deletedProblems += it },
            ocr = ocr,
        )
        val holder = renderDs({ state.value }, actions, dialogs = true)
        compose.waitForIdle()
        val ui = holder.ui!!
        val ds = DatasetSummary("ds-9", "销售表", 10, 3, 0L, false)
        compose.runOnIdle { ui.exportTargetState.value = ds }
        compose.waitForIdle()
        compose.onNodeWithText("导出「销售表」").assertExists()
        compose.onNodeWithText("CSV（.csv）").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds-9" to ExportFormat.CSV), exports)
        compose.runOnIdle { assertTrue(ui.exportTargetState.value == null) }

        compose.runOnIdle { ui.exportTargetState.value = DatasetSummary("ds-blank", "", 1, 1, 0L, false) }
        compose.waitForIdle()
        compose.onNodeWithText("导出「ds-blank」").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.exportTargetState.value == null) }

        compose.runOnIdle { ui.deleteTargetState.value = ds }
        compose.waitForIdle()
        compose.onNodeWithText("删除这份数据集？").assertExists()
        compose.onNodeWithText(DestructiveWording.deleteDataset("销售表", "ds-9")).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.deleteTargetState.value == null) }
        compose.runOnIdle { ui.deleteTargetState.value = ds }
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ds-9"), deleted)

        compose.runOnIdle { ui.clearTargetState.value = "bad.json" }
        compose.waitForIdle()
        compose.onNodeWithText("清掉这一件读不出的记录？").assertExists()
        compose.onNodeWithText(DestructiveWording.clearProblemRecord("bad.json", "损坏的数据集")).assertExists()
        compose.onNodeWithText("确认清掉").performClick()
        compose.waitForIdle()
        assertEquals(listOf("bad.json"), deletedProblems)
        compose.runOnIdle { ui.clearTargetState.value = "bad.json" }
        compose.waitForIdle()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.runOnIdle { assertTrue(ui.clearTargetState.value == null) }

        val preview = OcrPreview(
            header = listOf("门店", "销售额"),
            rows = listOf(listOf("东店", "1200")),
            uncertain = listOf(listOf(true, false)),
            source = "图片",
            notes = listOf("备注一"),
            rawText = "东店 1200",
        )
        compose.runOnIdle { state.value = state.value.copy(ocrPreview = preview) }
        compose.waitForIdle()
        compose.onNodeWithText("识别结果预览").assertExists()
        compose.onNodeWithText("来源 图片 · 2 列 × 1 行 · 1 格未确认").assertExists()
        compose.onNodeWithText("备注一").assertExists()
        compose.onNodeWithText("仍按现在的内容导入").assertExists()
        compose.onNodeWithText("补一行").performClick()
        compose.onNodeWithText("删行").performClick()
        compose.onNodeWithText("仍按现在的内容导入").performClick()
        compose.onNodeWithText("放弃这张图").performClick()
        compose.waitForIdle()

        val cleanPreview = preview.copy(
            uncertain = listOf(listOf(false, false)),
            rawText = "",
        )
        compose.runOnIdle { state.value = state.value.copy(ocrPreview = cleanPreview) }
        compose.waitForIdle()
        compose.onNodeWithText("来源 图片 · 2 列 × 1 行 · 没有未确认的格").assertExists()
        compose.onNodeWithText("作为表格导入").performClick()
        compose.waitForIdle()
    }

    @Test
    fun dsDialogsClearProblemWithoutMatchingProblemUsesUnknownWording() {
        val holder = renderDs({ AppUiState() }, datasetsActions(), dialogs = true)
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.runOnIdle { ui.clearTargetState.value = "missing" }
        compose.waitForIdle()
        compose.onNodeWithText("清掉这一件读不出的记录？").assertExists()
        compose.onNodeWithText(DestructiveWording.clearProblemRecord(null, null)).assertExists()
    }

    @Test
    fun dsEntryDialogsBatchDeleteAndImportCallbacks() {
        val deleted = mutableListOf<String>()
        val imported = mutableListOf<Pair<String, String>>()
        val holder = renderDs(
            { AppUiState() },
            datasetsActions(
                onDelete = { deleted += it },
                onImport = { name, csv -> imported += name to csv },
            ),
            entryDialogs = true,
        )
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.runOnIdle {
            ui.batchSelectState.value = true
            ui.selectedDatasetIds.value = setOf("ds-1", "ds-2")
            ui.batchDeleteConfirmState.value = true
        }
        compose.waitForIdle()
        compose.onNodeWithText("删除所选 2 份数据？").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.runOnIdle {
            assertTrue(!ui.batchDeleteConfirmState.value)
            assertTrue(deleted.isEmpty())
            ui.batchDeleteConfirmState.value = true
        }
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(setOf("ds-1", "ds-2"), deleted.toSet())
        compose.runOnIdle {
            assertTrue(!ui.batchSelectState.value)
            assertTrue(ui.selectedDatasetIds.value.isEmpty())
            ui.importOpenState.value = true
        }
        compose.waitForIdle()
        compose.onNodeWithText("粘贴数据或文字").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.runOnIdle {
            assertTrue(!ui.importOpenState.value)
            ui.importOpenState.value = true
        }
        compose.waitForIdle()
        compose.onNode(hasText("数据或文字（表格第一行为表头；正文可空行分段）") and hasSetTextAction())
            .performTextInput("门店,销售额\n东店,1200")
        compose.waitForIdle()
        compose.onNodeWithText("导入").performClick()
        compose.waitForIdle()
        assertEquals(1, imported.size)
        assertEquals("", imported.single().first)
        assertTrue(imported.single().second.contains("东店,1200"))
        compose.runOnIdle { assertTrue(!ui.importOpenState.value) }
    }

    @Test
    fun rememberDsUiInvalidOpenChatShowsNoticeAndReportsRecordPageChange() {
        val recordChanges = mutableListOf<Boolean>()
        var consumed = 0
        val holder = renderDs(
            { AppUiState(datasets = listOf(dataset("ds-1", "记录1"))) },
            datasetsActions(onRecordPageChange = { recordChanges += it }),
            head1 = true,
            openChat = PendingChatOpen("missing-id", "sess-1"),
            onConsumeOpenChat = { consumed += 1 },
        )
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.runOnIdle {
            assertEquals(1, consumed)
            assertEquals(
                "这段会话的数据已不在本机（missing-id）：记录与报告还在归档里，但不能在这条聊天里继续。",
                ui.sessionNoticeState.value,
            )
            assertTrue(ui.chatTargetState.value == null)
            assertTrue(recordChanges.isNotEmpty() && recordChanges.last() == false)
        }
        compose.waitForIdle()
        compose.onNodeWithText("这段会话的数据已不在本机（missing-id）：记录与报告还在归档里，但不能在这条聊天里继续。")
            .assertExists()
    }

    @Test
    fun rememberDsUiValidOpenChatAndSampleImportOpenChatAndSyncQuery() {
        val recordChanges = mutableListOf<Boolean>()
        var consumed = 0
        val state = mutableStateOf(
            AppUiState(
                datasets = listOf(dataset("ds-1", "记录1")),
                selectedDatasetId = "ds-1",
                datasetQuery = "初始查询",
                sampleImportSucceeded = true,
            ),
        )
        val holder = renderDs(
            { state.value },
            datasetsActions(
                onSampleImported = { true },
                onRecordPageChange = { recordChanges += it },
            ),
            openChat = PendingChatOpen("ds-1", "sess-9"),
            onConsumeOpenChat = { consumed += 1 },
        )
        compose.waitForIdle()
        val ui = holder.ui!!
        compose.runOnIdle {
            assertEquals(1, consumed)
            assertEquals("ds-1", ui.chatTargetState.value)
            assertEquals("sess-9", ui.chatSessionIdState.value)
            assertEquals("", ui.sessionNoticeState.value)
            assertEquals("初始查询", ui.queryState.value)
            assertTrue(recordChanges.isNotEmpty() && recordChanges.last())
        }
        compose.runOnIdle {
            state.value = AppUiState(
                datasets = listOf(dataset("ds-1", "记录1")),
                selectedDatasetId = "ds-1",
                datasetQuery = "新查询",
            )
        }
        compose.waitForIdle()
        compose.runOnIdle { assertEquals("新查询", ui.queryState.value) }
    }
}
