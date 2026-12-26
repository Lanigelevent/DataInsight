package zcx.datainsight

import android.content.Intent
import android.os.Bundle
import android.view.ViewTreeObserver
import androidx.compose.runtime.collectAsState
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
    private var shareLinkVersion = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val shareLink = extractShareLink(intent)
        val shareUri = extractShareUri(intent)
        val shareText = extractShareText(intent)
        setContent {
            val vm: AppViewModel = viewModel()
            val themeMode by vm.themeMode.collectAsState()
            DataInsightTheme(themeMode = themeMode) {
                AppRoot(
                    viewModel = vm,
                    incomingShareLink = shareLink,
                    incomingShareUri = shareUri,
                    incomingShareText = shareText,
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
        // 应用已在运行时收到深链（singleTop 模式）：重新设置内容。
        val shareLink = extractShareLink(intent)
        val shareUri = extractShareUri(intent)
        val shareText = extractShareText(intent)
        if (shareLink != null || shareUri != null || shareText != null) {
            if (shareLink != null) shareLinkVersion += 1
            setContent {
                val vm: AppViewModel = viewModel()
                val themeMode by vm.themeMode.collectAsState()
                DataInsightTheme(themeMode = themeMode) {
                    AppRoot(
                        viewModel = vm,
                        incomingShareLink = shareLink,
                        incomingShareLinkVersion = shareLinkVersion,
                        incomingShareUri = shareUri,
                        incomingShareText = shareText,
                    )
                }
            }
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
