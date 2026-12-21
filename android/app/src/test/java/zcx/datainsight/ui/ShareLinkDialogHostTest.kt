package zcx.datainsight.ui

import android.app.Application
import android.content.ComponentName
import androidx.activity.ComponentActivity
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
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
import zcx.datainsight.platform.ShareLinkData
import zcx.datainsight.platform.SharePayload
import zcx.datainsight.ui.screens.VirtualDeviceManagerCompatShadow

/** 深链弹层必须能取消；同一条链接再次从外部打开时，也必须能重新弹出。 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [34], shadows = [VirtualDeviceManagerCompatShadow::class])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareLinkDialogHostTest {
    private val compose = createComposeRule()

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

    private val link = ShareLinkData(
        payload = SharePayload("ciphertext", "salt", "iv"),
        title = "测试分享",
    )

    @Test
    fun cancelDismisses_andSameLinkReopensWithNewVersion() {
        var version by mutableStateOf(0)
        compose.setContent {
            DataInsightTheme {
                ShareLinkDialogHost(link, version)
                Text("主页")
            }
        }

        compose.onNodeWithText("测试分享").assertIsDisplayed()
        compose.onNodeWithText("取消").performClick()
        compose.onNodeWithText("测试分享").assertDoesNotExist()
        compose.onNodeWithText("主页").assertIsDisplayed()

        version += 1
        compose.onNodeWithText("测试分享").assertIsDisplayed()
    }
}
