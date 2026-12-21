package zcx.datainsight

import android.content.Context
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasText
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/**
 * 步 5.5（2026-11-23）：设备上的 Compose 走查（instrumentation，跑在真机/模拟器，不是 Robolectric）。
 *
 * 只钉"这一屏真的能 compose 出来、导航真的换页"——细粒度断言仍归 device-check 那 132 格；
 * 这里防的是"注释掉 R8 规则/换 Compose 版本后设备上白屏而 JVM 全绿"那一类。
 *
 * 入口固定：先把「引导已完成」写进本机 prefs 再拉起 Activity——不靠逐屏点引导
 * （设备首跑抓到的正是"引导层由测试引擎拉起时既读不到开始/也读不到概览"，a-55-devtest-6.log）。
 */
@RunWith(AndroidJUnit4::class)
class DeviceUiTest {

    @get:Rule
    val compose = createEmptyComposeRule()

    private lateinit var scenario: ActivityScenario<MainActivity>

    @Before
    fun setUp() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        ctx.getSharedPreferences("datainsight.ui", Context.MODE_PRIVATE)
            .edit().putBoolean("onboarding.completed", true).commit()
        scenario = ActivityScenario.launch(MainActivity::class.java)
        compose.waitForIdle()
    }

    @After
    fun tearDown() {
        scenario.close()
    }

    private fun exists(text: String): Boolean =
        compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun homeShowsBottomTabs() {
        compose.waitUntil(15000) { exists("概览") }
        compose.onAllNodesWithText("概览").onFirst().assertExists()
        compose.onAllNodesWithText("分析").onFirst().assertExists()
        compose.onAllNodesWithText("设置").onFirst().assertExists()
    }

    @Test
    fun settingsShowsNotificationPermissionCard() {
        compose.waitUntil(15000) { exists("概览") }
        val tabs = compose.onAllNodesWithText("设置").fetchSemanticsNodes()
        check(tabs.isNotEmpty()) { "底部导航缺「设置」：这屏没有可点的入口" }
        compose.onAllNodesWithText("设置").onFirst().performClick()
        compose.waitForIdle()
        /* 通知权限卡在设置页靠下：LazyColumn 里没滚到就不 compose ⇒ 先滚到它再判存在。 */
        compose.onNode(hasScrollAction()).performScrollToNode(hasText("通知权限"))
        compose.onNodeWithText("通知权限").assertExists()
    }
}