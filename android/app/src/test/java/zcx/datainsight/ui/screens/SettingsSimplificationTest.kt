package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.Description
import org.junit.rules.RuleChain
import org.junit.rules.TestRule
import org.junit.runners.model.Statement
import org.junit.runner.RunWith
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.ThemeMode
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.ui.DataInsightTheme
import zcx.datainsight.ui.SwitchRow
import zcx.datainsight.ui.Tone

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsSimplificationTest {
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

    @Test
    fun switchRow_mergesLabelAndToggleIntoOneAccessibleAction() {
        val checked = mutableStateOf(false)
        compose.setContent {
            DataInsightTheme {
                SwitchRow(
                    checked = checked.value,
                    onCheckedChange = { checked.value = it },
                    title = "用模型驱动分析",
                    summary = "关闭：按预设顺序调用能力",
                )
            }
        }
        compose.onNodeWithText("用模型驱动分析").assertIsOff().performClick()
        org.junit.Assert.assertTrue(checked.value)
        compose.onNodeWithText("用模型驱动分析").assertIsOn()
    }

    @Test
    fun settingsKeepsSingleModelsEntry() {
        compose.setContent {
            DataInsightTheme { SettingsScreen(state = AppUiState()) }
        }
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("打开模型与接入"))
        compose.onNodeWithText("模型与接入").assertIsDisplayed()
        compose.onNodeWithText("打开模型与接入").assertIsDisplayed()
        compose.onNodeWithText("动作效果核对").assertDoesNotExist()
        compose.onNodeWithText("模型通道").assertDoesNotExist()
    }

    @Test
    fun 设置首屏直接显示模型入口且备份说明不暴露密码学参数() {
        compose.setContent {
            DataInsightTheme { SettingsScreen(state = AppUiState()) }
        }
        compose.onNodeWithText("模型与接入").assertIsDisplayed()
        compose.onNodeWithText("打开模型与接入").assertIsDisplayed()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("备份与恢复"))
        compose.onNodeWithText("填写口令后加密导出", substring = true).assertIsDisplayed()
        compose.onNodeWithText("PBKDF2", substring = true).assertDoesNotExist()
    }

    @Test
    fun 外观三档在设置页可选并回调目标模式() {
        val picked = mutableListOf<ThemeMode>()
        compose.setContent {
            DataInsightTheme {
                SettingsScreen(
                    state = AppUiState(),
                    actions = SettingsActions(onSetThemeMode = { picked += it }),
                    themeMode = ThemeMode.DARK,
                )
            }
        }
        compose.onAllNodes(hasScrollAction()).onFirst().performScrollToNode(hasText("浅色"))
        compose.onNodeWithText("外观").assertIsDisplayed()
        compose.onNodeWithText("浅色").performClick()
        assertEquals(listOf(ThemeMode.LIGHT), picked)
    }

    @Test
    fun 备份恢复卡提供口令与导出恢复入口() {
        compose.setContent {
            DataInsightTheme { SettingsScreen(state = AppUiState()) }
        }
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("备份与恢复"))
        compose.onNodeWithText("备份与恢复").assertIsDisplayed()
        compose.onNodeWithText("备份口令（可选）").assertIsDisplayed()
        list.performScrollToNode(hasText("导出备份"))
        compose.onNodeWithText("导出备份").assertIsDisplayed()
        list.performScrollToNode(hasText("从备份恢复"))
        compose.onNodeWithText("从备份恢复").assertIsDisplayed()
    }

    @Test
    fun 遥测开关默认关闭并回调目标状态() {
        var picked: Boolean? = null
        compose.setContent {
            DataInsightTheme {
                SettingsScreen(
                    state = AppUiState(),
                    actions = SettingsActions(onSetTelemetryOptIn = { picked = it }),
                    telemetryOptIn = false,
                )
            }
        }
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("允许收集匿名崩溃与核心指标"))
        compose.onNodeWithText("崩溃与诊断上报").assertIsDisplayed()
        compose.onNodeWithText("默认关闭：不记录上报事件").assertIsDisplayed()
        compose.onNodeWithText("允许收集匿名崩溃与核心指标").assertIsOff().performClick()
        assertEquals(true, picked)
    }

    @Test
    fun 通知设置入口指向本应用通知设置() {
        val context = ApplicationProvider.getApplicationContext<Application>()
        val intent = notificationSettingsIntent(context)
        assertEquals(Settings.ACTION_APP_NOTIFICATION_SETTINGS, intent.action)
        assertEquals(context.packageName, intent.getStringExtra(Settings.EXTRA_APP_PACKAGE))
    }

    @Test
    fun noKeyProvider_显示无需Key而不是未配Key() {
        val state = AppUiState(
            keyProfiles = listOf(KeyProfile("ollama", "本机 Ollama", "http://127.0.0.1:11434/v1", "llama3.2")),
            editingProfileId = "ollama",
        )
        compose.setContent {
            DataInsightTheme { ModelsScreen(state = state) }
        }
        compose.onNode(hasText("服务商 API") and hasClickAction()).performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("无需 Key", substring = true))
        compose.onNode(hasText("无需 Key", substring = true)).assertIsDisplayed()
        compose.onNode(hasText("未配 Key", substring = true)).assertDoesNotExist()
    }

    @Test
    fun 无需Key服务商计入可用模型数() {
        val profile = KeyProfile("ollama", "本机 Ollama", "http://127.0.0.1:11434/v1", "llama3.2")
        val state = AppUiState(
            keyProfiles = listOf(profile),
            modelChoices = listOf(
                ModelOption("openai:ollama", "llama3.2", "服务商 API", Channel.OPENAI, "", true, null),
            ),
        )
        compose.setContent {
            DataInsightTheme { ModelsScreen(state = state) }
        }
        compose.onNodeWithText("已存 1 个服务商 · 可用 1 个").assertIsDisplayed()
    }

    @Test
    fun 自定义服务商保留可选Key输入() {
        compose.setContent {
            DataInsightTheme {
                ProviderEditorDialog(
                    state = AppUiState(editingProfileId = "custom"),
                    actions = ApiKeyActions(),
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithText("API Key（只写不读回）").assertIsDisplayed()
        compose.onNodeWithText("Key：这家服务无需 Key").assertDoesNotExist()
    }

    @Test
    fun studio已登录但开关关闭时不能显示就绪() {
        val status = StudioStatus(
            enabled = false,
            ready = true,
            mode = "studio",
            model = "auto",
            source = "sms",
            savedAt = 1L,
            verifiedStudio = true,
            configProblem = "",
            sessionProblem = "",
            canPersist = true,
        )
        assertEquals(Tone.WARNING, channelTone(Channel.STUDIO, AppUiState(studio = status)))
    }

    @Test
    fun modelsPageCarriesAccessAndStudioTabs() {
        compose.setContent {
            DataInsightTheme { ModelsScreen(state = AppUiState()) }
        }
        compose.onNodeWithText("接入").assertIsDisplayed()
        compose.onNodeWithText("模型接入").assertIsDisplayed()
        compose.onNode(hasText("Step Studio") and hasClickAction()).performClick()
        compose.onNodeWithText("还没读到登录组件实况；进入本页会自动刷新状态，稍候或离开再进。")
            .assertIsDisplayed()
    }
}
