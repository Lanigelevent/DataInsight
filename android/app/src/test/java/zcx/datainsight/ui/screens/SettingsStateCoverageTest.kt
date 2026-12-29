package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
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
import zcx.datainsight.platform.CatalogOrigin
import zcx.datainsight.platform.DeclaredCapability
import zcx.datainsight.platform.DiagnosticsReport
import zcx.datainsight.platform.dataset.DatasetProblem
import zcx.datainsight.platform.StudioStatus
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.KeyProfile
import zcx.datainsight.platform.agent.KeyState
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.ui.DataInsightTheme

/** 1.2.30 M2-2：设置/模型接入页的有数据状态分支（非截图，只做状态铺开与关键交互）。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SettingsStateCoverageTest {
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

    private fun richState() = AppUiState(
        catalogOrigin = CatalogOrigin.IN_PROCESS,
        declaredCapabilities = listOf(DeclaredCapability("report", "agent-report", "生成本机分析报告")),
        dataProblems = listOf(DatasetProblem("bad.json", "损坏的数据集")),
        sandboxUsed = 3,
        sandboxCapacity = 20,
        sandboxDir = "/data/user/0/zcx.datainsight/files/datasets",
        keyProfiles = listOf(
            KeyProfile("qwen-token-plan", "百炼 Token Plan", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen4-35b-a3b"),
            KeyProfile("custom-local", "自定义接入", "", ""),
        ),
        editingProfileId = "qwen-token-plan",
        keyStates = mapOf("qwen-token-plan" to KeyState("Key 已配置（尾号 1234）", true)),
        modelChoices = listOf(
            ModelOption("openai:qwen-token-plan", "qwen4-35b-a3b", "服务商 API", Channel.OPENAI, "百炼", true, null),
            ModelOption("local:qwen3.5-4b", "Qwen3.5-4B", "本机模型", Channel.LOCAL, "本机", true, null),
        ),
        studio = StudioStatus(
            enabled = true, ready = true, mode = "sms", model = "step-5", source = "sms",
            savedAt = 1L, verifiedStudio = true, configProblem = "", sessionProblem = "", canPersist = true,
        ),
        accessibilityOn = true, amooInstalled = true, amooEnabled = true, localModelReady = true,
        diagnosing = true,
        diagnostics = DiagnosticsReport("diag.zip", "diag.zip", 2048L, 5, listOf("无异常"), true, 2, 1),
        diagnosticsError = "上一次导出失败：磁盘已满",
    )

    @Test
    fun 设置页有数据状态铺开诊断能力卡与清除原图分支() {
        compose.setContent { DataInsightTheme { SettingsScreen(state = richState(), telemetryOptIn = true) } }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        list.performScrollToNode(hasText("诊断包与识别原图"))
        compose.waitForIdle()
        compose.onNodeWithText("正在脱敏打包…").assertExists()
        compose.onNodeWithText("上一次导出失败：磁盘已满").assertExists()
        list.performScrollToNode(hasText("清除识别原图"))
        compose.onNodeWithText("清除识别原图").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("取消").performClick()
        compose.waitForIdle()
        val capabilityTitle = zcx.datainsight.platform.InProcessCatalog.title(CatalogOrigin.IN_PROCESS)
        list.performScrollToNode(hasText(capabilityTitle))
        compose.onNodeWithText(capabilityTitle).performClick()
        compose.waitForIdle()
        compose.onNodeWithText("report（agent-report）", substring = true).assertExists()
    }

    @Test
    fun 模型接入页有数据状态展开全部来源与Studio页签() {
        compose.setContent { DataInsightTheme { ModelsScreen(state = richState(), initialTab = 0) } }
        compose.waitForIdle()
        val list = compose.onAllNodes(hasScrollAction()).onFirst()
        for (label in listOf("服务商 API", "Studio", "AMOO", "本机")) {
            list.performScrollToNode(hasText(label))
            compose.waitForIdle()
            compose.onAllNodes(hasText(label)).onFirst().performClick()
            compose.waitForIdle()
        }
        compose.onNodeWithText("Step Studio").performClick()
        compose.waitForIdle()
        compose.onNodeWithText("接入").performClick()
        compose.waitForIdle()
    }
}
