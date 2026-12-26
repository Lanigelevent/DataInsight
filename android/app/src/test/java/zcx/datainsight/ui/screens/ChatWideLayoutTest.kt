package zcx.datainsight.ui.screens

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatWideLayoutTest {
    @Test
    fun `宽屏阈值 840dp 才启用双栏`() {
        assertFalse(wideChatEnabled(839))
        assertTrue(wideChatEnabled(840))
        assertTrue(wideChatEnabled(1200))
    }
}
