package zcx.datainsight.platform.agent

import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** 一次带 Bearer 的 GET：交回（状态码, 正文）；连不上/超时由实现抛，本层只归因。 */
fun interface HttpGet {
    fun call(url: String, bearer: String): Pair<Int, String>
}

/** 模型列表的七档结果：认证、网络、未配置、HTTP、接口不支持、坏形状与成功各自分开。 */
sealed class CatalogOutcome {
    data class Listed(val models: List<String>) : CatalogOutcome()
    data class Auth(val code: Int) : CatalogOutcome()
    data class Network(val reason: String) : CatalogOutcome()
    data class NotConfigured(val reason: String) : CatalogOutcome()
    data class HttpError(val code: Int) : CatalogOutcome()
    data class Unsupported(val reason: String) : CatalogOutcome()
    data class InvalidResponse(val reason: String) : CatalogOutcome()
}

data class ModelListParse(val valid: Boolean, val models: List<String>)

/** 实时模型目录：地址规范化、状态归因与多形状解析都住在本层，界面只念结果。 */
object ModelCatalog {

    fun classify(code: Int, body: String): CatalogOutcome = when {
        code == 401 || code == 403 -> CatalogOutcome.Auth(code)
        code in 200..299 -> parseModels(body).let { parsed ->
            if (parsed.valid) CatalogOutcome.Listed(parsed.models)
            else CatalogOutcome.InvalidResponse("服务回了 HTTP $code，但模型清单形状不认识")
        }
        code == 404 || code == 405 -> CatalogOutcome.Unsupported("模型列表接口返回 HTTP $code")
        else -> CatalogOutcome.HttpError(code)
    }

    fun fetch(get: HttpGet, baseUrl: String, key: String, requiresKey: Boolean = true): CatalogOutcome {
        val receipt = CredentialRules.check(baseUrl, "probe", key)
        if (receipt.addressReason != null) return CatalogOutcome.NotConfigured(receipt.addressReason)
        if (requiresKey && receipt.keyReason != null) {
            return CatalogOutcome.NotConfigured(CredentialRules.wording(receipt.keyReason))
        }
        return try {
            val (code, body) = get.call(listUrl(baseUrl), key)
            classify(code, body)
        } catch (e: java.io.IOException) {
            CatalogOutcome.Network(e.message ?: e.javaClass.simpleName)
        }
    }

    /** 兼容 data/models/items 与字符串或对象数组；形状不认识不等于“清单为空”。 */
    fun parseModels(body: String): ModelListParse {
        runCatching { JSONArray(body) }.getOrNull()?.let { array ->
            val ids = idsOf(array) ?: return ModelListParse(false, emptyList())
            return ModelListParse(true, ids.distinct().sorted())
        }
        return runCatching {
            val root = JSONObject(body)
            val ids = idsOf(root) ?: idsOf(root.optJSONObject("result"))
            if (ids == null) ModelListParse(false, emptyList())
            else ModelListParse(true, ids.distinct().sorted())
        }.getOrDefault(ModelListParse(false, emptyList()))
    }

    fun modelsOf(body: String): List<String> = parseModels(body).models

    fun listUrl(baseUrl: String): String =
        if (ModelUrl.checked(baseUrl) is ModelUrl.Checked.Ok) ModelUrl.modelsUrl(baseUrl).toString() else ""

    fun wording(outcome: CatalogOutcome): String = when (outcome) {
        is CatalogOutcome.Listed -> if (outcome.models.isEmpty()) {
            "连上了，但这份模型清单是空的：模型名请自己填，界面不猜。"
        } else {
            "连上了，拿到 ${outcome.models.size} 个模型名（这是实时回执，不是写死的清单）。"
        }
        is CatalogOutcome.Auth -> "认证没过（HTTP ${outcome.code}）：这把 Key 那条服务不认，先检查它本身。"
        is CatalogOutcome.Network -> "连不上服务：${outcome.reason}。这跟 Key 无关，别去重填密钥。"
        is CatalogOutcome.NotConfigured -> outcome.reason
        is CatalogOutcome.HttpError -> "服务返回 HTTP ${outcome.code}：地址与 Key 可能都对，问题在服务端或接口路径。"
        is CatalogOutcome.Unsupported -> "${outcome.reason}：这家服务不提供 OpenAI 兼容模型列表，模型名请手动填写。"
        is CatalogOutcome.InvalidResponse -> "${outcome.reason}：可以手动填模型名，或检查地址是否指向 OpenAI 兼容接口。"
    }

    private fun idsOf(root: JSONObject?): List<String>? {
        if (root == null) return null
        for (key in listOf("data", "models", "items")) {
            when (val value = root.opt(key)) {
                is JSONArray -> return idsOf(value)
                is JSONObject -> idsOf(value)?.let { return it }
            }
        }
        return null
    }

    private fun idsOf(array: JSONArray): List<String>? {
        if (array.length() == 0) return emptyList()
        val ids = mutableListOf<String>()
        var recognized = false
        for (index in 0 until array.length()) {
            when (val item = array.opt(index)) {
                is String -> {
                    recognized = true
                    if (item.isNotBlank()) ids += item
                }
                is JSONObject -> {
                    val id = item.optString("id").ifBlank { item.optString("name") }
                        .ifBlank { item.optString("model") }
                    if (id.isNotBlank()) {
                        recognized = true
                        ids += id
                    }
                }
            }
        }
        return if (recognized) ids else null
    }
}

/** GET 运输：禁自动重定向，空 Key 不发 Authorization；读超时只约束列目录这一次。 */
internal object ModelListFetch : HttpGet {
    private val transport = OkHttpClient.Builder()
        .connectTimeout(10_000L, TimeUnit.MILLISECONDS)
        .readTimeout(20_000L, TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()

    override fun call(url: String, bearer: String): Pair<Int, String> {
        val request = Request.Builder().url(url)
            .header("Accept", "application/json")
            .apply { if (bearer.isNotBlank()) header("Authorization", "Bearer $bearer") }
            .apply { ProviderHeaders.apply(this, url) }
            .get().build()
        return transport.newCall(request).execute().use { response ->
            response.code to response.body.string()
        }
    }
}
