package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.agent.ConnectionInput
import zcx.datainsight.platform.agent.ConnectionOutcome
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelConnectionTester
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient

/** QA-only real-device transport probe against a loopback mock; never calls a real vendor. */
class ModelConnectionProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val port = intent.getStringExtra("port") ?: "18080"
        Thread({ runProbe(port) }, "model-connection-probe").start()
    }

    private fun runProbe(port: String) {
        val outFile = File(filesDir, "benchmarks/model-connection-review.json")
        try {
            val base = "http://127.0.0.1:$port/v1"
            val key = "test-only-key"
            val listed = ModelConnectionTester.test(
                ModelChatFetch, ModelListFetch, ConnectionInput(base, "mock-model", key, true),
            )
            val full = ModelConnectionTester.test(
                ModelChatFetch, ModelListFetch, ConnectionInput("$base/chat/completions", "mock-model", key, true),
            )
            val noKey = ModelConnectionTester.test(
                ModelChatFetch, ModelListFetch, ConnectionInput("http://127.0.0.1:$port/noauth/v1", "mock-model", "", false),
            )
            val seen = mutableListOf<String>()
            val stream = OpenAiCompatLlmClient(ModelEndpoint(base, "mock-model", key))
                .streamChat("mock-model", listOf("user" to "ping"), 0.0, 1, seen::add)
            val checks = JSONArray()
                .put(check("listed", listed is ConnectionOutcome.Connected, ModelConnectionTester.wording(listed)))
                .put(check("fullEndpoint", full is ConnectionOutcome.Connected, ModelConnectionTester.wording(full)))
                .put(check("noKey", noKey is ConnectionOutcome.Connected, ModelConnectionTester.wording(noKey)))
                .put(check("streamJsonFallback", stream.text == "pong" && seen == listOf("pong"), "text=${stream.text.length}, chunks=${seen.size}"))
            val ok = (0 until checks.length()).all { checks.getJSONObject(it).optBoolean("ok") }
            val result = JSONObject().put("ok", ok).put("port", port).put("checks", checks)
            outFile.parentFile?.mkdirs()
            outFile.writeText(result.toString(2))
            android.util.Log.i("ModelConnectionProbe", "MODEL_CONNECTION_PROBE|$result")
            check(ok) { "真机回环连接探针未全过：$result" }
        } catch (error: Throwable) {
            val failure = JSONObject().put("ok", false).put("port", port)
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
            outFile.parentFile?.mkdirs()
            outFile.writeText(failure.toString(2))
            android.util.Log.e("ModelConnectionProbe", "MODEL_CONNECTION_PROBE_FAILED|$failure", error)
        } finally {
            runOnUiThread { finish() }
        }
    }

    private fun check(name: String, ok: Boolean, detail: String): JSONObject =
        JSONObject().put("name", name).put("ok", ok).put("detail", detail)
}
