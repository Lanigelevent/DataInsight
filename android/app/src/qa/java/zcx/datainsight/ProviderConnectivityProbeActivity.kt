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
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ModelUrl
import zcx.datainsight.platform.agent.OpenAiWire

/** QA-only: minimal real-vendor connectivity probe for every stored key profile; never logs keys. */
class ProviderConnectivityProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "provider-connectivity-probe").start()
    }

    private fun runProbe() {
        val outFile = File(filesDir, "benchmarks/provider-connectivity-probe.json")
        val result = JSONObject().put("ok", false)
        try {
            val prefs = FilePrefsStore(File(filesDir, "agent/prefs"))
            val profiles = KeyProfiles.decode(prefs.get(ModelSources.KEY_PROFILES, ""))
            val only = intent.getStringExtra("profiles")?.split(',')?.map(String::trim)?.filter(String::isNotEmpty)
            val checks = JSONArray()
            for (profile in profiles) {
                if (!only.isNullOrEmpty() && profile.id !in only) continue
                val receipt = CredentialStore(
                    File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(profile.id),
                ).read()
                if (receipt !is KeyReceipt.Present) {
                    checks.put(JSONObject().put("provider", profile.id).put("ok", false).put("error", "key_unreadable"))
                    continue
                }
                checks.put(connectivity(profile.id, profile.baseUrl, profile.model, receipt.key))
            }
            result.put("checks", checks)
            result.put("ok", checks.length() > 0 && (0 until checks.length()).all { checks.getJSONObject(it).optBoolean("ok") })
            result.put("selected", prefs.get(ModelSources.KEY_SELECTED, ""))
            result.put("selectedModel", prefs.get("access.model", ""))
        } catch (error: Throwable) {
            result.put("error", error.javaClass.simpleName).put("message", error.message ?: "")
        } finally {
            outFile.parentFile?.mkdirs()
            outFile.writeText(result.toString(2))
            android.util.Log.i("ProviderConnectivityProbe", "PROVIDER_CONNECTIVITY_PROBE|$result")
            runOnUiThread { finish() }
        }
    }

    private fun connectivity(provider: String, base: String, model: String, key: String): JSONObject {
        val started = System.nanoTime()
        return try {
            val body = JSONObject().put("model", model).put(
                "messages", JSONArray().put(JSONObject().put("role", "user").put("content", "ping")),
            ).put("max_tokens", 1).put("stream", false).toString()
            val (code, reply) = ModelChatFetch.call(ModelUrl.chatUrl(base).toString(), key, body)
            val shape = OpenAiWire.hasReplyShape(reply)
            JSONObject().put("provider", provider).put("endpoint", base).put("model", model)
                .put("ok", code in 200..299 && shape).put("http", code).put("replyShape", shape)
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
                .also { obj ->
                    if (code !in 200..299) obj.put("error", providerError(reply, key))
                }
        } catch (error: Throwable) {
            JSONObject().put("provider", provider).put("model", model).put("ok", false)
                .put("error", error.javaClass.simpleName).put("message", redact(error.message ?: "", key))
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        }
    }

    private fun providerError(body: String, key: String): String = runCatching {
        val root = JSONObject(body)
        val error = root.optJSONObject("error")
        val message = error?.optString("message").orEmpty().ifBlank { root.optString("message") }
        message.replace(key, "***").take(300)
    }.getOrDefault(body.replace(key, "***").take(300))

    private fun redact(text: String, key: String): String = if (key.isBlank()) text else text.replace(key, "***")
}
