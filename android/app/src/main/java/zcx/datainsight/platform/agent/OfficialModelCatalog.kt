package zcx.datainsight.platform.agent

import java.io.IOException
import java.net.URI
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

/** 官方公共目录失败分类；不携带响应正文、端点原文或凭据。 */
class OfficialCatalogError(
    val code: String,
    val status: Int? = null,
    message: String,
) : Exception(message)

sealed class OfficialCatalogOutcome {
    data class Listed(val entries: List<ModelEntry>) : OfficialCatalogOutcome()
    data class Failed(val code: String, val message: String, val status: Int? = null) : OfficialCatalogOutcome()
}

fun interface OfficialCatalogGet {
    fun get(url: String): Pair<Int, String>
}

/**
 * 官方公共模型目录（models.dev），与 Plutrol 手机端的 OfficialModelCatalog 同口径：
 * 端点主机优先于 provider id；目录请求不携带任何端点凭据或 API Key。
 */
object OfficialModelCatalog {
    const val URL: String = "https://models.dev/api.json"
    private const val CATALOG_NAME = "官方公共目录"

    private val byProvider = mapOf(
        "qwen" to "alibaba-cn",
        "qwen-token-plan" to "alibaba-token-plan-cn",
        "qwen-coding-plan" to "alibaba-coding-plan-cn",
        "zhipu" to "zhipuai",
        "doubao" to "volcengine",
        "tencent-tokenhub" to "tencent-tokenhub",
        "stepfun" to "stepfun",
        "stepfun-plan" to "stepfun-step-plan",
        "kimi" to "moonshotai-cn",
        "minimax" to "minimax-cn",
        "deepseek" to "deepseek",
        "siliconflow" to "siliconflow-cn",
        "sensenova" to "sensenova",
        "sensenova-enterprise" to "sensenova",
        "modelscope" to "modelscope",
        "openai" to "openai",
        "anthropic" to "anthropic",
        "gemini" to "google",
        "openrouter" to "openrouter",
        "groq" to "groq",
        "mistral" to "mistral",
        "xai" to "xai",
        "opencode-zen" to "opencode",
        "opencode-go" to "opencode-go",
        "together" to "togetherai",
        "fireworks" to "fireworks-ai",
        "deepinfra" to "deepinfra",
        "perplexity" to "perplexity",
        "cohere" to "cohere",
        "nvidia" to "nvidia",
        "cerebras" to "cerebras",
    )

    private val byHost = mapOf(
        "api.deepseek.com" to "deepseek",
        "dashscope.aliyuncs.com" to "alibaba-cn",
        "token-plan.cn-beijing.maas.aliyuncs.com" to "alibaba-token-plan-cn",
        "token-plan.maas.qianwenaiapi.com" to "alibaba-token-plan-cn",
        "token-plan.maas.qwencloudapi.com" to "alibaba-token-plan",
        "coding.dashscope.aliyuncs.com" to "alibaba-coding-plan-cn",
        "open.bigmodel.cn" to "zhipuai",
        "ark.cn-beijing.volces.com" to "volcengine",
        "tokenhub.tencentmaas.com" to "tencent-tokenhub",
        "api.stepfun.com" to "stepfun",
        "api.siliconflow.cn" to "siliconflow-cn",
        "api.perplexity.ai" to "perplexity",
        "api.moonshot.cn" to "moonshotai-cn",
        "api.minimax.cn" to "minimax-cn",
        "generativelanguage.googleapis.com" to "google",
        "api.openai.com" to "openai",
        "api.anthropic.com" to "anthropic",
        "openrouter.ai" to "openrouter",
        "api.groq.com" to "groq",
        "api.mistral.ai" to "mistral",
        "api.x.ai" to "xai",
        "api.together.xyz" to "togetherai",
        "api.together.ai" to "togetherai",
        "api.fireworks.ai" to "fireworks-ai",
        "api.deepinfra.com" to "deepinfra",
        "api.cohere.ai" to "cohere",
        "integrate.api.nvidia.com" to "nvidia",
        "api.cerebras.ai" to "cerebras",
        "token.sensenova.cn" to "sensenova",
        "api-inference.modelscope.cn" to "modelscope",
    )

    /** 端点主机优先（自定义路由适配），否则回落到 provider id；未知提供商返回 null。 */
    fun providerFor(providerId: String, endpoint: String): String? {
        val uri = runCatching { URI(endpoint.trim()) }.getOrNull()
        val host = uri?.host?.lowercase()
        if (host == "api.stepfun.com" && uri?.path.orEmpty().contains("step_plan")) return "stepfun-step-plan"
        val fromHost = host?.let { byHost[it] }
        return fromHost ?: byProvider[providerId]
    }

    fun fetch(
        providerId: String,
        endpoint: String,
        get: OfficialCatalogGet = OfficialCatalogFetch,
    ): OfficialCatalogOutcome {
        val registryProvider = providerFor(providerId, endpoint)
            ?: return OfficialCatalogOutcome.Failed("CATALOG_NOT_FOUND", "官方目录没有这个提供商")
        val checked = ModelUrl.checked(URL)
        if (checked is ModelUrl.Checked.Bad) {
            return OfficialCatalogOutcome.Failed("ENDPOINT_BLOCKED", checked.reason)
        }
        val (code, body) = try {
            get.get(URL)
        } catch (e: IOException) {
            return OfficialCatalogOutcome.Failed("NETWORK", "连不上${CATALOG_NAME}：${e.message ?: e.javaClass.simpleName}")
        } catch (e: IllegalStateException) {
            return OfficialCatalogOutcome.Failed("NETWORK", "连不上${CATALOG_NAME}：${e.message ?: e.javaClass.simpleName}")
        }
        if (code !in 200..299) {
            return OfficialCatalogOutcome.Failed("HTTP_ERROR", "${CATALOG_NAME}返回 HTTP $code", code)
        }
        return try {
            OfficialCatalogOutcome.Listed(parseRegistry(body, registryProvider))
        } catch (e: OfficialCatalogError) {
            OfficialCatalogOutcome.Failed(e.code, e.message ?: "官方目录内容无法解析", e.status)
        }
    }

    /** 纯解析 models.dev 的一个提供商条目：跳过已退役与非对话模型，未知能力保持 null/空。 */
    fun parseRegistry(json: String, providerId: String): List<ModelEntry> {
        val root = rootObject(json)
        val models = modelsObject(providerObject(root, providerId))
        return models.keys().asSequence()
            .mapNotNull { key -> entryOf(key, models.optJSONObject(key)) }
            .distinctBy { it.id }
            .toList()
    }

    private fun rootObject(json: String): JSONObject =
        runCatching { JSONObject(json) }.getOrNull()
            ?: throw OfficialCatalogError("BAD_RESPONSE", message = "官方目录没有返回 JSON")

    private fun providerObject(root: JSONObject, providerId: String): JSONObject =
        root.optJSONObject(providerId)
            ?: throw OfficialCatalogError("CATALOG_NOT_FOUND", message = "官方目录没有这个提供商")

    private fun modelsObject(provider: JSONObject): JSONObject =
        provider.optJSONObject("models")
            ?: throw OfficialCatalogError("BAD_RESPONSE", message = "官方目录没有模型列表")

    private fun entryOf(key: String, item: JSONObject?): ModelEntry? {
        if (item == null || item.optString("status") == "deprecated") return null
        val id = key.trim().ifBlank { item.optString("id").trim() }
        if (id.isEmpty()) return null
        val type = item.optString("type")
        if (type.isNotEmpty() && type in NON_CHAT_TYPES) return null
        val modalities = item.optJSONObject("modalities")
        val outputs = stringList(modalities?.optJSONArray("output"))
        val category = ModelDirectory.categoryOf(id, type, outputs)
        if (!category.selectable) return null
        val name = item.optString("name").takeIf { it.isNotBlank() && it != id } ?: id
        val limit = item.optJSONObject("limit")
        return ModelEntry(
            id = id,
            name = name,
            contextTokens = limit?.optInt("context")?.takeIf { it > 0 },
            maxTokens = limit?.optInt("output")?.takeIf { it > 0 },
            inputModalities = stringList(modalities?.optJSONArray("input")).filter { it == "text" || it == "image" }.distinct(),
            reasoningEfforts = reasoningEffortsOf(item),
            origins = setOf(ModelOrigin.OFFICIAL),
            category = category,
        )
    }

    private fun reasoningEffortsOf(item: JSONObject): List<String> {
        val options = item.optJSONArray("reasoning_options") ?: return emptyList()
        val effort = (0 until options.length()).asSequence()
            .mapNotNull { options.optJSONObject(it) }
            .firstOrNull { it.optString("type") == "effort" }
            ?: return emptyList()
        return stringList(effort.optJSONArray("values"))
    }

    private fun stringList(array: JSONArray?): List<String> {
        if (array == null) return emptyList()
        val values = mutableListOf<String>()
        for (index in 0 until array.length()) {
            val value = array.optString(index, "")
            if (value.isNotBlank()) values += value
        }
        return values
    }

    private val NON_CHAT_TYPES = setOf(
        "audio", "decision", "embedding", "image", "live", "moderation", "realtime",
        "reranking", "speech", "systemone", "transcription", "video",
    )
}

/** 公共目录请求：固定 URL、固定 45s 读超时、不带 Authorization 或任何端点凭据。 */
internal object OfficialCatalogFetch : OfficialCatalogGet {
    private val transport = OkHttpClient.Builder()
        .connectTimeout(10_000L, TimeUnit.MILLISECONDS)
        .readTimeout(45_000L, TimeUnit.MILLISECONDS)
        .callTimeout(60_000L, TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()

    override fun get(url: String): Pair<Int, String> {
        val request = Request.Builder().url(url)
            .header("Accept", "application/json")
            .get()
            .build()
        return transport.newCall(request).execute().use { response ->
            response.code to response.body.string()
        }
    }
}
