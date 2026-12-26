package zcx.datainsight.ui.screens

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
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
import zcx.datainsight.platform.text.TextRecordView
import zcx.datainsight.ui.DataInsightTheme

/**
 * T1b：正文阅读页的真实渲染取证。
 * 钉住"确定性读数上屏、要点带段号、性质说清未接模型、原文可逐字核对、三态各自说话"。
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class TextRecordScreenTest {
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

    private val prose = "门店销售在本季度回升。东城店贡献最大。\n\n西城店持平，库存周转加快。"

    private fun render(
        view: TextRecordView? = TextRecordView.of("ds_1", "季度综述", prose),
        loading: Boolean = false,
        error: String? = null,
        onBack: () -> Unit = {},
    ) {
        compose.setContent {
            DataInsightTheme {
                TextRecordScreen(ui = TextRecordUi(view, loading, error), onBack = onBack)
            }
        }
    }

    private fun reveal(text: String, substring: Boolean = false) {
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(text, substring = substring))
    }

    @Test
    fun deterministicReadingsAndPointsReachTheScreen() {
        render()
        // T2 起模型总结卡在确定性读数之上，先滚到卡片再断言可见。
        reveal("确定性读数")
        compose.onNodeWithText("确定性读数").assertIsDisplayed()
        reveal("字 ·", substring = true)
        reveal("段 1")
        // 同一段可能抽出多条要点 ⇒ "段 1" 会有多个节点，取第一条断言可见。
        compose.onAllNodesWithText("段 1").onFirst().assertIsDisplayed()
    }

    @Test
    fun modelSummaryCardOffersKindsAndRun() {
        render()
        reveal("模型总结")
        compose.onNodeWithText("模型总结").assertIsDisplayed()
        compose.onAllNodesWithText("内容摘要", substring = true).onFirst().assertExists()
        reveal("生成总结")
        compose.onNodeWithText("生成总结").assertIsDisplayed()
    }

    @Test
    fun mixedRecordShowsTableShapeAndEntry() {
        /* T3-b：混合记录的表格半只交表格/图片计数，入口去表格链；纯正文记录不出现这一段。 */
        compose.setContent {
            DataInsightTheme {
                TextRecordScreen(
                    ui = TextRecordUi(
                        TextRecordView.of("ds_1", "季报.docx", prose, mixedTable = "表格 2 张 · 图片 1 张（OCR 1 张）"),
                        loading = false,
                        error = null,
                    ),
                    onBack = {},
                )
            }
        }
        reveal("混合记录", substring = true)
        compose.onNodeWithText("混合记录", substring = true).assertIsDisplayed()
        reveal("进入统一分析", substring = true)
        compose.onNodeWithText("进入统一分析（表格 2 张 · 图片 1 张（OCR 1 张））", substring = true).assertIsDisplayed()
    }

    @Test
    fun honestyBannerSaysNoModel() {
        render()
        compose.onNodeWithText("确定性分析（未接模型）", substring = true).assertIsDisplayed()
    }

    @Test
    fun rawToggleShowsVerbatimProse() {
        render()
        reveal("原文")
        // 卡片标题也叫"原文" ⇒ 用"可点"这一维把开关与标题分开，不靠下标猜。
        compose.onNode(hasScrollAction()).performScrollToNode(hasContentDescription("切换原文与阅读版"))
        compose.onNodeWithContentDescription("切换原文与阅读版").performClick()
        // 原文态：整段逐字在场（多行会被拆成按段节点，整串匹配不可用）；
        // 阅读版的分段前缀「段 1」应当消失——这两条合起来证明切换真的换了形态。
        compose.onNodeWithText("西城店持平，库存周转加快。").assertExists()
        assertTrue(compose.onAllNodesWithText("段 2　西城店持平，库存周转加快。").fetchSemanticsNodes().isEmpty())
        compose.onNode(hasScrollAction()).performScrollToNode(hasContentDescription("切换原文与阅读版"))
        compose.onNodeWithContentDescription("切换原文与阅读版").performClick()
        compose.onNodeWithText("段 2　西城店持平，库存周转加快。").assertExists()
    }

    @Test
    fun loadingAndErrorEachSaysItsOwn() {
        render(view = null, loading = true)
        compose.onNodeWithText("正在读取正文…").assertIsDisplayed()
    }

    @Test
    fun unreadableShowsError() {
        render(view = null, error = "这条记录没有正文（它是表格记录，或原件已被删除）")
        compose.onNodeWithText("这条记录没有正文", substring = true).assertIsDisplayed()
    }

    @Test
    fun backReachesCallback() {
        var backs = 0
        render(onBack = { backs += 1 })
        compose.onNodeWithContentDescription("返回分析列表").performClick()
        assertEquals(1, backs)
    }
}