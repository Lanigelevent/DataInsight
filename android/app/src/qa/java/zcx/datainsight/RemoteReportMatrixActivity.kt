package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import com.stragent.core.report.ReportLib
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.cap.device.KeystoreProtector
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.InProcessSettings
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.ModelUrl
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient
import zcx.datainsight.platform.agent.OpenAiWire
import zcx.datainsight.platform.agent.RedactingLlmClient

/** QA-only real-vendor connectivity and report-settings matrix. Never logs credentials. */
class RemoteReportMatrixActivity : Activity() {
    private data class Case(val id: String, val type: String, val style: String, val industry: String, val depth: String)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runMatrix() }, "remote-report-matrix").start()
    }

    private fun runMatrix() {
        val outDir = File(filesDir, "benchmarks/remote-report-matrix-${System.currentTimeMillis()}").apply { mkdirs() }
        val summary = JSONObject().put("ok", false).put("startedAt", System.currentTimeMillis())
        try {
            val prefs = FilePrefsStore(File(filesDir, "agent/prefs"))
            val profiles = KeyProfiles.decode(prefs.get(ModelSources.KEY_PROFILES, ""))
            val connectivity = JSONArray()
            for (id in listOf("qwen", "stepfun")) {
                val profile = profiles.firstOrNull { it.id == id }
                if (profile == null) {
                    connectivity.put(JSONObject().put("provider", id).put("ok", false).put("error", "profile_missing"))
                    continue
                }
                val receipt = CredentialStore(
                    File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(id),
                ).read()
                if (receipt !is KeyReceipt.Present) {
                    connectivity.put(JSONObject().put("provider", id).put("ok", false).put("error", "key_unreadable"))
                    continue
                }
                val endpoints = if (id == "qwen") listOf(
                    profile.baseUrl,
                    "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
                    "https://coding.dashscope.aliyuncs.com/v1",
                ) else listOf(profile.baseUrl)
                for (endpoint in endpoints.distinct()) {
                    connectivity.put(connectivity(profile.id, endpoint, profile.model, receipt.key))
                }
            }
            summary.put("connectivity", connectivity)

            val qwen = profiles.firstOrNull { it.id == "qwen" }
            val qwenKey = qwen?.let { profile ->
                CredentialStore(File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(profile.id)).read()
            }
            if (qwen == null || qwenKey !is KeyReceipt.Present) {
                summary.put("ok", false).put("error", "qwen_not_ready")
                writeSummary(outDir, summary)
                return
            }
            val workingQwenEndpoint = (0 until connectivity.length()).mapNotNull { connectivity.getJSONObject(it) }
                .firstOrNull { it.optString("provider") == "qwen" && it.optBoolean("ok") }
                ?.optString("endpoint")
            if (workingQwenEndpoint == null) {
                summary.put("ok", false).put("error", "qwen_endpoint_unavailable")
                writeSummary(outDir, summary)
                return
            }
            val reportQwen = qwen.copy(baseUrl = workingQwenEndpoint, label = "阿里云百炼（Qwen Token Plan）")
            if (intent.getBooleanExtra("repairQwen", false) && qwen.baseUrl != workingQwenEndpoint) {
                val repaired = profiles.map { if (it.id == "qwen") reportQwen else it }
                prefs.set(ModelSources.KEY_PROFILES, KeyProfiles.encode(repaired))
                summary.put("repairedQwenEndpoint", workingQwenEndpoint)
            }
            summary.put("reportEndpoint", workingQwenEndpoint)

            val client = RedactingLlmClient(OpenAiCompatLlmClient(ModelEndpoint(reportQwen.baseUrl, reportQwen.model, qwenKey.key)))
            val host = AgentHost(File(filesDir, "agent-qa-remote-matrix-${System.currentTimeMillis()}"), client)
            val dataset = host.datasetOf("零售门店月度样本", SAMPLE_CSV, System.currentTimeMillis())
            val reports = JSONArray()
            summary.put("reports", reports)
            val only = intent.getStringExtra("only")?.split(',')?.map(String::trim)?.filter(String::isNotEmpty)
            val cases = if (only.isNullOrEmpty()) CASES else CASES.filter { it.id in only }
            for (case in cases) {
                val record = runReport(host, dataset, case, outDir)
                reports.put(record)
                writeSummary(outDir, summary)
            }
            summary.put("ok", reports.length() == cases.size && (0 until reports.length()).all { reports.getJSONObject(it).optBoolean("ok") })
            summary.put("finishedAt", System.currentTimeMillis())
            writeSummary(outDir, summary)
            host.close()
        } catch (error: Throwable) {
            summary.put("ok", false).put("error", error.javaClass.simpleName).put("message", error.message ?: "")
            summary.put("finishedAt", System.currentTimeMillis())
            writeSummary(outDir, summary)
            android.util.Log.e("RemoteReportMatrix", "REMOTE_REPORT_MATRIX_FAILED|$summary", error)
        } finally {
            runOnUiThread { finish() }
        }
    }

    private fun connectivity(provider: String, base: String, model: String, key: String): JSONObject {
        val started = System.nanoTime()
        return try {
            val body = JSONObject().put("model", model).put("messages", JSONArray().put(
                JSONObject().put("role", "user").put("content", "ping"),
            )).put("max_tokens", 1).put("stream", false).toString()
            val (code, reply) = ModelChatFetch.call(ModelUrl.chatUrl(base).toString(), key, body)
            val ok = code in 200..299 && OpenAiWire.hasReplyShape(reply)
            val error = providerError(reply, key)
            JSONObject().put("provider", provider).put("endpoint", base).put("model", model).put("ok", ok)
                .put("http", code).put("replyShape", OpenAiWire.hasReplyShape(reply))
                .put("errorCode", error.first).put("providerMessage", error.second)
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        } catch (error: Throwable) {
            JSONObject().put("provider", provider).put("model", model).put("ok", false)
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        }
    }

    private fun runReport(host: AgentHost, dataset: com.stragent.core.dataset.Dataset, case: Case, outDir: File): JSONObject {
        val started = System.nanoTime()
        return try {
            val overrides = mapOf(
                ReportLib.INDUSTRY_PREF_KEY to case.industry,
                ReportLib.TYPE_PREF_KEY to case.type,
                ReportLib.STYLE_PREF_KEY to case.style,
                ReportLib.DEPTH_PREF_KEY to case.depth,
            )
            val result = host.report(dataset, styleOverrides = overrides, engineId = "report-standard")
            File(outDir, "${case.id}.md").writeText(result.report)
            val typeLabel = ReportLib.reportTypes.first { it.id == case.type }.label
            val styleLabel = ReportLib.reportStyles.first { it.id == case.style }.label
            val industryLabel = ReportLib.industries.first { it.id == case.industry }.label
            JSONObject().put("id", case.id).put("ok", true)
                .put("type", case.type).put("typeLabel", typeLabel)
                .put("style", case.style).put("styleLabel", styleLabel)
                .put("industry", case.industry).put("industryLabel", industryLabel)
                .put("depth", case.depth).put("depthLabel", InProcessSettings.depthLabel(case.depth))
                .put("engineId", result.engineId).put("elapsedMs", result.elapsedMs)
                .put("chars", result.report.length).put("headings", headings(result.report))
                .put("gateFailed", result.gateFailed).put("verificationChecked", result.verification.checked)
                .put("verificationUnsourced", result.verification.unsourced.size)
                .put("reviewPassed", result.review?.passed ?: false)
                .put("file", "${case.id}.md")
        } catch (error: Throwable) {
            JSONObject().put("id", case.id).put("ok", false).put("type", case.type)
                .put("style", case.style).put("industry", case.industry).put("depth", case.depth)
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        }
    }

    private fun providerError(body: String, key: String): Pair<String, String> = runCatching {
        val root = JSONObject(body)
        val error = root.optJSONObject("error")
        val code = error?.optString("code").orEmpty().ifBlank { root.optString("code") }
        val message = error?.optString("message").orEmpty().ifBlank { root.optString("message") }
            .replace(key, "***").take(300)
        code.take(80) to message
    }.getOrDefault("" to "")

    private fun headings(text: String): JSONArray = JSONArray().also { out ->
        text.lineSequence().map(String::trim).filter { it.startsWith("#") }.forEach(out::put)
    }

    private fun writeSummary(dir: File, summary: JSONObject) {
        File(dir, "summary.json").writeText(summary.toString(2))
        android.util.Log.i("RemoteReportMatrix", "REMOTE_REPORT_MATRIX|${dir.name}|ok=${summary.optBoolean("ok")}")
    }

    private companion object {
        val CASES = listOf(
            Case("standard-general", "standard", "professional", "general", "standard"),
            Case("executive-brief", "executive", "professional", "general", "brief"),
            Case("bulletin-concise", "bulletin", "concise", "general", "brief"),
            Case("deepdive-ecommerce", "deepdive", "indepth", "ecommerce", "deep"),
            Case("compare-ecommerce", "compare", "professional", "ecommerce", "standard"),
            Case("anomaly-manufacturing", "anomaly", "detective", "manufacturing", "standard"),
        )
        val SAMPLE_CSV = """
            月份,门店,销售额,利润,订单量,折扣率
            1月,东店,1200,300,40,0.05
            2月,东店,800,220,32,0.08
            3月,东店,1500,420,55,0.04
            4月,东店,9800,120,60,0.35
            5月,东店,1600,450,58,0.04
            6月,东店,1750,510,62,0.03
            1月,西店,1500,390,48,0.06
            2月,西店,1650,430,52,0.05
            3月,西店,1820,480,55,0.05
            4月,西店,1980,530,58,0.04
            5月,西店,2150,590,61,0.04
            6月,西店,2320,650,64,0.03
        """.trimIndent()
    }
}
