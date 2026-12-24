package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.studio.StudioChatException
import zcx.datainsight.platform.studio.StudioClient
import zcx.datainsight.platform.studio.StudioEnv

/** QA-only: 用 Step Studio 登录态作为外部模型链的替身探针；不打印/落盘 cookie。 */
class StudioChainProxyProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "studio-chain-proxy-probe").start()
    }

    private fun runProbe() {
        val outFile = File(filesDir, "benchmarks/studio-chain-proxy-probe.json")
        val result = JSONObject().put("ok", false)
        try {
            val client = StudioClient(
                StudioEnv(
                    sessionPath = File(filesDir, "studio/session.json").absolutePath,
                    configPath = File(filesDir, "studio/config.json").absolutePath,
                ),
            )
            val envelope = client.status()
            val status = envelope.optJSONObject("result") ?: envelope
            val model = status.optString("model").ifBlank { "auto" }
            val checks = JSONArray()
            checks.put(JSONObject().put("name", "status").put("ok", true)
                .put("ready", status.optBoolean("ready", false)).put("enabled", status.optBoolean("enabled", false))
                .put("mode", status.optString("mode")).put("model", model))
            val modelsEnvelope = runCatching { client.listModels() }.getOrElse { JSONObject() }
            val models = modelsEnvelope.optJSONObject("result") ?: modelsEnvelope
            val siteModels = models.optJSONArray("models")
            val selectedModel = when {
                model != "auto" -> model
                siteModels == null -> "auto"
                siteModels.length() == 1 -> siteModels.optJSONObject(0).optString("id", "auto")
                else -> siteModels.optJSONObject(siteModels.length() - 1).optString("id", "auto")
            }
            val modelIds = JSONArray()
            if (siteModels != null) for (i in 0 until siteModels.length()) modelIds.put(siteModels.optJSONObject(i).optString("id", ""))
            checks.put(JSONObject().put("name", "model_list").put("ok", models.optString("source") == "site")
                .put("source", models.optString("source")).put("count", siteModels?.length() ?: 0)
                .put("selectedModel", selectedModel).put("modelIds", modelIds))
            val started = System.nanoTime()
            val chat = runCatching {
                client.chat.chatTurn(selectedModel, "ping", null)
            }.fold(
                onSuccess = {
                    JSONObject().put("ok", true).put("contentChars", it.text.length)
                        .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
                },
                onFailure = { error ->
                    JSONObject().put("ok", false).put("error", error.javaClass.simpleName)
                        .put("message", (error.message ?: "").take(300))
                        .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
                },
            )
            checks.put(chat)
            result.put("checks", checks)
            result.put("ok", (0 until checks.length()).all { checks.getJSONObject(it).optBoolean("ok") })
            result.put("proxyAxis", "STUDIO_SUBSTITUTE")
            result.put("note", "Step Studio 登录态作为外部模型链替身；不能证明 StepFun/opencode-go 直连")
        } catch (error: Throwable) {
            result.put("error", error.javaClass.simpleName).put("message", (error.message ?: "").take(300))
        } finally {
            outFile.parentFile?.mkdirs()
            outFile.writeText(result.toString(2))
            android.util.Log.i("StudioChainProxyProbe", "STUDIO_CHAIN_PROXY_PROBE|$result")
            runOnUiThread { finish() }
        }
    }
}
