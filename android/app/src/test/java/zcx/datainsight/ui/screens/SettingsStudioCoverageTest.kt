package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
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
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import zcx.datainsight.LocalModelChoice
import zcx.datainsight.copy
import zcx.datainsight.platform.CatalogOrigin
import zcx.datainsight.platform.DeclaredCapability
import zcx.datainsight.platform.DestructiveWording
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.InProcessCatalog
import zcx.datainsight.platform.OcrImages
import zcx.datainsight.platform.StudioModel
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.ThemeMode
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.LocalModelStatus
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.agent.ModelRoutes
import zcx.datainsight.platform.agent.ProviderCatalog
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.ui.DataInsightTheme
import zcx.datainsight.ui.LocalAppWindowSize
import zcx.datainsight.ui.Tone
import zcx.datainsight.ui.appWindowSizeOf

/**
 * Q-3 分支覆盖率补测：SettingsScreen.kt（含 ModelAccessCard 及其二级面板）与 StudioScreen.kt
 * 的状态铺开与关键可点交互（非截图；只断言文案 / 回调 / 启用态）。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsStudioCoverageTest {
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

    private fun studioStatus(
        enabled: Boolean = false,
        ready: Boolean = false,
        canPersist: Boolean = true,
        problem: String = "",
        verified: Boolean? = null,
        model: String = if (ready) "step-5" else "",
        source: String = if (ready) "sms" else "",
        savedAt: Long = if (ready) 1L else 0L,
    ) = StudioStatus(
        enabled = enabled,
        ready = ready,
        mode = "sms",
        model = model,
        source = source,
        savedAt = savedAt,
        verifiedStudio = verified,
        configProblem = problem,
        sessionProblem = "",
        canPersist = canPersist,
    )

    private fun localState(
        ready: Boolean = false,
        loaded: Boolean = false,
        status: LocalModelStatus? = null,
        busy: Boolean = false,
        progress: String = "",
        error: String? = null,
        models: List<LocalModelChoice> = emptyList(),
        selectedId: String = "",
    ) = AppUiState(
        localModelReady = ready,
        localModelLoaded = loaded,
        localModelStatus = status,
        localModelBusy = busy,
        localModelProgress = progress,
        localModelError = error,
        localModels = models,
        selectedLocalModelId = selectedId,
    )

    // ------------------------------------------------------------ SettingsScreen

    @Test
    fun 设置页窄屏空态存储与能力目录可折叠展开() {
        compose.setContent { DataInsightTheme { SettingsScreen(state = AppUiState()) } }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("存储"))
        compose.onNodeWithText("数据集落在本机私有目录 · 份数还没数过").assertExists()
        compose.onNodeWithText("存储").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("还没数过（不是零份）").assertExists()
        compose.onNodeWithText("存储").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("数据集落在本机私有目录 · 份数还没数过").assertExists()

        list.performScrollToNode(hasText("能力目录（只读）"))
        compose.onNodeWithText("条数未知").assertExists()
        compose.onNodeWithText("能力目录（只读）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("还没读到能力目录（来路未知，条数不说）。").assertExists()
        compose.onNodeWithText("能力目录（只读）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("条数未知").assertExists()
    }

    @Test
    fun 设置页有数据存储默认展开与能力只读清单及诊断禁用() {
        val state = AppUiState(
            catalogOrigin = CatalogOrigin.IN_PROCESS,
            declaredCapabilities = listOf(DeclaredCapability("report", "agent-report", "生成本机分析报告")),
            dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集")),
            sandboxUsed = 3,
            sandboxCapacity = 20,
            sandboxDir = "/data/sandbox",
            diagnosing = true,
        )
        compose.setContent { DataInsightTheme { SettingsScreen(state = state) } }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("存储"))
        compose.onNodeWithText("/data/sandbox").assertExists()
        compose.onNodeWithText("3 / 20").assertExists()
        compose.onNodeWithText("1 件（清单里不计为数据集，导入会被拒绝并点名）").assertExists()
        compose.onNodeWithText("存储").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("数据集落在本机私有目录 · 已用 3 / 20 份 · 1 件读不出").assertExists()

        list.performScrollToNode(hasText("本机能力清单（只读）"))
        compose.onNodeWithText("共 1 条声明 · 落位与风险级这一路不声明").assertExists()
        compose.onNodeWithText("本机能力清单（只读）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("report（agent-report）").assertExists()
        compose.onNodeWithText(InProcessCatalog.READ_ONLY_NOTE).assertExists()
        compose.onNodeWithText("本机能力清单（只读）").performClick()
        compose.waitForIdle()

        list.performScrollToNode(hasText("诊断包与识别原图"))
        compose.onNodeWithText("正在脱敏打包…").assertIsNotEnabled()
    }

    @Test
    fun 设置页诊断卡导出回执清除原图确认与白名单展开() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val expectedClear = DestructiveWording.clearImages(OcrImages.list(app).size)
        val report = DiagnosticsReport(
            file = "diag-file.zip",
            name = "",
            bytes = 512L,
            entries = 2,
            notes = listOf("note-one"),
            redacted = false,
            secretsRedacted = 0,
            pruned = 0,
        )
        val state = AppUiState(
            diagnosing = false,
            diagnostics = report,
            diagnosticsError = "诊断包导出失败",
        )
        var exported = 0
        var dismissed = 0
        var cleared = 0
        compose.setContent {
            DataInsightTheme {
                SettingsScreen(
                    state = state,
                    actions = SettingsActions(
                        onExportDiagnostics = { exported++ },
                        onDismissDiagnostics = { dismissed++ },
                        onClearOcrImages = { cleared++ },
                    ),
                )
            }
        }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("诊断包与识别原图"))
        compose.onNodeWithText("导出诊断包").assertIsEnabled().performClick()
        compose.waitForIdle()
        assertEquals(1, exported)
        compose.onNodeWithText("诊断包导出失败").assertExists()
        compose.onNodeWithText("diag-file.zip").assertExists()
        compose.onNodeWithText("512 B").assertExists()
        compose.onNodeWithText("2 项").assertExists()
        compose.onNodeWithText("未标注已脱敏（不要转发这份包）").assertExists()
        compose.onNodeWithText("未触发上限").assertExists()
        compose.onNodeWithText("· note-one").assertExists()
        list.performScrollToNode(hasText("收起回执"))
        compose.onNodeWithText("收起回执").performClick()
        compose.waitForIdle()
        assertEquals(1, dismissed)

        list.performScrollToNode(hasText("清除识别原图"))
        compose.onNodeWithText("清除识别原图").performClick()
        compose.waitForIdle()
        compose.onNodeWithText(expectedClear).assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("清除识别原图").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认清除").performClick()
        compose.waitForIdle()
        assertEquals(1, cleared)

        list.performScrollToNode(hasText("诊断包里到底有什么（白名单）"))
        compose.onNodeWithText("诊断包里到底有什么（白名单）").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("白名单：README、manifest", substring = true).assertExists()
        compose.onNodeWithText("收起诊断包白名单").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("诊断包里到底有什么（白名单）").assertExists()
    }

    @Test
    fun 设置页备份导出失败显示错误并二次成功清空错误及恢复入口() {
        var passphrase = ""
        var attempts = 0
        compose.setContent {
            DataInsightTheme {
                SettingsScreen(
                    state = AppUiState(),
                    actions = SettingsActions(
                        onBuildBackup = { pass, done ->
                            passphrase = pass
                            attempts += 1
                            if (attempts == 1) done(null, "备份生成失败：磁盘已满") else done("{\"version\":1}", null)
                        },
                        onRestoreBackup = { _, _, done -> done(null, "未接线") },
                    ),
                )
            }
        }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("备份与恢复"))
        compose.onNode(hasText("备份口令（可选）") and hasSetTextAction()).performTextInput("pw-1234")
        compose.waitForIdle()
        list.performScrollToNode(hasText("导出备份"))
        compose.onNodeWithText("导出备份").performClick()
        compose.waitForIdle()
        assertEquals("pw-1234", passphrase)
        assertEquals(1, attempts)
        compose.onNodeWithText("备份生成失败：磁盘已满").assertExists()
        compose.onNodeWithText("导出备份").performClick()
        compose.waitForIdle()
        assertEquals(2, attempts)
        compose.onNodeWithText("备份生成失败：磁盘已满").assertDoesNotExist()
        list.performScrollToNode(hasText("从备份恢复"))
        compose.onNodeWithText("从备份恢复").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("从备份恢复").assertExists()
    }

    // ------------------------------------------------------------ ModelAccessCard 与二级面板

    @Test
    fun 模型接入有档案时编辑点击删除确认与取消及选择器搜索筛选() {
        val profiles = listOf(
            KeyProfile(
                "qwen-token-plan",
                "百炼 Token Plan",
                "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
                "deepseek-v4.1-flash-1017",
            ),
            KeyProfile("ollama", "本机 Ollama", "http://127.0.0.1:11434/v1", "llama3.2"),
            KeyProfile("custom-local", "自定义接入", "", ""),
        )
        val state = mutableStateOf(
            AppUiState(
                keyProfiles = profiles,
                keyStates = mapOf(
                    "qwen-token-plan" to KeyState("", true),
                    "ollama" to KeyState("Key 已配置", true),
                ),
                editingProfileId = "qwen-token-plan",
                modelChoices = listOf(
                    ModelOption(
                        "openai:qwen-token-plan",
                        "deepseek-v4.1-flash-1017",
                        "服务商 API",
                        Channel.OPENAI,
                        "",
                        true,
                        null,
                    ),
                ),
            ),
        )
        val edited = mutableListOf<String>()
        val deleted = mutableListOf<String>()
        compose.setContent {
            DataInsightTheme {
                ModelsScreen(
                    state = state.value,
                    settings = SettingsActions(
                        onEditKeyProfile = { id ->
                            edited += id
                            state.value = state.value.copy(editingProfileId = id)
                        },
                        onDeleteKeyProfile = { deleted += it },
                    ),
                )
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("1 枚可用").assertExists()
        compose.onNodeWithText("已存 3 个服务商 · 可用 1 个").assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        compose.onAllNodes(hasText("服务商 API")).onFirst().performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("百炼 Token Plan").onFirst().assertExists()
        compose.onNodeWithText("https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1").assertExists()
        compose.onNodeWithText("已配置").assertExists()
        compose.onNodeWithText("已存 3 份接入档案").assertExists()
        compose.onNodeWithText("deepseek-v4.1-flash-1017 · Key 已配置").assertExists()
        compose.onNodeWithText("llama3.2 · 无需 Key").assertExists()
        compose.onNodeWithText("模型名未填 · 未配 Key").assertExists()

        list.performScrollToNode(hasText("llama3.2 · 无需 Key"))
        compose.onNodeWithContentDescription("编辑 本机 Ollama").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ollama"), edited)
        compose.onNodeWithText("正在编辑：本机 Ollama（已保存过，改完再存一次）").assertExists()
        compose.onNodeWithText("完成").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("正在编辑：本机 Ollama（已保存过，改完再存一次）").assertDoesNotExist()

        list.performScrollToNode(hasText("自定义接入") and hasClickAction())
        compose.onNode(hasText("自定义接入") and hasClickAction()).performClick()
        compose.waitForIdle()
        assertEquals(listOf("ollama", "custom-local"), edited)
        compose.onNodeWithText("完成").performClick()
        compose.waitForIdle()

        list.performScrollToNode(hasText("新增自定义接入"))
        compose.onNodeWithText("新增自定义接入").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ollama", "custom-local", ""), edited)
        compose.onNodeWithText("完成").performClick()
        compose.waitForIdle()

        list.performScrollToNode(hasText("llama3.2 · 无需 Key"))
        compose.onNodeWithContentDescription("删除 本机 Ollama").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("删除这份接入档案？").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertTrue(deleted.isEmpty())
        compose.onNodeWithContentDescription("删除 本机 Ollama").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("确认删除").performClick()
        compose.waitForIdle()
        assertEquals(listOf("ollama"), deleted)

        list.performScrollToNode(hasText("选择服务商"))
        compose.onNodeWithText("选择服务商").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("关闭").assertExists()
        compose.onNode(hasText("搜索服务商") and hasSetTextAction()).performTextInput("zzz")
        compose.waitForIdle()
        compose.onNodeWithText("没有匹配的服务商；换个关键词，或清空搜索看全部。").assertExists()
        compose.onNodeWithContentDescription("清空服务商搜索").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("国内厂商").assertExists()
        compose.onNodeWithText("本机服务").assertExists()
        compose.onNode(hasText("搜索服务商") and hasSetTextAction()).performTextInput("Anthropic")
        compose.waitForIdle()
        compose.onNodeWithText("暂不支持").assertExists()
        compose.onNodeWithText("Anthropic Claude（需 Messages 协议）").assertIsNotEnabled()
        compose.onNodeWithContentDescription("清空服务商搜索").performClick()
        compose.waitForIdle()
        compose.onNode(hasText("阿里云百炼") and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("3 种接入", substring = true).assertExists()
        compose.onNodeWithText("收起").assertExists()
        compose.onNodeWithText("阿里云百炼（Qwen Token Plan）").performScrollTo().performClick()
        compose.waitForIdle()
        assertEquals(listOf("ollama", "custom-local", "", "qwen-token-plan"), edited)
        compose.onNodeWithText("完成").performClick()
        compose.waitForIdle()
    }

    @Test
    fun 模型接入未保存摘要行覆盖四档标题与自定义地址() {
        val state = mutableStateOf(AppUiState(editingProfileId = "default"))
        compose.setContent { DataInsightTheme { ModelsScreen(state = state.value) } }
        compose.waitForIdle()
        compose.onAllNodes(hasText("服务商 API")).onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("还没选过服务商").assertExists()

        compose.runOnIdle { state.value = AppUiState(editingProfileId = "zhipu") }
        compose.waitForIdle()
        compose.onNodeWithText("智谱（GLM）（未保存）").assertExists()
        compose.onNodeWithText("https://open.bigmodel.cn/api/paas/v4").assertExists()
        compose.onNodeWithText("已配置").assertDoesNotExist()

        compose.runOnIdle { state.value = AppUiState(editingProfileId = "custom-not-in-catalog") }
        compose.waitForIdle()
        compose.onNodeWithText("自定义接入（未保存）").assertExists()
        compose.onNodeWithText("自定义地址（下一层填）").assertDoesNotExist()

        compose.runOnIdle { state.value = AppUiState(editingProfileId = "custom") }
        compose.waitForIdle()
        compose.onNodeWithText("自定义 OpenAI 兼容服务（未保存）").assertExists()
        compose.onNodeWithText("自定义地址（下一层填）").assertExists()
    }

    @Test
    fun 模型接入自动路由提示覆盖本地云端与未就绪分支() {
        val auto = ModelOption(
            ModelRoutes.AUTO_ID,
            "本机优先（云端兜底）",
            "自动",
            null,
            "",
            true,
            "本机模型未就绪，且没有就绪的云端模型",
        )
        val state = mutableStateOf(
            AppUiState(selectedModelId = ModelRoutes.AUTO_ID, modelChoices = listOf(auto), accessChannel = ""),
        )
        compose.setContent { DataInsightTheme { ModelsScreen(state = state.value) } }
        compose.waitForIdle()
        compose.onNodeWithText("本机模型未就绪，且没有就绪的云端模型").assertExists()

        compose.runOnIdle {
            state.value = AppUiState(
                selectedModelId = ModelRoutes.AUTO_ID,
                modelChoices = listOf(auto),
                accessChannel = Channel.LOCAL.slug,
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机模型已就绪：本轮只走本机（离线简略报告；复杂/长文建议改用云端或 Step Studio）").assertExists()

        compose.runOnIdle {
            state.value = AppUiState(
                selectedModelId = ModelRoutes.AUTO_ID,
                modelChoices = listOf(auto),
                accessChannel = Channel.OPENAI.slug,
                accessModel = "",
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机模型未就绪：本轮使用云端兜底（API Key · 默认模型）").assertExists()

        compose.runOnIdle {
            state.value = AppUiState(
                selectedModelId = ModelRoutes.AUTO_ID,
                modelChoices = listOf(auto),
                accessChannel = Channel.STUDIO.slug,
                accessModel = "step-5",
            )
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机模型未就绪：本轮使用云端兜底（Step Studio · step-5）").assertExists()

        compose.runOnIdle {
            state.value = AppUiState(selectedModelId = "rule", modelChoices = listOf(auto), accessChannel = "")
        }
        compose.waitForIdle()
        compose.onNodeWithText("本机模型未就绪，且没有就绪的云端模型").assertDoesNotExist()
    }

    @Test
    fun 模型接入AMOO无障碍未开时显示提示并切换开关() {
        val state = AppUiState(amooInstalled = true, amooEnabled = true, accessibilityOn = false)
        val changes = mutableListOf<Boolean>()
        compose.setContent {
            DataInsightTheme {
                ModelsScreen(state = state, settings = SettingsActions(onSetAmooEnabled = { changes += it }))
            }
        }
        compose.waitForIdle()
        compose.onNodeWithText("开关已开 · 无障碍服务没开").assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("AMOO"))
        compose.onAllNodes(hasText("AMOO")).onFirst().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("已安装").assertExists()
        compose.onNodeWithText("没开启").assertExists()
        compose.onNodeWithText("无障碍服务还没开：AMOO 这一路即使打开开关也不会被选中。", substring = true).assertExists()
        list.performScrollToNode(hasText("启用 AMOO 这一路"))
        compose.onNodeWithText("启用 AMOO 这一路").assertIsOn().performClick()
        compose.waitForIdle()
        assertEquals(listOf(false), changes)
        list.performScrollToNode(hasText("去开启无障碍服务"))
        compose.onNodeWithText("去开启无障碍服务").performClick()
        compose.waitForIdle()
    }

    @Test
    fun 通道状态判据与查询匹配纯函数覆盖全分支() {
        val readyStudio = studioStatus(enabled = true, ready = true)
        val disabledStudio = studioStatus(enabled = false, ready = true)
        assertEquals(Tone.SUCCESS, channelTone(Channel.OPENAI, AppUiState(keyStates = mapOf("a" to KeyState("", true)))))
        assertEquals(Tone.NEUTRAL, channelTone(Channel.OPENAI, AppUiState(keyStates = mapOf("a" to KeyState("", false)))))
        assertEquals(Tone.SUCCESS, channelTone(Channel.STUDIO, AppUiState(studio = readyStudio)))
        assertEquals(Tone.WARNING, channelTone(Channel.STUDIO, AppUiState(studio = disabledStudio)))
        assertEquals(Tone.WARNING, channelTone(Channel.STUDIO, AppUiState(studio = null)))
        assertEquals(Tone.NEUTRAL, channelTone(Channel.AMOO, AppUiState(amooInstalled = false)))
        assertEquals(
            Tone.WARNING,
            channelTone(Channel.AMOO, AppUiState(amooInstalled = true, amooEnabled = false, accessibilityOn = true)),
        )
        assertEquals(
            Tone.WARNING,
            channelTone(Channel.AMOO, AppUiState(amooInstalled = true, amooEnabled = true, accessibilityOn = false)),
        )
        assertEquals(
            Tone.SUCCESS,
            channelTone(Channel.AMOO, AppUiState(amooInstalled = true, amooEnabled = true, accessibilityOn = true)),
        )
        assertEquals(Tone.SUCCESS, channelTone(Channel.LOCAL, AppUiState(localModelReady = true)))
        assertEquals(Tone.NEUTRAL, channelTone(Channel.LOCAL, AppUiState(localModelReady = false)))

        val qwen = ProviderCatalog.of("qwen-token-plan")!!
        assertTrue(providerMatchesQuery(qwen, ""))
        assertTrue(providerMatchesQuery(qwen, "token plan"))
        assertTrue(providerMatchesQuery(qwen, "阿里云"))
        assertTrue(providerMatchesQuery(qwen, "qwen-token-plan"))
        assertTrue(providerMatchesQuery(qwen, "compatible-mode"))
        assertTrue(providerMatchesQuery(qwen, "deepseek"))
        assertFalse(providerMatchesQuery(qwen, "不存在的关键词"))
        val anthropic = ProviderCatalog.of("anthropic")!!
        assertTrue(providerMatchesQuery(anthropic, "Messages"))
    }

    // ------------------------------------------------------------ StudioScreen

    @Test
    fun Studio已登录但验证被拒显示错误并确认退出登录() {
        val state = AppUiState(
            studio = studioStatus(
                enabled = true,
                ready = true,
                verified = false,
                model = "step-5",
                source = "paste",
                savedAt = 0L,
            ),
        )
        var logout = 0
        compose.setContent {
            DataInsightTheme { StudioScreen(state = state, actions = StudioActions(onLogout = { logout++ })) }
        }
        compose.waitForIdle()
        compose.onNodeWithText("已登录 · 来源 粘贴登录态").assertExists()
        compose.onAllNodesWithText("Studio 接口曾拒绝（401）").onFirst().assertExists()
        compose.onNodeWithText("Studio 接口拒绝过这枚会话（401）", substring = true).assertExists()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("退出登录"))
        compose.onNode(hasText("退出登录") and hasClickAction()).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("退出 Step Studio 登录？").assertExists()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        assertEquals(0, logout)
        compose.onNode(hasText("退出登录") and hasClickAction()).performClick()
        compose.waitForIdle()
        compose.onAllNodes(hasText("退出登录") and hasClickAction()).onLast().performClick()
        compose.waitForIdle()
        assertEquals(1, logout)
        compose.onNodeWithText("退出 Step Studio 登录？").assertDoesNotExist()
    }

    @Test
    fun Studio开关已开但未登录且不可持久化时显示问题与回落提示() {
        val state = AppUiState(
            studio = studioStatus(
                enabled = true,
                ready = false,
                canPersist = false,
                problem = "配置坏了",
                verified = null,
                model = "",
                source = "",
                savedAt = 0L,
            ),
        )
        val toggles = mutableListOf<Boolean>()
        compose.setContent {
            DataInsightTheme { StudioScreen(state = state, actions = StudioActions(onToggle = { toggles += it })) }
        }
        compose.waitForIdle()
        compose.onNodeWithText("需处理").assertExists()
        compose.onNodeWithText("登录组件有配置问题：配置坏了").assertExists()
        compose.onNodeWithText("已开启（分析由模型驱动）").assertExists()
        compose.onNodeWithText("不可用：无法读取登录信息").assertExists()
        compose.onNodeWithText("开关已开、但还没有登录会话", substring = true).assertExists()
        compose.onNodeWithText("已开启：智能体由模型挑能力并写报告").assertExists()
        compose.onNodeWithText("用模型驱动分析").assertIsOn().performClick()
        compose.waitForIdle()
        assertEquals(listOf(false), toggles)
    }

    @Test
    fun Studio发送中与登录中状态禁用发送与粘贴展开() {
        val state = mutableStateOf(
            AppUiState(
                studio = studioStatus(enabled = false, ready = false, model = "", source = "", savedAt = 0L),
                studioSending = true,
                studioSentTo = "138****0000",
            ),
        )
        compose.setContent { DataInsightTheme { StudioScreen(state = state.value) } }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("登录 Step Studio") and hasClickAction())
        compose.onNode(hasText("登录 Step Studio") and hasClickAction()).performClick()
        compose.waitForIdle()
        list.performScrollToNode(hasText("手机号"))
        compose.onNode(hasText("手机号") and hasSetTextAction()).performTextInput("13800138000")
        compose.waitForIdle()
        list.performScrollToNode(hasText("发送中…"))
        compose.onNodeWithText("发送中…").assertIsNotEnabled()
        compose.onNodeWithText("验证码已发到 138****0000", substring = true).assertDoesNotExist()
        list.performScrollToNode(hasText("展开粘贴框"))
        compose.onNodeWithText("展开粘贴框").assertIsNotEnabled()

        compose.runOnIdle {
            state.value = AppUiState(
                studio = studioStatus(enabled = false, ready = false, model = "", source = "", savedAt = 0L),
                studioLoggingIn = true,
                studioSentTo = "138****0000",
            )
        }
        compose.waitForIdle()
        list.performScrollToNode(hasText("验证码") and hasSetTextAction())
        compose.onNode(hasText("验证码") and hasSetTextAction()).performTextReplacement("1234")
        compose.waitForIdle()
        list.performScrollToNode(hasText("正在登录并验证…"))
        compose.onNodeWithText("正在登录并验证…").assertIsNotEnabled()
        compose.onNodeWithText("验证码已发到 138****0000", substring = true).assertExists()
    }
}
