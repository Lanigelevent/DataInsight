package zcx.datainsight.cap.amoo

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import zcx.datainsight.platform.amoo.AmooError
import zcx.datainsight.platform.amoo.AmooUiNode

/** 屏幕驱动的一条失败：错误码与下一步措辞住 [AmooError]，这里只带细节。 */
class AmooDriveException(val error: AmooError, detail: String, cause: Throwable? = null) : Exception("${error.code}: $detail", cause)

/**
 * AMOO 界面驱动的阻塞版（D3-D-063 ⑤）：把界面摆成想要的样子，不判断、不解释失败。
 * 判定在 `AmooUiTree`/`AmooChatUi`，一轮编排在 `AmooScreenLlmClient`。
 *
 * 与 Plutrol 的 `AmooDriver` 同形；差异是本仓的 `LlmClient.chat` 是同步口，这里用阻塞等待。
 */
class AmooScreenDriver(private val ctx: Context) {

    fun connected(): Boolean = AmooAccessService.instance != null

    fun openChat() {
        val intent = Intent(OPEN_CHAT).setComponent(ComponentName(AMOO_PKG, AMOO_CHAT_ACT))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            ctx.startActivity(intent)
        } catch (e: Exception) {
            throw AmooDriveException(AmooError.AMOO_UNAVAILABLE, e.message ?: "打不开 AMOO 对话页", e)
        }
    }

    /** 读 AMOO 自己的窗口；读不到就是 AMOO_NOT_VISIBLE（遮罩在上也按包名取窗口）。 */
    fun dumpAmoo(): List<AmooUiNode> {
        val d = service().dump(AMOO_PKG)
        if (d.pkg != AMOO_PKG) throw AmooDriveException(AmooError.AMOO_NOT_VISIBLE, "读到的不是 AMOO 的窗口（${d.pkg}）")
        return d.nodes
    }

    fun tap(x: Int, y: Int) {
        if (!service().tap(x, y)) throw AmooDriveException(AmooError.TAP_FAILED, "手势没有被系统接受")
        Thread.sleep(300)
    }

    /** 先点输入框聚焦，再分块写入（每块都带上前文，SET_TEXT 是整段替换）。 */
    fun typeInto(edit: AmooUiNode, text: String) {
        tap(edit.cx, edit.cy)
        val sb = StringBuilder()
        var i = 0
        while (i < text.length) {
            sb.append(text, i, minOf(text.length, i + CHUNK_CHARS))
            i += CHUNK_CHARS
            val ok = service().setText(sb.toString()) || service().paste(sb.toString())
            if (!ok) throw AmooDriveException(AmooError.TYPE_FAILED, "SET_TEXT 与粘贴兜底都没生效")
            Thread.sleep(150)
        }
    }

    /** 等一个条件成立；超时交 null（调用方决定错误码）。 */
    fun <T> await(timeoutMs: Long, intervalMs: Long, step: () -> T?): T? {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            step()?.let { return it }
            Thread.sleep(intervalMs)
        }
        return null
    }

    private fun service(): AmooAccessService =
        AmooAccessService.instance ?: throw AmooDriveException(AmooError.NEEDS_ACCESSIBILITY, "动作无障碍服务没有连上")

    companion object {
        const val AMOO_PKG = "com.stepos.ailauncher"
        private const val AMOO_CHAT_ACT = "com.stepos.ailauncher.chat.activity.ChatMainActivity"
        private const val OPEN_CHAT = "com.stepos.ailauncher.action.OPEN_CHAT"
        private const val CHUNK_CHARS = 1200
    }
}
