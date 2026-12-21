package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONObject

class ModelCapabilitiesTest {
    private val openAi = ModelCapabilityCatalog.PROFILES.getValue(Channel.OPENAI)
    private val adapter = object : ProviderProtocolAdapter {
        override val channel = Channel.OPENAI
        override val capabilities = openAi
    }

    @Test
    fun `三通道协议认证与能力画像显式且未知不冒充支持`() {
        assertEquals(ProviderProtocol.OPENAI_CHAT_COMPAT, openAi.protocol)
        assertEquals(ProviderAuth.API_KEY, openAi.auth)
        assertEquals(CapabilityVerdict.Supported, ModelCapabilityGate.check(openAi, ModelRequestRequirements(tools = true, streaming = true)))
        assertTrue(ModelCapabilityGate.check(openAi, ModelRequestRequirements(vision = true)) is CapabilityVerdict.Unknown)
        val amoo = ModelCapabilityCatalog.PROFILES.getValue(Channel.AMOO)
        assertEquals(CapabilityVerdict.Unsupported("TOOLS"), ModelCapabilityGate.check(amoo, ModelRequestRequirements(tools = true)))
        assertEquals(CapabilityVerdict.Unsupported("STREAMING"), ModelCapabilityGate.check(amoo, ModelRequestRequirements(streaming = true)))
        val local = ModelCapabilityCatalog.PROFILES.getValue(Channel.LOCAL)
        assertEquals(ProviderProtocol.LOCAL_MNN, local.protocol)
        assertEquals(ProviderAuth.LOCAL_FILE, local.auth)
        assertEquals(CapabilityVerdict.Supported, ModelCapabilityGate.check(local, ModelRequestRequirements(streaming = true)))
        assertEquals(CapabilityVerdict.Unsupported("VISION"), ModelCapabilityGate.check(local, ModelRequestRequirements(vision = true)))
    }

    @Test
    fun `上下文上限与缺适配器只落确定性路径不换通道`() {
        val limited = openAi.copy(contextWindowTokens = 100)
        val registry = ProviderAdapterRegistry(listOf(object : ProviderProtocolAdapter {
            override val channel = Channel.OPENAI
            override val capabilities = limited
        }))
        assertEquals(
            ProviderExecutionPlan.Deterministic("UNSUPPORTED:CONTEXT_LIMIT"),
            ProviderPlanner.plan(Channel.OPENAI, ModelRequestRequirements(contextTokens = 101), registry),
        )
        assertEquals(
            ProviderExecutionPlan.Deterministic("ADAPTER_MISSING"),
            ProviderPlanner.plan(Channel.STUDIO, ModelRequestRequirements(), registry),
        )
        assertEquals(
            ProviderExecutionPlan.Deterministic("NOT_CONFIGURED"),
            ProviderPlanner.plan(Channel.OPENAI, ModelRequestRequirements(), registry, ready = false),
        )
    }

    @Test
    fun `重复适配器与通道能力错配拒绝注册`() {
        assertThrows(IllegalArgumentException::class.java) { ProviderAdapterRegistry(listOf(adapter, adapter)) }
        val wrong = object : ProviderProtocolAdapter {
            override val channel = Channel.OPENAI
            override val capabilities = openAi.copy(channel = Channel.STUDIO)
        }
        assertThrows(IllegalArgumentException::class.java) { ProviderAdapterRegistry(listOf(wrong)) }
    }

    @Test
    fun `未配置认证网络服务端限流与坏请求分档不合并`() {
        assertEquals(ProviderFailureKind.NOT_CONFIGURED, ProviderFailureClassifier.classify(false, FailureKind.AUTH).kind)
        assertEquals(ProviderFailureKind.AUTH, ProviderFailureClassifier.classify(true, FailureKind.AUTH, 401).kind)
        assertEquals(ProviderFailureKind.NETWORK, ProviderFailureClassifier.classify(true, FailureKind.TIMEOUT).kind)
        assertEquals(ProviderFailureKind.SERVER, ProviderFailureClassifier.classify(true, FailureKind.SERVER, 503).kind)
        assertEquals(ProviderFailureKind.RATE_LIMIT, ProviderFailureClassifier.classify(true, FailureKind.RATE_LIMIT, 429).kind)
        assertEquals(ProviderFailureKind.BAD_REQUEST, ProviderFailureClassifier.classify(true, FailureKind.BAD_REQUEST, 400).kind)
        assertEquals(ProviderFailureKind.CONTEXT_LIMIT, ProviderFailureClassifier.classify(true, FailureKind.CONTEXT_TOO_LONG, 400).kind)
    }

    @Test
    fun `能力画像只读行把 UNKNOWN 念成未确认且不改计划`() {
        val rows = ProviderCapabilityWording.rows(openAi).toMap()
        assertEquals("OpenAI 兼容（chat）", rows["协议"])
        assertEquals("API Key", rows["认证"])
        assertEquals("未声明", rows["上下文窗口"])
        assertEquals("支持", rows["工具调用"])
        assertEquals("未确认", rows["视觉"])
        assertEquals("支持", rows["流式"])
        val localRows = ProviderCapabilityWording.rows(ModelCapabilityCatalog.PROFILES.getValue(Channel.LOCAL)).toMap()
        assertEquals("本机 MNN（文本）", localRows["协议"])
        assertEquals("本机模型文件", localRows["认证"])
        assertEquals("支持", localRows["流式"])
        assertEquals("不支持", localRows["视觉"])
    }

    @Test
    fun `失败文案七档分离且不拼接原始异常正文`() {
        assertEquals("模型通道未配置或尚未就绪", ProviderFailureWording.message(false, "HTTP 401 secret"))
        val cases = mapOf(
            "HTTP 401 secret" to "认证被拒绝",
            "HTTP 429 secret" to "限流",
            "HTTP 503 secret" to "服务端错误",
            "HTTP 400 secret" to "拒绝了这次请求",
            "HTTP 400 context_length secret" to "上下文上限",
            "模型连接失败 secret" to "网络连接失败",
            "模型通道超时 secret" to "模型通道超时",
        )
        for ((raw, want) in cases) {
            val message = ProviderFailureWording.message(true, raw)
            assertTrue("错误文案没归到 $want：$message", message.contains(want))
            assertFalse("错误文案泄漏了原始后缀：$message", message.contains("secret"))
        }
        assertEquals("调用已取消", ProviderFailureWording.message(true, "调用已取消"))
        assertFalse(ProviderFailureWording.message(true, "unknown secret").contains("secret"))
    }

    @Test
    fun `诊断能力摘要只收画像不含端点或凭据`() {
        val summary = ModelCapabilityDiagnostics.summary(openAi)
        val json = JSONObject(ModelCapabilityDiagnostics.json(summary))
        assertEquals("OPENAI", json.getString("channel"))
        assertEquals("OPENAI_CHAT_COMPAT", json.getString("protocol"))
        assertEquals("API_KEY", json.getString("auth"))
        assertEquals("UNKNOWN", json.getString("vision"))
        assertTrue(json.isNull("contextWindowTokens"))
        for (forbidden in listOf("apiKey", "baseUrl", "Authorization", "secret", "modelName")) {
            assertFalse("诊断摘要出现敏感/无关字段：$forbidden", json.has(forbidden))
        }
    }
}
