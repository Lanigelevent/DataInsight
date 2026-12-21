package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 接入面汇合层（批 CW-2 · 任务 #27 的四格生产者）。
 * 四条各钉一件事：认不出就是没选 · 四个生产者不许互相错位 · Key 的三态只有一态算"已配置" ·
 * "选了但没就绪"点名的必须是真缺的那一样。
 */
class ModelAccessTest {

    @Test
    fun `通道认不出就是没选，不猜一个最像的`() {
        assertEquals(Channel.OPENAI, ModelAccess.channel("openai"))
        assertEquals(Channel.STUDIO, ModelAccess.channel("  Studio "))
        assertEquals(Channel.AMOO, ModelAccess.channel("amoo"))
        assertEquals(Channel.AMOO, ModelAccess.channel(ModelAccess.channelRaw(Channel.AMOO)))
        assertNull("gpt 不是本仓的通道名", ModelAccess.channel("gpt"))
        assertNull(ModelAccess.channel(""))
        assertNull(ModelAccess.channel(null))
        assertEquals("", ModelAccess.channelRaw(null))
    }

    @Test
    fun `四个生产者各占各的位不错位`() {
        val r = ModelAccess.readiness(
            key = KeyReceipt.Present("abcdef012345", "sk-abcdefghijklmnop"),
            studioReady = false,
            accessibilityOn = true,
            amooInstalled = false,
        )
        assertTrue(r.keyConfigured)
        assertFalse("Studio 的配置源还没接进进程内：这一位今天恒 false", r.studioLoggedIn)
        assertTrue(r.accessibilityOn)
        assertFalse(r.amooInstalled)
    }

    @Test
    fun `Key 读不出来不等于已配置也不等于没配过`() {
        val unreadable = ModelAccess.readiness(KeyReceipt.Unreadable("解不开"), false, false, false)
        assertFalse("读不出来不许算成已就绪", unreadable.keyConfigured)
        assertFalse(ModelAccess.readiness(KeyReceipt.Absent, false, false, false).keyConfigured)
        assertTrue(ModelAccess.readiness(KeyReceipt.Present("f", "k"), false, false, false).keyConfigured)
    }

    @Test
    fun `选了没就绪时点名的就是真缺那一样`() {
        val none = ModelAccess.readiness(KeyReceipt.Absent, false, false, false)
        assertEquals("选了 API Key 通道但还没填 Key", deterministic(ModelChannels.plan(Channel.OPENAI, none)))
        assertEquals(
            "选了 Step Studio 通道但还没有可用的登录态：请先在设置里登录或粘贴登录态",
            deterministic(ModelChannels.plan(Channel.STUDIO, none)),
        )
        assertEquals(
            "这台手机没有安装 AMOO：这一路仍可选，但驱动会停在「打开目标应用」这一步，装好后重试",
            deterministic(ModelChannels.plan(Channel.AMOO, none.copy(amooBridgeEnabled = true))),
        )
        val installedOnly = ModelAccess.readiness(KeyReceipt.Absent, false, false, true).copy(amooBridgeEnabled = true)
        assertEquals("本应用的无障碍服务没有开启：AMOO 靠它读屏，先去系统设置里开启", deterministic(ModelChannels.plan(Channel.AMOO, installedOnly)))
    }

    @Test
    fun `实验功能开关关着时 AMOO 只报 BLOCKED 原因`() {
        val flagOff = ModelAccess.readiness(KeyReceipt.Absent, false, true, true)
        val reason = deterministic(ModelChannels.plan(Channel.AMOO, flagOff))
        assertTrue(reason!!.contains("实验功能开关未启用"))
        assertTrue(reason.contains("-PamooBridge=true"))
    }

    @Test
    fun `AMOO 齐了也只走事实叙述，不冒充能吃下整份报告`() {
        val ready = ModelAccess.readiness(KeyReceipt.Absent, false, true, true).copy(amooBridgeEnabled = true)
        val plan = ModelChannels.plan(Channel.AMOO, ready)
        assertTrue("AMOO 的画像 carriesClassic=false", plan is ChannelPlan.FactNarration)
        assertEquals(Channel.AMOO, (plan as ChannelPlan.FactNarration).channel)
        val keyReady = ModelAccess.readiness(KeyReceipt.Present("f", "sk-abcdefghijklmnop"), false, false, false)
        assertTrue(ModelChannels.plan(Channel.OPENAI, keyReady) is ChannelPlan.Classic)
    }

    @Test
    fun `本机模型就绪走 classic 未就绪点名`() {
        val ready = ModelAccess.readiness(KeyReceipt.Absent, false, false, false).copy(localModelReady = true)
        assertTrue(ModelChannels.plan(Channel.LOCAL, ready) is ChannelPlan.Classic)
        val missing = ready.copy(localModelReady = false)
        assertEquals(
            "本机模型未下载或未校验：去设置页「本机模型」下载并校验",
            deterministic(ModelChannels.plan(Channel.LOCAL, missing)),
        )
    }

    @Test
    fun `通道短名与整名各司其职`() {
        assertEquals("服务商 API", ModelChannels.shortLabel(Channel.OPENAI))
        assertEquals("Studio", ModelChannels.shortLabel(Channel.STUDIO))
        assertEquals("AMOO", ModelChannels.shortLabel(Channel.AMOO))
        assertNotEquals("短名是给横排用的，整名留给报告与回执", Channel.AMOO.label, ModelChannels.shortLabel(Channel.AMOO))
        assertTrue(Channel.values().map { ModelChannels.shortLabel(it) }.distinct().size == Channel.values().size)
    }

    @Test
    fun `无需 Key 的 OpenAI 兼容服务也能就绪`() {
        val ready = ModelAccess.readiness(KeyReceipt.Absent, false, false, false).copy(openAiReady = true)
        assertFalse(ready.keyConfigured)
        assertTrue(ready.openAiReady)
        assertTrue(ModelChannels.plan(Channel.OPENAI, ready) is ChannelPlan.Classic)
    }

    private fun deterministic(plan: ChannelPlan): String? = (plan as? ChannelPlan.Deterministic)?.reason
}
