package zcx.datainsight

import android.content.Intent
import android.os.Bundle
import android.view.ViewTreeObserver
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.getValue
import androidx.lifecycle.viewmodel.compose.viewModel
import java.util.concurrent.atomic.AtomicBoolean
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import zcx.datainsight.platform.ShareCrypto
import zcx.datainsight.platform.ShareLinkData
import zcx.datainsight.ui.AppRoot
import zcx.datainsight.ui.DataInsightTheme

/** 唯一的 Activity：原生 Compose 界面（不再有 WebView 壳，D3-D-032）。 */
class MainActivity : ComponentActivity() {
    /* G-8（2026-12-29）：分享入参改成 Compose 状态，onNewIntent 只更新它们，不再重设 setContent。 */
    private val shareLinkState = mutableStateOf<ShareLinkData?>(null)
    private val shareUriState = mutableStateOf<android.net.Uri?>(null)
    private val shareTextState = mutableStateOf<String?>(null)
    private val shareVersionState = mutableIntStateOf(0)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        deliverShare(intent)
        setContent {
            val vm: AppViewModel = viewModel()
            val themeMode by vm.themeMode.collectAsState()
            DataInsightTheme(themeMode = themeMode) {
                AppRoot(
                    viewModel = vm,
                    incomingShareLink = shareLinkState.value,
                    incomingShareLinkVersion = shareVersionState.intValue,
                    incomingShareUri = shareUriState.value,
                    incomingShareText = shareTextState.value,
                )
            }
        }
        markFirstFrameFullyDrawn()
    }

    /** 首帧 pre-draw 完成后向系统上报 fully drawn：Macrobenchmark 的 TTFD 指标需要这一上报（每进程一次）。 */
    private fun markFirstFrameFullyDrawn() {
        window.decorView.viewTreeObserver.addOnPreDrawListener(
            object : ViewTreeObserver.OnPreDrawListener {
                override fun onPreDraw(): Boolean {
                    window.decorView.viewTreeObserver.removeOnPreDrawListener(this)
                    window.decorView.post {
                        if (firstFrameMarked.compareAndSet(false, true)) reportFullyDrawn()
                    }
                    return true
                }
            },
        )
    }

    private companion object {
        val firstFrameMarked = AtomicBoolean(false)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        /* G-8（2026-12-29）：应用已在运行时收到分享只更新状态（AppRoot 的 LaunchedEffect 按版本号消费），
         * 不重新 setContent——重设内容会丢掉导航/聊天页状态。 */
        setIntent(intent)
        deliverShare(intent)
    }

    /** 把一次分享 intent 投给界面状态（首启与运行中同一条路）；没有分享载荷就什么都不动。 */
    private fun deliverShare(intent: Intent?) {
        val link = extractShareLink(intent)
        val uri = extractShareUri(intent)
        val text = extractShareText(intent)
        if (link != null || uri != null || text != null) {
            shareLinkState.value = link
            shareUriState.value = uri
            shareTextState.value = text
            shareVersionState.intValue += 1
        }
    }

    /** 批 CJ（D-061 DC-1）：分享接收的文件 Uri（ACTION_SEND EXTRA_STREAM）。IntentCompat 跨 API 安全。 */
    private fun extractShareUri(intent: Intent?): android.net.Uri? {
        if (intent?.action != Intent.ACTION_SEND) return null
        return androidx.core.content.IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, android.net.Uri::class.java)
    }

    /** 批 CJ（D-061 DC-1）：分享接收的纯文本（ACTION_SEND EXTRA_TEXT）。 */
    private fun extractShareText(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_SEND) return null
        return intent.getStringExtra(Intent.EXTRA_TEXT)
    }

    /** 从 Intent 中提取分享链接数据；不是分享链接返回 null。 */
    private fun extractShareLink(intent: Intent?): ShareLinkData? {
        val uri = intent?.data ?: return null
        val url = uri.toString()
        return ShareCrypto.parseShareUrl(url)
    }
}
