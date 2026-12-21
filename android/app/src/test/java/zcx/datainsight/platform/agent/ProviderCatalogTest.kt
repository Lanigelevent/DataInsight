package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 2026-12-13 扩充预设：国内厂商官方中文名与官方 OpenAI 兼容入口。 */
class ProviderCatalogTest {
    private val providers = ProviderCatalog.providers

    @Test
    fun `id 唯一且默认模型非空（自定义除外）`() {
        val ids = providers.map { it.id }
        assertEquals("provider id 重复：$ids", ids.size, ids.toSet().size)
        for (p in providers) {
            assertTrue("${p.id} 缺 label", p.label.isNotBlank())
            if (p.id != "custom") assertTrue("${p.id} 缺默认模型", p.defaultModel.isNotBlank())
        }
    }

    @Test
    fun `国内厂商使用官方中文名并排在前面`() {
        val domestic = providers.filter { it.group == ProviderGroup.DOMESTIC }
        assertTrue("国内厂商预设过少：${domestic.size}", domestic.size >= 17)
        val cjk = Regex("[\\u4e00-\\u9fa5]")
        for (p in domestic) {
            assertTrue("${p.id} 的 label 不是中文名：${p.label}", cjk.containsMatchIn(p.label))
        }
        val order = providers.map { it.group }
        assertEquals("分组顺序应为 国内→国际→本机→自定义", order.sortedBy { it.ordinal }, order)
        assertEquals(ProviderGroup.DOMESTIC, providers.first().group)
    }

    @Test
    fun `新增国内预设的官方端点在场`() {
        val expected = mapOf(
            "stepfun" to "https://api.stepfun.com/v1",
            "stepfun-plan" to "https://api.stepfun.com/step_plan/v1",
            "hunyuan" to "https://api.hunyuan.cloud.tencent.com/v1",
            "qianfan" to "https://qianfan.baidubce.com/v2",
            "spark" to "https://spark-api-open.xf-yun.com/v1",
            "sensenova" to "https://token.sensenova.cn/v1",
            "minimax" to "https://api.minimax.cn/v1",
            "yi" to "https://api.lingyiwanwu.com/v1",
            "baichuan" to "https://api.baichuan-ai.com/v1",
        )
        for ((id, url) in expected) {
            val p = ProviderCatalog.of(id) ?: error("缺预设：$id")
            assertEquals("$id 的官方端点变了", url, p.baseUrl)
        }
        assertTrue(ProviderCatalog.of("stepfun")!!.label.startsWith("阶跃星辰"))
        assertTrue(ProviderCatalog.of("minimax")!!.label.contains("稀宇科技"))
        assertTrue(ProviderCatalog.of("sensenova")!!.label.contains("商汤"))
    }

    @Test
    fun `新增国际预设的官方端点在场`() {
        val expected = mapOf(
            "opencode-zen" to "https://opencode.ai/inference/openai/v1",
            "together" to "https://api.together.ai/v1",
            "fireworks" to "https://api.fireworks.ai/inference/v1",
            "deepinfra" to "https://api.deepinfra.com/v1/openai",
            "perplexity" to "https://api.perplexity.ai",
            "cohere" to "https://api.cohere.ai/compatibility/v1",
            "nvidia" to "https://integrate.api.nvidia.com/v1",
            "cerebras" to "https://api.cerebras.ai/v1",
        )
        for ((id, url) in expected) {
            val p = ProviderCatalog.of(id) ?: error("缺预设：$id")
            assertEquals("$id 的官方端点变了", url, p.baseUrl)
            assertEquals(ProviderGroup.INTERNATIONAL, p.group)
        }
        assertTrue(ProviderCatalog.providers.count { it.group == ProviderGroup.INTERNATIONAL } >= 14)
    }

    @Test
    fun `对齐 Plutrol 的厂商与接入方式`() {
        val expected = mapOf(
            "opencode-go" to ("https://opencode.ai/inference/go/openai/v1" to ProviderBilling.PLAN),
            "modelscope" to ("https://api-inference.modelscope.cn/v1" to ProviderBilling.PAY_AS_YOU_GO),
            "tencent-tokenhub" to ("https://tokenhub.tencentmaas.com/v1" to ProviderBilling.PAY_AS_YOU_GO),
            "vllm" to ("http://127.0.0.1:8000/v1" to ProviderBilling.FREE),
            "llamacpp" to ("http://127.0.0.1:8080/v1" to ProviderBilling.FREE),
        )
        for ((id, pair) in expected) {
            val p = ProviderCatalog.of(id) ?: error("缺预设：$id")
            assertEquals("$id 的端点/计费与 Plutrol 不一致", pair.first, p.baseUrl)
            assertEquals(pair.second, p.billing)
        }
        val anthropic = ProviderCatalog.of("anthropic")!!
        assertTrue("Anthropic 应标注暂不支持", !anthropic.supported)
        assertTrue(anthropic.note!!.contains("Messages"))
        val opencode = ProviderCatalog.vendorsOf(ProviderGroup.INTERNATIONAL).toMap()["OpenCode"]!!
        assertEquals(2, opencode.size)
        assertEquals(setOf("opencode-zen", "opencode-go"), opencode.map { it.id }.toSet())
    }

    @Test
    fun `同厂商按量与 Plan 分开登记`() {
        val qwen = listOf("qwen", "qwen-token-plan", "qwen-coding-plan").map { ProviderCatalog.of(it)!! }
        assertEquals(setOf("阿里云百炼"), qwen.map { it.vendor }.toSet())
        assertEquals(
            listOf(ProviderBilling.PAY_AS_YOU_GO, ProviderBilling.PLAN, ProviderBilling.PLAN),
            qwen.map { it.billing },
        )
        val step = listOf("stepfun", "stepfun-plan").map { ProviderCatalog.of(it)!! }
        assertEquals("阶跃星辰", step[0].vendor)
        assertEquals(ProviderBilling.PAY_AS_YOU_GO, step[0].billing)
        assertEquals(ProviderBilling.PLAN, step[1].billing)
        assertEquals(ProviderBilling.FREE, ProviderCatalog.of("ollama")!!.billing)
        assertEquals(ProviderBilling.CUSTOM, ProviderCatalog.of("custom")!!.billing)
        assertTrue("自定义服务商必须保留可选 Key 输入", ProviderCatalog.of("custom")!!.keyOptional)
        assertEquals("已知本机服务才固定无需 Key", false, ProviderCatalog.of("ollama")!!.keyOptional)
        val domestic = ProviderCatalog.vendorsOf(ProviderGroup.DOMESTIC).toMap()
        assertEquals(3, domestic["阿里云百炼"]?.size)
        assertEquals(2, domestic["阶跃星辰"]?.size)
    }

    @Test
    fun `所有地址过同一把地址闸`() {
        for (p in providers) {
            if (p.baseUrl.isBlank()) {
                assertEquals("${p.id} 缺地址但不是自定义项", "custom", p.id)
                continue
            }
            val checked = ModelUrl.checked(p.baseUrl)
            assertTrue("${p.id} 地址不过闸：$checked", checked is ModelUrl.Checked.Ok)
        }
    }
}
