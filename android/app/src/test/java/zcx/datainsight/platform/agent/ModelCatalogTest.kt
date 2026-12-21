package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 模型列表的地址、归因与多形状解析；坏回执不再被洗成“空清单”。 */
class ModelCatalogTest {

    private val base = "https://api.example.com/v1"
    private val key = "sk-abcdefghijklmnop"

    private fun stub(code: Int, body: String) = HttpGet { _, _ -> code to body }

    @Test
    fun `认证HTTP与接口不支持各自归因`() {
        assertEquals(CatalogOutcome.Auth(401), ModelCatalog.classify(401, ""))
        assertEquals(CatalogOutcome.Auth(403), ModelCatalog.classify(403, ""))
        assertEquals(CatalogOutcome.HttpError(500), ModelCatalog.classify(500, "boom"))
        assertTrue(ModelCatalog.classify(404, "") is CatalogOutcome.Unsupported)
    }

    @Test
    fun `连不上归网络且那句里不许出现Key`() {
        val boom = HttpGet { _, _ -> throw java.io.IOException("connect timed out") }
        val outcome = ModelCatalog.fetch(boom, base, key)
        assertTrue(outcome is CatalogOutcome.Network)
        val sentence = ModelCatalog.wording(outcome)
        assertTrue("要说超时：$sentence", sentence.contains("connect timed out"))
        assertTrue("要劝人别去重填 Key：$sentence", sentence.contains("别去重填密钥"))
    }

    @Test
    fun `没配置就当场拦住不发请求`() {
        var calls = 0
        val counting = HttpGet { _, _ -> calls += 1; 200 to "{}" }
        val noKey = ModelCatalog.fetch(counting, base, "短")
        assertTrue(noKey is CatalogOutcome.NotConfigured)
        val badBase = ModelCatalog.fetch(counting, "http://api.example.com", key)
        assertTrue(badBase is CatalogOutcome.NotConfigured)
        assertEquals("没就绪就是没发出去：一次都不许打", 0, calls)
    }

    @Test
    fun `无需Key的服务可以列目录且空Key不发认证头`() {
        var auth: String? = "not-called"
        val get = HttpGet { _, bearer -> auth = bearer; 200 to """{"data":[{"id":"local"}]}""" }
        val outcome = ModelCatalog.fetch(get, "http://127.0.0.1:11434/v1", "", requiresKey = false)
        assertEquals(CatalogOutcome.Listed(listOf("local")), outcome)
        assertEquals("", auth)
    }

    @Test
    fun `实时清单兼容多种形状且坏形状不是空清单`() {
        assertEquals(
            listOf("a-model", "b-model"),
            ModelCatalog.modelsOf("""{"data":[{"id":"b-model"},{"id":"a-model"},{"id":"b-model"}]}"""),
        )
        assertEquals(listOf("a", "b"), ModelCatalog.modelsOf("""{"models":["b",{"name":"a"}]}"""))
        assertEquals(listOf("x", "y"), ModelCatalog.modelsOf("""{"result":{"items":[{"model":"y"},"x"]}}"""))
        assertEquals(CatalogOutcome.InvalidResponse("服务回了 HTTP 200，但模型清单形状不认识"), ModelCatalog.classify(200, "不是 JSON"))
        assertEquals(CatalogOutcome.InvalidResponse("服务回了 HTTP 200，但模型清单形状不认识"), ModelCatalog.classify(200, "{}"))
        assertEquals(CatalogOutcome.InvalidResponse("服务回了 HTTP 200，但模型清单形状不认识"), ModelCatalog.classify(200, """[{"foo":"bar"}]"""))
        assertEquals(CatalogOutcome.InvalidResponse("服务回了 HTTP 200，但模型清单形状不认识"), ModelCatalog.classify(200, """{"data":[{"foo":"bar"}]}"""))
        assertEquals(CatalogOutcome.Listed(emptyList()), ModelCatalog.classify(200, "[]"))
    }

    @Test
    fun `完整端点不再重复拼接models或chat`() {
        assertEquals("https://api.example.com/v1/models", ModelUrl.modelsUrl("https://api.example.com/v1/chat/completions").toString())
        assertEquals("https://api.example.com/v1/models", ModelUrl.modelsUrl("https://api.example.com/v1/models").toString())
        assertEquals("https://api.example.com/v1/chat/completions", ModelUrl.chatUrl("https://api.example.com/v1/models").toString())
        assertEquals("http://127.0.0.1:7788/models", ModelCatalog.listUrl("http://127.0.0.1:7788/"))
        assertEquals("不合法地址交空串，不发请求", "", ModelCatalog.listUrl("not a url"))
    }

    @Test
    fun `七档各有各的句子不并档`() {
        val words = listOf(
            ModelCatalog.wording(CatalogOutcome.Listed(listOf("m"))),
            ModelCatalog.wording(CatalogOutcome.Auth(401)),
            ModelCatalog.wording(CatalogOutcome.Network("timeout")),
            ModelCatalog.wording(CatalogOutcome.NotConfigured("还没填 Key")),
            ModelCatalog.wording(CatalogOutcome.HttpError(500)),
            ModelCatalog.wording(CatalogOutcome.Unsupported("HTTP 404")),
            ModelCatalog.wording(CatalogOutcome.InvalidResponse("坏形状")),
        )
        assertEquals("七档七句话", 7, words.toSet().size)
        assertTrue("认证那句要点名 Key", words[1].contains("Key"))
        assertTrue("网络那句不许提 Key 有效", words[2].contains("跟 Key 无关"))
    }
}
