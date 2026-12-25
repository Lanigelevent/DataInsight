package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class EgressConsentTest {
    private val ready = ChannelReadiness(true, true, true, true).copy(amooBridgeEnabled = true)

    @Test
    fun `同意绑定地址版本样本范围和载荷不只是通道名`() {
        val preview = EgressConsent.preview(DatasetIdentity("ds_test", "version1"), Channel.OPENAI, "https://a.invalid/v1", "金额 120", false)
        val granted = setOf(EgressConsent.key(preview))
        assertFalse(EgressConsent.needsConsent(granted, preview))
        val changes = listOf(
            preview.copy(destination = "https://b.invalid/v1"), preview.copy(datasetDigest = "version2"),
            preview.copy(channel = Channel.STUDIO), preview.copy(includesSampleRows = true),
            preview.copy(text = "金额 120\n原始样本行"), preview.copy(datasetId = "ds_other"),
        )
        for (current in changes) assertTrue(EgressConsent.needsConsent(granted, current))
    }

    @Test
    fun `只预览打码后的原文并说明AMOO历史副作用`() {
        val preview = EgressConsent.preview(DatasetIdentity("ds_test", "v1"), Channel.AMOO, null,
            "手机 13812345678 邮箱 person@example.invalid", false)
        assertEquals(2, preview.masked)
        assertFalse(preview.text.contains("13812345678"))
        assertFalse(preview.text.contains("person@example.invalid"))
        assertTrue(preview.destination.contains("AMOO 对话历史"))
    }

    @Test
    fun `接收地址缺失或含凭据必须拒绝不是当成合法地址`() {
        for (address in listOf(null, "https://u:pw@example.invalid/v1", "https://a.invalid/v1?key=secret")) {
            assertTrue(runCatching { EgressConsent.preview(DatasetIdentity("ds", "v"), Channel.OPENAI, address, "x", false) }.isFailure)
        }
    }

    @Test
    fun `外发同意闸只拦远端通道 本机与确定性不出站`() {
        org.junit.Assert.assertNull(EgressPolicy.egressChannel(ChannelPlan.Deterministic(null)))
        org.junit.Assert.assertNull(EgressPolicy.egressChannel(ChannelPlan.Classic(Channel.LOCAL)))
        assertEquals(Channel.OPENAI, EgressPolicy.egressChannel(ChannelPlan.Classic(Channel.OPENAI)))
        assertEquals(Channel.STUDIO, EgressPolicy.egressChannel(ChannelPlan.Classic(Channel.STUDIO)))
        assertEquals(Channel.AMOO, EgressPolicy.egressChannel(ChannelPlan.FactNarration(Channel.AMOO)))
    }

    @Test
    fun `选定通道不就绪不换通道AMOO明确走事实叙述`() {
        assertEquals(ChannelPlan.Deterministic(null), ModelChannels.plan(null, ready))
        val missing = ModelChannels.plan(Channel.OPENAI, ready.copy(keyConfigured = false, openAiReady = false)) as ChannelPlan.Deterministic
        assertTrue(missing.reason!!.contains("Key"))
        assertEquals(ChannelPlan.FactNarration(Channel.AMOO), ModelChannels.plan(Channel.AMOO, ready))
        assertEquals(ChannelPlan.Classic(Channel.STUDIO), ModelChannels.plan(Channel.STUDIO, ready))
    }
}
