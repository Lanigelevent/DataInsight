package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceCapApprovalTest {

    @Test
    fun `低风险放行、中风险先问、未接通拒绝`() {
        assertEquals(ApprovalDecision.ALLOW, DeviceCapApproval.decide(DeviceCap.Verb.NOTIFY_REPORT))
        assertEquals(ApprovalDecision.ASK, DeviceCapApproval.decide(DeviceCap.Verb.READ_CLIPBOARD))
        assertEquals(ApprovalDecision.DENY, DeviceCapApproval.decide(DeviceCap.Verb.CAPTURE_SCREEN))
    }

    @Test
    fun `队列：待批-允许-可执行；拒绝与未接通都不可执行`() {
        val queue = ApprovalQueue()
        val ask = queue.request(DeviceCap.Verb.READ_CLIPBOARD)
        assertEquals(ApprovalDecision.ASK, ask.decision)
        assertTrue(queue.pending().any { it.id == ask.id })
        assertFalse(queue.mayRun(DeviceCap.Verb.READ_CLIPBOARD, ask.id))

        assertTrue(queue.decide(ask.id, true).ok)
        assertTrue(queue.mayRun(DeviceCap.Verb.READ_CLIPBOARD, ask.id))
        assertTrue(queue.pending().isEmpty())

        val denied = queue.request(DeviceCap.Verb.READ_CLIPBOARD)
        assertTrue(queue.decide(denied.id, false).ok)
        assertFalse(queue.mayRun(DeviceCap.Verb.READ_CLIPBOARD, denied.id))

        val low = queue.request(DeviceCap.Verb.NOTIFY_REPORT)
        assertEquals(ApprovalDecision.ALLOW, low.decision)
        assertTrue(queue.mayRun(DeviceCap.Verb.NOTIFY_REPORT))

        val blocked = queue.request(DeviceCap.Verb.CAPTURE_SCREEN)
        assertEquals(ApprovalDecision.DENY, blocked.decision)
        assertFalse(queue.mayRun(DeviceCap.Verb.CAPTURE_SCREEN, blocked.id))
    }

    @Test
    fun `ScreenDigest 去空去重并截断`() {
        val digest = ScreenDigest.digest(
            listOf(ScreenNode("门店"), ScreenNode("  "), ScreenNode("门店"), ScreenNode("销售额")),
        )
        assertEquals("门店 ｜ 销售额", digest)
        assertEquals(3, ScreenDigest.digest(listOf(ScreenNode("门店"), ScreenNode("销售额")), maxChars = 3).length)
    }
}
