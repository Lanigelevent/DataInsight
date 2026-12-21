package zcx.datainsight.platform.amoo

import org.junit.Assert.assertEquals
import org.junit.Test

/** 协议 §5 兜底三条：任一命中即拒跑；读不到 ≠ 空闲，按 Unknown 拒跑。 */
class AmooFallbackTest {

    private fun signals(
        foreground: String? = AmooFallback.SELF_PKG,
        draft: Boolean? = false,
        overlay: Boolean? = false,
    ) = FallbackSignals(foreground, draft, overlay)

    private fun blocked(verdict: FallbackVerdict): AmooError =
        (verdict as FallbackVerdict.Blocked).error

    @Test
    fun `前台是自己或 AMOO 且其余干净 ⇒ Clear`() {
        assertEquals(FallbackVerdict.Clear, AmooFallback.evaluate(signals(AmooFallback.SELF_PKG)))
        assertEquals(FallbackVerdict.Clear, AmooFallback.evaluate(signals(AmooFallback.AMOO_PKG)))
    }

    @Test
    fun `前台是别的应用 ⇒ DEVICE_BUSY`() {
        assertEquals(AmooError.DEVICE_BUSY, blocked(AmooFallback.evaluate(signals("com.example.other"))))
    }

    @Test
    fun `AMOO 输入框已有草稿 ⇒ INPUT_BUSY`() {
        val v = AmooFallback.evaluate(signals(AmooFallback.AMOO_PKG, draft = true))
        assertEquals(AmooError.INPUT_BUSY, blocked(v))
    }

    @Test
    fun `屏上有外来无障碍遮罩 ⇒ DEVICE_BUSY`() {
        val v = AmooFallback.evaluate(signals(AmooFallback.AMOO_PKG, overlay = true))
        assertEquals(AmooError.DEVICE_BUSY, blocked(v))
    }

    @Test
    fun `任一信号读不到 ⇒ Unknown（不折成空闲）`() {
        assertEquals(FallbackVerdict.Unknown, AmooFallback.evaluate(null))
        assertEquals(FallbackVerdict.Unknown, AmooFallback.evaluate(signals(foreground = null)))
        assertEquals(FallbackVerdict.Unknown, AmooFallback.evaluate(signals(draft = null)))
        assertEquals(FallbackVerdict.Unknown, AmooFallback.evaluate(signals(overlay = null)))
    }

    @Test
    fun `前台先判：别的前台即使草稿为空也回 DEVICE_BUSY`() {
        val v = AmooFallback.evaluate(signals(foreground = "com.example.other", draft = true, overlay = true))
        assertEquals(AmooError.DEVICE_BUSY, blocked(v))
    }
}
