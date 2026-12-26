package zcx.datainsight.platform.agent

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** 官方公共目录（models.dev）映射、解析与失败分档；不含任何端点凭据。 */
class OfficialModelCatalogTest {
    @Test
    fun `预设与端点主机都映射到官方目录提供商`() {
        assertEquals("openai", OfficialModelCatalog.providerFor("openai", "https://api.openai.com/v1"))
        assertEquals("alibaba-cn", OfficialModelCatalog.providerFor("qwen", "https://dashscope.aliyuncs.com/compatible-mode/v1"))
        assertEquals("deepseek", OfficialModelCatalog.providerFor("deepseek", "https://api.deepseek.com/v1"))
        assertEquals("togetherai", OfficialModelCatalog.providerFor("together", "https://api.together.xyz/v1"))
        assertEquals("moonshotai-cn", OfficialModelCatalog.providerFor("kimi", "https://api.moonshot.cn/v1"))
    }

    @Test
    fun `端点主机优先且覆盖百炼三类接入`() {
        assertEquals(
            "alibaba-token-plan-cn",
            OfficialModelCatalog.providerFor("custom", "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"),
        )
        assertEquals(
            "alibaba-token-plan-cn",
            OfficialModelCatalog.providerFor("custom", "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1"),
        )
        assertEquals(
            "alibaba-coding-plan-cn",
            OfficialModelCatalog.providerFor("custom", "https://coding.dashscope.aliyuncs.com/v1"),
        )
        assertEquals("stepfun-step-plan", OfficialModelCatalog.providerFor("stepfun", "https://api.stepfun.com/step_plan/v1"))
        assertEquals("stepfun", OfficialModelCatalog.providerFor("stepfun", "https://api.stepfun.com/v1"))
        assertEquals("zhipuai", OfficialModelCatalog.providerFor("custom", "https://open.bigmodel.cn/api/paas/v4"))
    }

    @Test
    fun `未知路由不提供官方目录入口`() {
        assertNull(OfficialModelCatalog.providerFor("custom", "https://gateway.example/v1"))
        assertNull(OfficialModelCatalog.providerFor("custom", "not a url"))
        assertNull(OfficialModelCatalog.providerFor("ollama", "http://127.0.0.1:11434/v1"))
    }

    @Test
    fun `解析官方目录保留能力并跳过已退役与非对话模型`() {
        val json = """
            {"alibaba-token-plan-cn":{"models":{
              "qwen4-max":{"name":"Qwen4 Max","limit":{"context":1000000,"output":262144},
                "modalities":{"input":["text","image"],"output":["text"]},
                "reasoning_options":[{"type":"toggle"},{"type":"effort","values":["none","low","high","xhigh"]}]},
              "qwen-image-2.0":{"type":"image","name":"Qwen Image 2.0",
                "modalities":{"input":["text","image"],"output":["image"]}},
              "retired":{"name":"Retired","status":"deprecated"},
              "decision-model":{"name":"Decision","limit":{"context":0,"output":0}}
            }}}
        """.trimIndent()
        val entries = OfficialModelCatalog.parseRegistry(json, "alibaba-token-plan-cn")
        assertEquals(listOf("qwen4-max", "decision-model"), entries.map { it.id })
        val model = entries.first()
        assertEquals("Qwen4 Max", model.name)
        assertEquals(1_000_000, model.contextTokens)
        assertEquals(262_144, model.maxTokens)
        assertEquals(listOf("text", "image"), model.inputModalities)
        assertEquals(listOf("none", "low", "high", "xhigh"), model.reasoningEfforts)
        assertEquals(setOf(ModelOrigin.OFFICIAL), model.origins)
        assertEquals(ModelCategory.CHAT, model.category)
        assertEquals(ModelCategory.DECISION, entries[1].category)
        assertEquals(setOf(ModelOrigin.OFFICIAL), entries[1].origins)
    }

    @Test
    fun `官方目录坏形状或缺少提供商时受控失败`() {
        assertError("BAD_RESPONSE") { OfficialModelCatalog.parseRegistry("not json", "openai") }
        assertError("CATALOG_NOT_FOUND") { OfficialModelCatalog.parseRegistry("{}", "openai") }
        assertError("BAD_RESPONSE") { OfficialModelCatalog.parseRegistry("""{"openai":{}}""", "openai") }
    }

    @Test
    fun `拉取请求固定目录地址且成功返回模型`() {
        var requested: String? = null
        val outcome = OfficialModelCatalog.fetch("qwen-token-plan", QwenAccessMode.TOKEN_PLAN.baseUrl) { url ->
            requested = url
            200 to """{"alibaba-token-plan-cn":{"models":{"qwen4-max":{"name":"Qwen4 Max"}}}}"""
        }
        assertEquals(OfficialModelCatalog.URL, requested)
        assertTrue(outcome is OfficialCatalogOutcome.Listed)
        assertEquals(listOf("qwen4-max"), (outcome as OfficialCatalogOutcome.Listed).entries.map { it.id })
    }

    @Test
    fun `官方目录失败按网络与状态码分档且不泄露正文`() {
        val http = OfficialModelCatalog.fetch("openai", "https://api.openai.com/v1") { 503 to "secret-body" }
        assertTrue(http is OfficialCatalogOutcome.Failed)
        assertEquals("HTTP_ERROR", (http as OfficialCatalogOutcome.Failed).code)
        assertEquals(503, http.status)
        assertTrue(!http.message.contains("secret-body"))

        val network = OfficialModelCatalog.fetch("openai", "https://api.openai.com/v1") { throw IOException("timeout") }
        assertEquals("NETWORK", (network as OfficialCatalogOutcome.Failed).code)
        assertTrue(network.message.contains("timeout"))

        val unknown = OfficialModelCatalog.fetch("custom", "https://gateway.example/v1") { 200 to "{}" }
        assertEquals("CATALOG_NOT_FOUND", (unknown as OfficialCatalogOutcome.Failed).code)
    }

    private fun assertError(code: String, block: () -> Unit) {
        try {
            block()
            fail("应抛出 OfficialCatalogError($code)")
        } catch (e: OfficialCatalogError) {
            assertEquals(code, e.code)
        }
    }
}
