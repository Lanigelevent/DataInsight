package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

class ActiveClientsTest {
    private class Fake : CancellableLlmClient {
        var canceled = 0
        override fun cancelActive() { canceled++ }
    }

    @Test
    fun `cancel 只取消指定工作流槽位，不影响并发中的其他通道`() {
        val slots = ActiveClients()
        val analysis = Fake()
        val followup = Fake()
        val summary = Fake()
        val textFollowup = Fake()
        slots.register(ActiveClients.Slot.ANALYSIS, analysis)
        slots.register(ActiveClients.Slot.FOLLOWUP, followup)
        slots.register(ActiveClients.Slot.TEXT_SUMMARY, summary)
        slots.register(ActiveClients.Slot.TEXT_FOLLOWUP, textFollowup)
        slots.cancel(ActiveClients.Slot.TEXT_SUMMARY)
        assertEquals(1, summary.canceled)
        assertEquals(0, analysis.canceled)
        assertEquals(0, followup.canceled)
        assertEquals(0, textFollowup.canceled)
        assertNull(slots.current(ActiveClients.Slot.TEXT_SUMMARY))
        assertSame(analysis, slots.current(ActiveClients.Slot.ANALYSIS))
        assertSame(followup, slots.current(ActiveClients.Slot.FOLLOWUP))
        assertSame(textFollowup, slots.current(ActiveClients.Slot.TEXT_FOLLOWUP))
    }

    @Test
    fun `clear 只清自己登记的客户端，槽位已被替换时不误清`() {
        val slots = ActiveClients()
        val old = Fake()
        val newer = Fake()
        slots.register(ActiveClients.Slot.ANALYSIS, old)
        slots.register(ActiveClients.Slot.ANALYSIS, newer)
        slots.clear(ActiveClients.Slot.ANALYSIS, old)
        assertSame(newer, slots.current(ActiveClients.Slot.ANALYSIS))
        slots.clear(ActiveClients.Slot.ANALYSIS, newer)
        assertNull(slots.current(ActiveClients.Slot.ANALYSIS))
    }
}
