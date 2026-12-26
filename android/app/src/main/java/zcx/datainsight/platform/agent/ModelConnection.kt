package zcx.datainsight.platform.agent

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** 一次带 Bearer 的 POST：交回（状态码, 正文）；连不上/超时由实现抛。 */
fun interface HttpPost {
    fun call(url: String, bearer: String, body: String): Pair<Int, String>
}

data class ConnectionInput(
    val baseUrl: String,
    val model: String,
    val key: String,
    val requiresKey: Boolean,
    val providerId: String? = null,
) {
    override fun toString(): String = "ConnectionInput(model=$model, key=***, requiresKey=$requiresKey, address=已配置)"
}

sealed class ConnectionOutcome {
    data class Connected(
        val models: List<String>?,
        val note: String,
        val entries: List<ModelEntry> = emptyList(),
    ) : ConnectionOutcome()
    /** [hint]：服务商特有的可操作说明（如 OpenCode Zen 免费层限制）；不拼接原始回执正文。 */
    data class Auth(val code: Int, val hint: String? = null) : ConnectionOutcome()
    data class Network(val reason: String) : ConnectionOutcome()
    data class NotConfigured(val reason: String) : ConnectionOutcome()
    data class HttpError(val code: Int) : ConnectionOutcome()
    data class InvalidResponse(val reason: String) : ConnectionOutcome()
}

/** 测试连接以真实 chat 端点为准；模型列表是独立的最佳努力结果，不再冒充连接判据。 */
object ModelConnectionTester {

    fun test(post: HttpPost, get: HttpGet, input: ConnectionInput): ConnectionOutcome {
        configurationFailure(input)?.let { return it }
        val reply = try {
            post.call(ModelUrl.chatUrl(input.baseUrl).toString(), input.key, probeBody(input.model))
        } catch (e: IOException) {
            return ConnectionOutcome.Network(e.message ?: e.javaClass.simpleName)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: IllegalStateException) {
            return ConnectionOutcome.Network(e.message ?: e.javaClass.simpleName)
        } catch (e: IllegalArgumentException) {
            return ConnectionOutcome.Network(e.message ?: e.javaClass.simpleName)
        }
        replyFailure(reply, input)?.let { return it }
        return listedOutcome(get, input)
    }

    fun wording(outcome: ConnectionOutcome): String = when (outcome) {
        is ConnectionOutcome.Connected -> outcome.note
        is ConnectionOutcome.Auth -> "认证没过（HTTP ${outcome.code}）：聊天端点拒绝了这把 Key。" +
            (outcome.hint?.let { " $it" } ?: "")
        is ConnectionOutcome.Network -> "连不上聊天端点：${outcome.reason}。这跟 Key 无关，别去重填密钥。"
        is ConnectionOutcome.NotConfigured -> outcome.reason
        is ConnectionOutcome.HttpError -> "聊天端点返回 HTTP ${outcome.code}：检查地址、模型名与该服务支持的参数。"
        is ConnectionOutcome.InvalidResponse -> outcome.reason
    }

    private fun configurationFailure(input: ConnectionInput): ConnectionOutcome? {
        val check = CredentialRules.check(input.baseUrl, input.model, input.key)
        if (check.addressReason != null) return ConnectionOutcome.NotConfigured(check.addressReason)
        if (check.modelReason != null) return ConnectionOutcome.NotConfigured(check.modelReason)
        if (input.providerId?.startsWith("qwen") == true && QwenEndpointRules.mismatch(input.key, input.baseUrl)) {
            return ConnectionOutcome.NotConfigured("Qwen Key 与端点类型不匹配：按量付费、Token Plan、Coding Plan 必须使用各自官方地址。")
        }
        if (input.requiresKey && check.keyReason != null) {
            return ConnectionOutcome.NotConfigured(CredentialRules.wording(check.keyReason))
        }
        return null
    }

    private fun replyFailure(reply: Pair<Int, String>, input: ConnectionInput): ConnectionOutcome? {
        val (code, body) = reply
        if (code == 401 || code == 403) return ConnectionOutcome.Auth(code, authHint(code, body, input))
        if (code !in 200..299) return ConnectionOutcome.HttpError(code)
        if (!OpenAiWire.hasReplyShape(body)) {
            return ConnectionOutcome.InvalidResponse("聊天接口回了 HTTP $code，但回执不是可识别的 OpenAI 格式")
        }
        return null
    }

    /**
     * 403 不一定都是 Key 错。OpenCode Zen 明确写着「免费模型只能在 OpenCode 客户端内使用；
     * 其他客户端需用付费模型/Go 套餐」——回执带 FreeTier 时给可操作提示，不冒充 Key 失效。
     */
    private fun authHint(code: Int, body: String, input: ConnectionInput): String? {
        if (code != 403) return null
        val zen = input.providerId == "opencode-zen" ||
            body.contains("FreeTier", ignoreCase = true) ||
            body.contains("free tier", ignoreCase = true) ||
            body.contains("only be used from within OpenCode", ignoreCase = true)
        return if (zen) {
            "OpenCode Zen 的免费模型只能在 OpenCode 客户端内使用；API 调用需要账户有付费额度" +
                "（在 Console 充值或开通 Go 套餐），并确认使用的是 Console 创建的 API Key。"
        } else null
    }

    private fun listedOutcome(get: HttpGet, input: ConnectionInput): ConnectionOutcome =
        when (val listed = ModelDirectory.fetchLive(get, input.baseUrl, input.key, input.requiresKey)) {
            is DirectoryOutcome.Listed -> {
                val completed = ModelDirectory.completeForProvider(input.providerId, input.baseUrl, listed.entries)
                ConnectionOutcome.Connected(
                    models = completed.map { it.id },
                    note = if (completed.isEmpty()) "连接成功；服务没有列出模型，请手动填写模型名。"
                    else "连接成功，拿到 ${completed.size} 个模型名。",
                    entries = completed,
                )
            }
            is DirectoryOutcome.Failed -> when (val failed = listed.outcome) {
                is CatalogOutcome.Unsupported -> ConnectionOutcome.Connected(
                    models = null,
                    note = "连接成功；这家服务不提供模型列表接口，请手动填写模型名。",
                )
                is CatalogOutcome.InvalidResponse -> ConnectionOutcome.Connected(
                    models = null,
                    note = "连接成功；模型清单回执形状不认识，请手动填写模型名。",
                )
                is CatalogOutcome.Auth -> ConnectionOutcome.Connected(
                    models = null,
                    note = "聊天已通，但模型列表权限不足（HTTP ${failed.code}）；请手动填写模型名。",
                )
                else -> ConnectionOutcome.Connected(
                    models = null,
                    note = "连接成功；模型列表暂未取到（${ModelCatalog.wording(failed)}）。",
                )
            }
        }

    private fun probeBody(model: String): String {
        val messages = JSONArray().put(JSONObject().put("role", "user").put("content", "ping"))
        return JSONObject().put("model", model).put("messages", messages)
            .put("max_tokens", 1).put("stream", false).toString()
    }
}

internal object ModelChatFetch : HttpPost {
    private val transport = OkHttpClient.Builder()
        .connectTimeout(10_000L, TimeUnit.MILLISECONDS)
        .readTimeout(30_000L, TimeUnit.MILLISECONDS)
        .callTimeout(35_000L, TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .build()

    override fun call(url: String, bearer: String, body: String): Pair<Int, String> {
        val request = Request.Builder().url(url)
            .header("Accept", "application/json")
            .header("Content-Type", "application/json; charset=utf-8")
            .apply { if (bearer.isNotBlank()) header("Authorization", "Bearer $bearer") }
            .apply { ProviderHeaders.apply(this, url) }
            .post(body.toRequestBody("application/json; charset=utf-8".toMediaType())).build()
        return transport.newCall(request).execute().use { response ->
            response.code to response.body.string()
        }
    }
}
