package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 设备能力纯契约判据（D-061 DC-1/2 ＋批 CS-a DC-3）。钉四件事：路由正确、三态不混同、
 * 措辞每档各句且不编成功、注册形状与引擎同源且没接通的不许演成已接通。
 */
class DeviceCapTest {

    @Test
    fun `分享路由按MIME与扩展名分流且其余拒`() {
        assertEquals(DeviceCap.ShareRoute.IMAGE, DeviceCap.routeShare("image/png", null))
        assertEquals(DeviceCap.ShareRoute.IMAGE, DeviceCap.routeShare(null, "a.png"))
        assertEquals(DeviceCap.ShareRoute.IMAGE, DeviceCap.routeShare(null, "a.jpg"))
        assertEquals(DeviceCap.ShareRoute.TABLE, DeviceCap.routeShare("text/csv", null))
        assertEquals(DeviceCap.ShareRoute.TABLE, DeviceCap.routeShare(null, "a.xlsx"))
        assertEquals(DeviceCap.ShareRoute.TEXT, DeviceCap.routeShare("text/plain", null))
        assertEquals(DeviceCap.ShareRoute.TEXT, DeviceCap.routeShare(null, "note.md"))
        assertEquals(DeviceCap.ShareRoute.UNSUPPORTED, DeviceCap.routeShare("application/pdf", null))
        assertEquals(DeviceCap.ShareRoute.UNSUPPORTED, DeviceCap.routeShare(null, null))
    }

    @Test
    fun `分享 URI 只收系统 content 协议且措辞可读`() {
        assertTrue(DeviceCap.shareUriAllowed("content"))
        assertFalse(DeviceCap.shareUriAllowed("file"))
        assertFalse(DeviceCap.shareUriAllowed("http"))
        assertFalse(DeviceCap.shareUriAllowed(null))
        assertTrue(DeviceCapWording.Share.UNTRUSTED_URI.contains("content://"))
    }

    @Test
    fun `剪贴板三态不混同且后台不读`() {
        assertEquals(DeviceCap.Receipt.Gap(DeviceCap.Cause.NO_PERMISSION), DeviceCap.clipboardReceipt(false, false, "x"))
        assertEquals(DeviceCap.Receipt.Gap(DeviceCap.Cause.NO_PERMISSION), DeviceCap.clipboardReceipt(true, true, "x"))
        assertEquals(DeviceCap.Receipt.Empty, DeviceCap.clipboardReceipt(true, false, null))
        assertEquals(DeviceCap.Receipt.Value("x"), DeviceCap.clipboardReceipt(true, false, "x"))
    }

    @Test
    fun `通知只在后台且done或partial发且cancelled不编成功`() {
        assertTrue(DeviceCap.notifyDecision(true, "done"))
        assertTrue(DeviceCap.notifyDecision(true, "partial"))
        assertFalse(DeviceCap.notifyDecision(false, "done"))
        assertFalse(DeviceCap.notifyDecision(true, "cancelled"))
        assertFalse(DeviceCap.notifyDecision(true, "liveness_lost"))
        assertFalse(DeviceCap.notifyDecision(true, "failed"))
    }

    @Test
    fun `措辞每档各句且读不到不折成空`() {
        val empty = DeviceCapWording.Clipboard.receipt(DeviceCap.Receipt.Empty)
        val gap = DeviceCapWording.Clipboard.receipt(DeviceCap.Receipt.Gap(DeviceCap.Cause.NO_PERMISSION))
        val value = DeviceCapWording.Clipboard.receipt(DeviceCap.Receipt.Value("x"))
        assertEquals("三档三句话", 3, listOf(empty, gap, value).toSet().size)
        assertTrue("空要说空：$empty", empty.contains("空"))
        assertFalse("缺口不假装空：$gap", gap.contains("现在是空的"))
        assertTrue("缺口说读不了：$gap", gap.contains("读不了"))
    }

    @Test
    fun `通知措辞cancelled与liveness不写成成功`() {
        val cancelled = DeviceCapWording.Notify.body("cancelled")
        val lost = DeviceCapWording.Notify.body("liveness_lost")
        val done = DeviceCapWording.Notify.body("done")
        assertFalse(cancelled.contains("完成"))
        assertFalse(lost.contains("完成"))
        assertFalse("通知不许指认已退役的引擎：$lost", lost.contains("引擎"))
        assertTrue(done.contains("完成"))
        assertNotEquals(cancelled, done)
    }

    /**
     * 批 CS-a（DC-3 注册形状）。这四条问的是**形状本身**：动词全上账、词汇只用引擎那三档、
     * 确认位是派生不是另写一份、没生产者的动词过不了总闸。
     * producer 字符串指向的文件在不在场由 ci-probe 那侧读盘核对（JVM 单测不知道仓库根在哪）。
     */
    @Test
    fun `注册表覆盖六个动词且只用引擎的档位词汇`() {
        val risks = setOf("low", "medium", "high")
        val surfaces = setOf("catalog", "builtin", "agent")
        assertEquals("Verb 枚举加了档就必须同批改注册表与这张账", 6, DeviceCap.Verb.values().size)
        for (verb in DeviceCap.Verb.values()) {
            val d = DeviceCap.declaration(verb)
            assertTrue("$verb 的 riskLevel=${d.riskLevel} 不在引擎三档里", risks.contains(d.riskLevel))
            assertTrue("$verb 的 surface=${d.surface} 不在引擎三档里", surfaces.contains(d.surface))
            assertEquals("$verb 的 execType 必须钉在 LOCAL", DeviceCap.EXEC_LOCAL, d.execType)
        }
    }

    @Test
    fun `有生产者的五个可绑而 CAPTURE_SCREEN 不可绑`() {
        val bound = setOf(
            DeviceCap.Verb.READ_CLIPBOARD, DeviceCap.Verb.RECEIVE_SHARE,
            DeviceCap.Verb.CAPTURE_CAMERA, DeviceCap.Verb.NOTIFY_REPORT,
            DeviceCap.Verb.READ_SCREEN,
        )
        for (verb in DeviceCap.Verb.values()) {
            val d = DeviceCap.declaration(verb)
            assertEquals("$verb 的可绑性与『有没有生产者』不同源", bound.contains(verb), d.bindable)
            val p = d.producer
            if (d.bindable) assertTrue("$verb 的 producer 要指到具体 .kt", p != null && p.contains(".kt"))
            else assertTrue("$verb 没实现就不许有出处", p == null)
        }
    }

    @Test
    fun `需要确认只由riskLevel派生不在别处再声明`() {
        for (verb in DeviceCap.Verb.values()) {
            val d = DeviceCap.declaration(verb)
            assertEquals("$verb 的确认位不是 riskLevel 的派生", d.riskLevel != DeviceCap.Risk.LOW, d.needsConfirmation)
        }
        assertTrue(DeviceCap.declaration(DeviceCap.Verb.READ_CLIPBOARD).needsConfirmation)
        assertFalse(DeviceCap.declaration(DeviceCap.Verb.RECEIVE_SHARE).needsConfirmation)
        assertFalse(DeviceCap.declaration(DeviceCap.Verb.NOTIFY_REPORT).needsConfirmation)
    }

    @Test
    fun `没有生产者的动词递进文本也给缺口不演成已接通`() {
        val gap = DeviceCap.Receipt.Gap(DeviceCap.Cause.NOT_RUN)
        assertEquals("CAPTURE_SCREEN 今天没有实现，递进来什么都只许是缺口", gap, DeviceCap.receiptFor(DeviceCap.Verb.CAPTURE_SCREEN, "屏上有一张表"))
        assertEquals(gap, DeviceCap.receiptFor(DeviceCap.Verb.CAPTURE_SCREEN, null))
        // READ_SCREEN 已由无障碍只读服务接通：递进文本按 Value 交付，不再一律缺口。
        assertEquals(DeviceCap.Receipt.Value("屏上有一张表"), DeviceCap.receiptFor(DeviceCap.Verb.READ_SCREEN, "屏上有一张表"))
        assertEquals(DeviceCap.Receipt.Empty, DeviceCap.receiptFor(DeviceCap.Verb.READ_SCREEN, null))
        assertEquals(DeviceCap.Receipt.Value("x"), DeviceCap.receiptFor(DeviceCap.Verb.READ_CLIPBOARD, "x"))
        assertEquals(DeviceCap.Receipt.Empty, DeviceCap.receiptFor(DeviceCap.Verb.READ_CLIPBOARD, null))
    }
}
