package zcx.datainsight.platform.agent

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 实时清单解析、百炼 Token Plan 文档补齐、来源合并与搜索过滤。 */
class ModelDirectoryTest {
    private val tokenPlanBase = QwenAccessMode.TOKEN_PLAN.baseUrl

    @Test
    fun `百炼文档清单个人版 29 团队仅多 10 个`() {
        assertEquals(29, TokenPlanDocs.PERSONAL.size)
        assertEquals(10, TokenPlanDocs.TEAM_ONLY.size)
        assertEquals(29, TokenPlanDocs.PERSONAL.distinct().size)
        assertEquals(10, TokenPlanDocs.TEAM_ONLY.distinct().size)
        assertTrue(TokenPlanDocs.PERSONAL.containsAll(listOf("auto", "qwen4-max", "qwen4-35b-a3b", "decision-model")))
        assertTrue(TokenPlanDocs.TEAM_ONLY.containsAll(listOf("qwen3.6-plus", "kimi-k3.1-pro", "MiniMax-M2.5")))
        assertFalse(TokenPlanDocs.PERSONAL.any { it in TokenPlanDocs.TEAM_ONLY })
    }

    @Test
    fun `实时回执出现团队专属模型才补齐团队版到 39 个`() {
        val live = listOf(
            ModelEntry("qwen4-max", origins = setOf(ModelOrigin.LIVE)),
            ModelEntry("kimi-k3.1-pro", origins = setOf(ModelOrigin.LIVE)),
        )
        val merged = ModelDirectory.completeForProvider("qwen-token-plan", tokenPlanBase, live)
        assertEquals(39, merged.size)
        assertEquals(39, merged.map { it.id }.distinct().size)
        assertTrue(merged.any { it.id == "qwen3.6-plus" })
        assertTrue(merged.any { it.id == "MiniMax-M2.5" })
        assertTrue(merged.any { it.id == "happyhorse-1.1-r2v" })
        val flagship = merged.first { it.id == "qwen4-max" }
        assertEquals(setOf(ModelOrigin.LIVE, ModelOrigin.DOCUMENTED), flagship.origins)
        assertEquals("Qwen4 Max", flagship.name)
        assertEquals(1_000_000, flagship.contextTokens)
        assertEquals(262_144, flagship.maxTokens)
    }

    @Test
    fun `未证明团队版时只补个人版 29 个且不混入团队专属`() {
        val live = listOf(ModelEntry("qwen4-max", origins = setOf(ModelOrigin.LIVE)))
        val merged = ModelDirectory.completeForProvider("qwen-token-plan", tokenPlanBase, live)
        assertEquals(29, merged.size)
        assertTrue(merged.any { it.id == "qwen4-35b-a3b" })
        assertFalse(merged.any { it.id == "qwen3.6-plus" })
        assertFalse(merged.any { it.id == "kimi-k2.6" })
        val video = merged.first { it.id == "happyhorse-1.1-r2v" }
        assertEquals(ModelCategory.VIDEO, video.category)
        assertFalse(video.selectable)
    }

    @Test
    fun `个人版路由只补个人版清单不补团队专属`() {
        val live = listOf(ModelEntry("qwen4-max", origins = setOf(ModelOrigin.LIVE)))
        val merged = ModelDirectory.completeForProvider("qwen-token-plan-individual", tokenPlanBase, live)
        assertEquals(29, merged.size)
        assertFalse(merged.any { it.id == "qwen3.6-plus" })
        assertFalse(merged.any { it.id == "MiniMax-M2.5" })
    }

    @Test
    fun `离线兜底列出个人版 29 个并标注仅官方文档`() {
        val fallback = ModelDirectory.documentedFallback("qwen-token-plan", tokenPlanBase)
        assertEquals(29, fallback.size)
        assertTrue(fallback.all { it.origins == setOf(ModelOrigin.DOCUMENTED) })
        assertTrue(fallback.any { it.id == "auto" })
        assertTrue(fallback.any { it.id == "decision-model" })
        assertTrue(ModelDirectory.documentedFallback("deepseek", "https://api.deepseek.com/v1").isEmpty())
    }

    @Test
    fun `实时回执里的文档外新模型保留且排在文档清单之后`() {
        val live = listOf(ModelEntry("future-model", origins = setOf(ModelOrigin.LIVE)))
        val merged = ModelDirectory.completeForProvider("qwen-token-plan", tokenPlanBase, live)
        assertEquals(30, merged.size)
        assertEquals("future-model", merged.last().id)
        assertEquals(29, merged.count { ModelOrigin.DOCUMENTED in it.origins })
    }

    @Test
    fun `个人版时仅由模型目录带入的团队专属行会被清掉`() {
        val official = listOf(
            ModelEntry("qwen3.6-plus", origins = setOf(ModelOrigin.OFFICIAL)),
            ModelEntry("qwen4-max", origins = setOf(ModelOrigin.OFFICIAL)),
        )
        val merged = ModelDirectory.mergeForProvider("qwen-token-plan", tokenPlanBase, emptyList(), official)
        assertEquals(29, merged.size)
        assertFalse(merged.any { it.id == "qwen3.6-plus" })
    }

    @Test
    fun `解析实时清单保留容量模态与推理等级并跳过非对话类型`() {
        val body = """
            {"data":[
              {"id":"qwen4-max","name":"Qwen4 Max","context_window":1000000,"max_output_tokens":262144,
               "modalities":{"input":["text","image"]},"reasoning_efforts":["low","high"]},
              {"id":"qwen-image-2.0","type":"image"},
              {"id":"glm-5.4","type":"chat","limit":{"context":1048576,"output":131072},
               "capabilities":{"vision":true,"reasoning":{"effort":["high","max"]}}}
            ]}
        """.trimIndent()
        val parsed = ModelDirectory.parseLive(body)
        assertTrue(parsed.valid)
        assertEquals(listOf("qwen4-max", "glm-5.4"), parsed.entries.map { it.id })
        val qwen = parsed.entries[0]
        assertEquals("Qwen4 Max", qwen.name)
        assertEquals(1_000_000, qwen.contextTokens)
        assertEquals(262_144, qwen.maxTokens)
        assertEquals(listOf("text", "image"), qwen.inputModalities)
        assertEquals(listOf("low", "high"), qwen.reasoningEfforts)
        val glm = parsed.entries[1]
        assertEquals(1_048_576, glm.contextTokens)
        assertEquals(131_072, glm.maxTokens)
        assertEquals(listOf("text", "image"), glm.inputModalities)
        assertEquals(listOf("high", "max"), glm.reasoningEfforts)
    }

    @Test
    fun `实时清单兼容多形状且坏形状与空清单分开`() {
        assertEquals(listOf("m1"), ModelDirectory.parseLive("""{"models":{"m1":{"context_length":128000}}}""").entries.map { it.id })
        assertEquals(listOf("a", "b"), ModelDirectory.parseLive("""{"models":["b",{"name":"a"}]}""").entries.map { it.id }.sorted())
        assertEquals(listOf("y", "x"), ModelDirectory.parseLive("""{"result":{"items":[{"model":"y"},"x"]}}""").entries.map { it.id })
        assertTrue(ModelDirectory.parseLive("[]").valid)
        assertTrue(ModelDirectory.parseLive("[]").entries.isEmpty())
        assertFalse(ModelDirectory.parseLive("{}").valid)
        assertFalse(ModelDirectory.parseLive("""[{"foo":"bar"}]""").valid)
        assertFalse(ModelDirectory.parseLive("not json").valid)
    }

    @Test
    fun `实时拉取七档归因与旧口径一致`() {
        val base = "https://api.example.com/v1"
        val key = "sk-abcdefghijklmnop"
        val okGet = HttpGet { _, _ -> 200 to """{"data":[{"id":"m"}]}""" }
        assertEquals(listOf("m"), (ModelDirectory.fetchLive(okGet, base, key) as DirectoryOutcome.Listed).entries.map { it.id })
        assertTrue((ModelDirectory.fetchLive(HttpGet { _, _ -> 401 to "" }, base, key) as DirectoryOutcome.Failed).outcome is CatalogOutcome.Auth)
        assertTrue((ModelDirectory.fetchLive(HttpGet { _, _ -> 404 to "" }, base, key) as DirectoryOutcome.Failed).outcome is CatalogOutcome.Unsupported)
        assertTrue((ModelDirectory.fetchLive(HttpGet { _, _ -> 500 to "" }, base, key) as DirectoryOutcome.Failed).outcome is CatalogOutcome.HttpError)
        assertTrue((ModelDirectory.fetchLive(HttpGet { _, _ -> 200 to "{}" }, base, key) as DirectoryOutcome.Failed).outcome is CatalogOutcome.InvalidResponse)
        assertTrue((ModelDirectory.fetchLive(HttpGet { _, _ -> throw IOException("timeout") }, base, key) as DirectoryOutcome.Failed).outcome is CatalogOutcome.Network)
        assertTrue((ModelDirectory.fetchLive(okGet, "http://api.example.com", key) as DirectoryOutcome.Failed).outcome is CatalogOutcome.NotConfigured)
        var auth: String? = "unset"
        val local = ModelDirectory.fetchLive(HttpGet { _, bearer -> auth = bearer; 200 to "[]" }, "http://127.0.0.1:11434/v1", "", requiresKey = false)
        assertTrue(local is DirectoryOutcome.Listed && local.entries.isEmpty())
        assertEquals("", auth)
    }

    @Test
    fun `合并条目并合并来源与能力`() {
        val live = ModelEntry("m1", name = "m1", contextTokens = 1000, origins = setOf(ModelOrigin.LIVE))
        val official = ModelEntry("m1", name = "Model One", contextTokens = 2000, maxTokens = 500,
            inputModalities = listOf("text", "image"), origins = setOf(ModelOrigin.OFFICIAL))
        val merged = ModelDirectory.mergeEntry(live, official)
        assertEquals("Model One", merged.name)
        assertEquals(1000, merged.contextTokens)
        assertEquals(500, merged.maxTokens)
        assertEquals(listOf("text", "image"), merged.inputModalities)
        assertEquals(setOf(ModelOrigin.LIVE, ModelOrigin.OFFICIAL), merged.origins)
        val mixed = ModelDirectory.mergeForProvider("deepseek", "https://api.deepseek.com/v1", listOf(live), listOf(official))
        assertEquals(1, mixed.size)
        assertEquals(setOf(ModelOrigin.LIVE, ModelOrigin.OFFICIAL), mixed.single().origins)
    }

    @Test
    fun `搜索按 ID 名称能力过滤且空串返回全部`() {
        val entries = listOf(
            ModelEntry("qwen4-max", name = "Qwen4 Max", reasoningEfforts = listOf("high", "xhigh"), inputModalities = listOf("text", "image")),
            ModelEntry("deepseek-v4.1-flash", name = "DeepSeek V4.1 Flash", inputModalities = listOf("text")),
            ModelEntry("qwen-image-2.0", name = "Qwen Image 2.0", category = ModelCategory.IMAGE),
        )
        assertEquals(3, ModelDirectory.filter(entries, "").size)
        assertEquals(listOf("qwen4-max"), ModelDirectory.filter(entries, "QWEN4").map { it.id })
        assertEquals(listOf("qwen4-max"), ModelDirectory.filter(entries, "xhigh").map { it.id })
        assertEquals(listOf("qwen4-max", "qwen-image-2.0"), ModelDirectory.filter(entries, "图像").map { it.id })
        assertEquals(listOf("qwen4-max", "qwen-image-2.0"), ModelDirectory.filter(entries, "image").map { it.id })
        assertTrue(ModelDirectory.filter(entries, "不存在").isEmpty())
    }

    @Test
    fun `大类判定按显式类型输出模态与 ID 形状`() {
        assertEquals(ModelCategory.IMAGE, ModelDirectory.categoryOf("qwen-image-2.0"))
        assertEquals(ModelCategory.VIDEO, ModelDirectory.categoryOf("happyhorse-1.1-t2v"))
        assertEquals(ModelCategory.VIDEO, ModelDirectory.categoryOf("happywan"))
        assertEquals(ModelCategory.AUDIO, ModelDirectory.categoryOf("qwen-audio-3.0-asr-flash"))
        assertEquals(ModelCategory.DECISION, ModelDirectory.categoryOf("decision-model"))
        assertEquals(ModelCategory.EMBEDDING, ModelDirectory.categoryOf("x-embedding"))
        assertEquals(ModelCategory.CHAT, ModelDirectory.categoryOf("glm-5.4", outputModalities = listOf("text")))
        assertEquals(ModelCategory.IMAGE, ModelDirectory.categoryOf("mystery", outputModalities = listOf("image")))
        assertNull(ModelDirectory.categoryOf("m").takeIf { it != ModelCategory.CHAT })
    }
}
