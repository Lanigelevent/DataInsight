package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runner.Description
import org.junit.runners.model.Statement
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.agent.ModelDirectory
import zcx.datainsight.platform.agent.ModelEntry
import zcx.datainsight.platform.agent.ModelOrigin
import zcx.datainsight.platform.agent.QwenAccessMode
import zcx.datainsight.ui.DataInsightTheme

/** 模型配置界面：全量模型不截断、搜索选择、Key 随主保存落盘、Qwen 接入方式切换与选择器搜索。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ModelConfigUiTest {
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

    private val tokenPlanBase = QwenAccessMode.TOKEN_PLAN.baseUrl

    private fun teamEntries(): List<ModelEntry> = ModelDirectory.completeForProvider(
        "qwen-token-plan",
        tokenPlanBase,
        listOf(
            ModelEntry("qwen4-max", origins = setOf(ModelOrigin.LIVE)),
            ModelEntry("kimi-k3.1-pro", origins = setOf(ModelOrigin.LIVE)),
        ),
    )

    private fun qwenState(): AppUiState {
        val entries = teamEntries()
        return AppUiState(
            editingProfileId = "qwen-token-plan",
            modelEntries = entries,
            modelOptions = entries.map { it.id },
            modelCatalogBase = tokenPlanBase,
        )
    }

    @Test
    fun 编辑器展示全部39个模型并可搜索选择且保存前先落Key() {
        val events = mutableListOf<String>()
        var savedBase = ""
        var savedModel = ""
        compose.setContent {
            DataInsightTheme {
                ProviderEditorDialog(
                    state = qwenState(),
                    actions = ApiKeyActions(
                        onSaveModelKey = { id, key, done ->
                            events += "key:$id:${key.length}"
                            done(true)
                        },
                        onSaveAccess = { id, _, base, model ->
                            events += "access:$id"
                            savedBase = base
                            savedModel = model
                        },
                    ),
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithText("共 39 个模型", substring = true).assertExists()
        compose.onNodeWithText("官方文档清单：个人版 29 个 / 团队版 39 个", substring = true).assertExists()
        compose.onNodeWithText("浏览并选择模型（共 39 个）").performScrollTo().performClick()
        compose.waitForIdle()
        compose.onNodeWithText("选择模型").assertExists()
        compose.onNode(hasText("搜索模型（ID/名称/能力）") and hasSetTextAction()).performTextInput("MiniMax")
        compose.onNodeWithText("显示 1 / 共 39 个；点一枚即填入模型名").assertExists()
        compose.onNode(hasText("MiniMax-M2.5") and hasClickAction()).performClick()
        compose.waitForIdle()
        compose.onNode(hasText("模型名") and hasSetTextAction()).assert(hasText("MiniMax-M2.5"))
        compose.onNode(hasText("API Key（只写不读回）") and hasSetTextAction()).performScrollTo()
            .performTextInput("sk-sp-abcdefghijklmnop")
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        assertEquals(listOf("key:qwen-token-plan:22", "access:qwen-token-plan"), events)
        assertEquals(tokenPlanBase, savedBase)
        assertEquals("MiniMax-M2.5", savedModel)
    }

    @Test
    fun 官方文档非对话模型列出但不能选作报告模型() {
        compose.setContent {
            DataInsightTheme {
                ProviderEditorDialog(state = qwenState(), actions = ApiKeyActions(), onDismiss = {})
            }
        }
        compose.onNodeWithText("其中 13 个非对话模型仅供核对，不能选作报告模型", substring = true).assertExists()
        compose.onNodeWithText("浏览并选择模型（共 39 个）").performScrollTo().performClick()
        compose.onNode(hasText("搜索模型（ID/名称/能力）") and hasSetTextAction()).performTextInput("qwen-image-2.0")
        compose.onNodeWithText("显示 2 / 共 39 个；点一枚即填入模型名").assertExists()
        compose.onAllNodesWithText("本应用不支持").onFirst().assertExists()
        compose.onAllNodesWithText("不可选").onFirst().assertExists()
    }

    @Test
    fun Qwen接入方式芯片切换服务地址并随保存交回() {
        var savedBase = ""
        var savedLabel = ""
        var savedModel = ""
        compose.setContent {
            DataInsightTheme {
                ProviderEditorDialog(
                    state = qwenState(),
                    actions = ApiKeyActions(
                        onSaveAccess = { _, label, base, model ->
                            savedLabel = label
                            savedBase = base
                            savedModel = model
                        },
                    ),
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithText("按量付费").performScrollTo().performClick()
        compose.onNodeWithText("保存接入配置").performScrollTo().performClick()
        assertEquals(QwenAccessMode.PAY_AS_YOU_GO.baseUrl, savedBase)
        assertEquals("阿里云百炼（Qwen 按量付费）", savedLabel)
        assertTrue(savedModel.isNotBlank())
    }

    @Test
    fun 自定义服务商不显示官方目录按钮() {
        compose.setContent {
            DataInsightTheme {
                ProviderEditorDialog(
                    state = AppUiState(editingProfileId = "custom"),
                    actions = ApiKeyActions(),
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithText("获取模型列表").assertExists()
        compose.onNodeWithText("获取官方目录").assertDoesNotExist()
    }

    @Test
    fun 服务商选择器可按关键词过滤() {
        compose.setContent { DataInsightTheme { ModelsScreen(state = AppUiState()) } }
        compose.onNode(hasText("服务商 API") and hasClickAction()).performClick()
        compose.onNodeWithText("选择服务商").performClick()
        compose.onNode(hasText("搜索服务商（名称 / 厂商 / 默认模型 / 地址）") and hasSetTextAction())
            .performTextInput("Token Plan")
        compose.onNodeWithText("阿里云百炼（Qwen Token Plan）").assertIsDisplayed()
        compose.onNodeWithText("智谱（GLM）").assertDoesNotExist()
        compose.onNodeWithText("收起").assertDoesNotExist()
    }
}
