package zcx.datainsight.cap.amoo

import android.content.Context
import zcx.datainsight.cap.device.AmooBridgeProbe
import zcx.datainsight.cap.device.ScreenDigestService
import zcx.datainsight.platform.agent.AmooDriveOutcome
import zcx.datainsight.platform.agent.AmooScreenPort
import zcx.datainsight.platform.agent.LlmTransportException
import zcx.datainsight.platform.amoo.AmooChatUi
import zcx.datainsight.platform.amoo.AmooError
import zcx.datainsight.platform.amoo.AmooLeaseState
import zcx.datainsight.platform.amoo.AmooUiNode
import zcx.datainsight.platform.amoo.AmooUiTree
import zcx.datainsight.platform.amoo.FallbackSignals
import zcx.datainsight.platform.amoo.Lease

/**
 * `AmooScreenPort` 的 Android 实现：对端租约/兜底信号走已有桥接层，UI 驱动走 `AmooScreenDriver`。
 * 所有等待预算（打开/侧栏/新对话/发送确认/答案）都住在这一侧——agent 层的预算权威不在这里。
 */
class AndroidAmooScreenPort(private val ctx: Context) : AmooScreenPort {

    override fun peerLease(): Lease? = AmooBridgeProbe.read(ctx, AmooBridgeProbe.PEER_AUTHORITY).lease

    override fun fallbackSignals(): FallbackSignals? = ScreenDigestService.instance?.readSignals()

    override fun drive(promptWithMarker: String, marker: String): AmooDriveOutcome {
        val driver = AmooScreenDriver(ctx)
        if (!driver.connected()) fail(AmooError.NEEDS_ACCESSIBILITY, "动作无障碍服务没有连上")
        driver.openChat()
        val ready = driver.await(READY_TIMEOUT_MS, READY_POLL_MS) {
            runCatching { driver.dumpAmoo() }.getOrNull()?.takeIf { AmooUiTree.findEdit(it) != null }
        } ?: fail(AmooError.NO_WINDOW, "等不到 AMOO 对话页")
        val fresh = openFreshChat(driver, ready)
        val edit = AmooUiTree.findEdit(fresh) ?: fail(AmooError.NO_INPUT, "新对话里没有输入框")
        driver.typeInto(edit, promptWithMarker)
        val typed = driver.dumpAmoo()
        val send = AmooUiTree.pickSendButton(typed, AmooUiTree.findEdit(typed) ?: edit)
            ?: fail(AmooError.NO_SEND_BUTTON, "找不到发送键")
        driver.tap(send.cx, send.cy)
        val shown = driver.await(PROMPT_TIMEOUT_MS, PROMPT_POLL_MS) {
            runCatching { driver.dumpAmoo() }.getOrNull()?.takeIf { AmooUiTree.findPromptNode(it, marker) != null }
        } ?: fail(AmooError.SEND_NOT_CONFIRMED, "提示词没有上屏")
        return collectAnswer(driver, marker, shown)
    }

    /** 打开侧栏 → 新聊天 → 等输入框空且没有任何标记残留（不把上一轮上下文混进来）。 */
    private fun openFreshChat(driver: AmooScreenDriver, start: List<AmooUiNode>): List<AmooUiNode> {
        var nodes = start
        if (!AmooChatUi.drawerOpen(nodes)) {
            val trigger = AmooChatUi.pickDrawerTrigger(nodes)
                ?: fail(AmooError.NO_DRAWER_TRIGGER, "找不到侧栏按钮")
            driver.tap(trigger.cx, trigger.cy)
            nodes = driver.await(DRAWER_TIMEOUT_MS, DRAWER_POLL_MS) {
                runCatching { driver.dumpAmoo() }.getOrNull()?.takeIf { AmooChatUi.drawerOpen(it) }
            } ?: fail(AmooError.DRAWER_NOT_OPEN, "侧栏没有展开")
        }
        /* 真机 2026-12-05：「新聊天」是浮起的 pill，侧栏展开后还有一段入场动画。
         * 动画未落定时点它会落在移动中的按钮外——侧栏一直开着，8 秒后报「新对话没有就绪」。 */
        Thread.sleep(DRAWER_SETTLE_MS)
        var attempt = 0
        while (attempt < NEW_CHAT_TRIES) {
            attempt++
            val newChat = AmooChatUi.findLabelNode(nodes, AmooChatUi.NEW_CHAT_LABEL)
                ?: fail(AmooError.NO_NEW_CHAT, "侧栏里没有「新聊天」")
            driver.tap(newChat.cx, newChat.cy)
            val fresh = driver.await(FRESH_TIMEOUT_MS, FRESH_POLL_MS) {
                runCatching { driver.dumpAmoo() }.getOrNull()?.takeIf { isFresh(it) }
            }
            if (fresh != null) {
                Thread.sleep(FRESH_SETTLE_MS)
                return runCatching { driver.dumpAmoo() }.getOrDefault(fresh)
            }
            nodes = runCatching { driver.dumpAmoo() }.getOrDefault(nodes)
            // 侧栏已经收起却没见到干净输入框：不再盲点同一处。
            if (!AmooChatUi.drawerOpen(nodes)) break
        }
        fail(AmooError.NEW_CHAT_NOT_READY, "新对话没有就绪")
    }

    private fun isFresh(nodes: List<AmooUiNode>): Boolean {
        if (AmooChatUi.drawerOpen(nodes)) return false
        val edit = AmooUiTree.findEdit(nodes) ?: return false
        if (!AmooUiTree.inputIsEmpty(edit)) return false
        return nodes.none { AmooUiTree.hasMarkerTag(it.text) }
    }

    /** 答案读取：连续稳定 2 秒即收；120 秒上限，有正文就如实标 truncated。 */
    private fun collectAnswer(driver: AmooScreenDriver, marker: String, start: List<AmooUiNode>): AmooDriveOutcome {
        var last = ""
        var stableSince = 0L
        var best = ""
        val deadline = System.currentTimeMillis() + ANSWER_TIMEOUT_MS
        while (System.currentTimeMillis() < deadline) {
            val nodes = runCatching { driver.dumpAmoo() }.getOrNull() ?: start
            val raw = AmooUiTree.extractAnswerText(nodes, marker)
            if (raw.isNotEmpty()) best = raw
            val now = System.currentTimeMillis()
            AmooLeaseState.renewIfHeld(now)
            stableSince = AmooUiTree.trackStability(raw, last, stableSince, now)
            last = raw
            if (AmooUiTree.isSettled(raw, stableSince, now)) {
                return AmooDriveOutcome(AmooUiTree.stripAnswer(raw, marker), truncated = false)
            }
            Thread.sleep(ANSWER_POLL_MS)
        }
        val answer = AmooUiTree.stripAnswer(best, marker)
        if (answer.isEmpty()) fail(AmooError.ANSWER_TIMEOUT, "时限内没有可读的回答")
        return AmooDriveOutcome(answer, truncated = true)
    }

    private fun fail(error: AmooError, detail: String): Nothing =
        throw LlmTransportException("${error.brief}（$detail）")

    companion object {
        private const val READY_TIMEOUT_MS = 12_000L
        private const val READY_POLL_MS = 400L
        private const val DRAWER_TIMEOUT_MS = 4_000L
        private const val DRAWER_POLL_MS = 400L
        private const val FRESH_TIMEOUT_MS = 8_000L
        private const val FRESH_POLL_MS = 400L
        private const val FRESH_SETTLE_MS = 700L
        /** 侧栏展开后等「新聊天」入画；真机快照里 pill 有约 300ms 的入场位移。 */
        private const val DRAWER_SETTLE_MS = 500L
        /** 新聊天最多点几次：第一次被入场动画吃掉时再点一次。 */
        private const val NEW_CHAT_TRIES = 2
        private const val PROMPT_TIMEOUT_MS = 15_000L
        private const val PROMPT_POLL_MS = 600L
        private const val ANSWER_POLL_MS = 1_200L
        private const val ANSWER_TIMEOUT_MS = 120_000L
    }
}
