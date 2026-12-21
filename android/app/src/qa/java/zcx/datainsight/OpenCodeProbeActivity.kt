package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.cap.device.KeystoreProtector
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.ModelSources

/**
 * QA-only：OpenCode Go 免费模型接入诊断。
 * 用设备内已保存的 opencode-go 档案与 Key，分别问：
 *  ① Go 端点 + 配置模型；② Zen 端点 + 同一模型；③ 模型清单；④ Go 端点 + 已知 Go 模型（对照）。
 * 只记录 HTTP 码与脱敏后的回执片段，不打印 Key。
 */
class OpenCodeProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "opencode-probe").start()
    }

    private fun runProbe() {
        val out = File(filesDir, "benchmarks/opencode-probe.json")
        val result = JSONObject().put("ok", false)
        try {
            val prefs = FilePrefsStore(File(filesDir, "agent/prefs"))
            val profiles = KeyProfiles.decode(prefs.get(ModelSources.KEY_PROFILES, ""))
            val profile = profiles.firstOrNull { it.id == "opencode-go" }
                ?: error("没有 opencode-go 档案")
            val receipt = CredentialStore(
                File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(profile.id),
            ).read()
            check(receipt is KeyReceipt.Present) { "opencode-go 凭据不可用" }
            val key = receipt.key
            result.put("profile", JSONObject().put("baseUrl", profile.baseUrl).put("model", profile.model))

            val goChat = "https://opencode.ai/inference/go/openai/v1/chat/completions"
            val zenChat = "https://opencode.ai/inference/openai/v1/chat/completions"
            val modelsUrl = "https://opencode.ai/inference/v1/models"
            val checks = JSONArray()
            checks.put(chat("go+configured", goChat, profile.model, key))
            checks.put(chat("zen+configured", zenChat, profile.model, key))
            checks.put(chat("go+control", goChat, "glm-5.3-flash", key))
            checks.put(listModels(modelsUrl, key))
            result.put("checks", checks)
            result.put("ok", (0 until checks.length()).all { checks.getJSONObject(it).optBoolean("ok") })
        } catch (error: Throwable) {
            result.put("error", error.javaClass.simpleName).put("message", error.message ?: "")
        } finally {
            out.parentFile?.mkdirs()
            out.writeText(result.toString(2))
            android.util.Log.i("OpenCodeProbe", "OPENCODE_PROBE|$result")
            runOnUiThread { finish() }
        }
    }

    private fun chat(name: String, url: String, model: String, key: String): JSONObject {
        val started = System.nanoTime()
        return try {
            val body = JSONObject().put("model", model).put(
                "messages", JSONArray().put(JSONObject().put("role", "user").put("content", "ping")),
            ).put("max_tokens", 8).put("stream", false).toString()
            val (code, reply) = ModelChatFetch.call(url, key, body)
            JSONObject().put("check", name).put("url", url).put("model", model).put("http", code)
                .put("ok", code in 200..299)
                .put("body", redact(reply, key).take(400))
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        } catch (error: Throwable) {
            JSONObject().put("check", name).put("url", url).put("model", model).put("ok", false)
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        }
    }

    private fun listModels(url: String, key: String): JSONObject {
        val started = System.nanoTime()
        return try {
            val (code, reply) = ModelListFetch.call(url, key)
            val ids = runCatching { zcx.datainsight.platform.agent.ModelCatalog.modelsOf(reply) }.getOrDefault(emptyList())
            JSONObject().put("check", "models").put("url", url).put("http", code)
                .put("ok", code in 200..299)
                .put("count", ids.size)
                .put("hasConfigured", ids.any { it == "subq-savant-1.4-free" })
                .put("hasGoControl", ids.any { it == "glm-5.3-flash" })
                .put("sample", JSONArray(ids.take(40)))
                .put("body", redact(reply, key).take(400))
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        } catch (error: Throwable) {
            JSONObject().put("check", "models").put("url", url).put("ok", false)
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        }
    }

    private fun redact(text: String, key: String): String =
        if (key.isBlank()) text else text.replace(key, "***")
}
