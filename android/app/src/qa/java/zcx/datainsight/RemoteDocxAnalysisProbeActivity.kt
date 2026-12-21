package zcx.datainsight

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.util.Log
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import com.stragent.core.report.ReportLib
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.cap.device.KeystoreProtector
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.CancellableLlmClient
import zcx.datainsight.platform.agent.ConnectionInput
import zcx.datainsight.platform.agent.ConnectionOutcome
import zcx.datainsight.platform.agent.CredentialStore
import zcx.datainsight.platform.agent.FilePrefsStore
import zcx.datainsight.platform.agent.InProcessSettings
import zcx.datainsight.platform.agent.KeyProfiles
import zcx.datainsight.platform.agent.KeyReceipt
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelConnectionTester
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient
import zcx.datainsight.platform.agent.QwenAccessMode
import zcx.datainsight.platform.agent.QwenEndpointRules
import zcx.datainsight.platform.agent.RedactingLlmClient
import zcx.datainsight.platform.agent.ReportMaterialPolicy
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.StrictDatasetCsv
import zcx.datainsight.platform.ocr.DocxImageOcr

/** QA-only：用已配置 Qwen Token Plan 对 DOCX 全文/OCR 做真实报告并留证；不是正常产品动线。 */
class RemoteDocxAnalysisProbeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "remote-docx-analysis").start()
    }

    private fun runProbe() {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DataInsight:remote-docx").apply {
            acquire(2 * 60 * 60_000L)
        }
        val stem = intent.getStringExtra("output") ?: "remote-docx-analysis-${System.currentTimeMillis()}"
        val outDir = File(filesDir, "benchmarks/$stem").apply { mkdirs() }
        val summary = JSONObject().put("ok", false).put("startedAt", System.currentTimeMillis())
            .put("probeType", "qa_remote_docx_not_product_ui")
        val calls = CopyOnWriteArrayList<JSONObject>()
        try {
            val path = intent.getStringExtra("path") ?: error("缺少 path")
            val source = File(path)
            check(source.isFile) { "文件不存在：$path" }
            val bytes = source.readBytes()
            val sourceSha = sha256(bytes)
            val prefs = FilePrefsStore(File(filesDir, "agent/prefs"))
            val profiles = KeyProfiles.decode(prefs.get(ModelSources.KEY_PROFILES, ""))
            val profile = profiles.firstOrNull { it.id == "qwen" }
                ?: profiles.firstOrNull { it.id.startsWith("qwen") }
                ?: error("没有已配置的 Qwen 档案")
            val receipt = CredentialStore(
                File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(profile.id),
            ).read()
            check(receipt is KeyReceipt.Present) { "Qwen 凭据不可用" }
            val key = receipt.key
            val configuredMode = QwenEndpointRules.modeForEndpoint(profile.baseUrl)
            val endpoint = when {
                configuredMode == QwenAccessMode.TOKEN_PLAN -> profile.baseUrl
                configuredMode == null -> profile.baseUrl
                QwenEndpointRules.isPlanKey(key) -> QwenAccessMode.TOKEN_PLAN.baseUrl
                else -> profile.baseUrl
            }
            check(!QwenEndpointRules.mismatch(key, endpoint)) { "Qwen Key 与端点类型不匹配" }
            val connectivity = ModelConnectionTester.test(
                ModelChatFetch, ModelListFetch,
                ConnectionInput(endpoint, profile.model, key, true, profile.id),
            )
            check(connectivity is ConnectionOutcome.Connected) {
                "Qwen 连接失败：${ModelConnectionTester.wording(connectivity)}"
            }
            summary.put("provider", profile.id).put("model", profile.model)
                .put("keyFingerprint", receipt.fingerprint)
                .put("configuredEndpoint", profile.baseUrl).put("reportEndpoint", endpoint)
                .put("endpointAdjusted", endpoint != profile.baseUrl)
                .put("connectivity", ModelConnectionTester.wording(connectivity))
                .put("sourceFile", source.name).put("sourceBytes", bytes.size).put("sourceSha256", sourceSha)
                .put("deviceModel", Build.MODEL)

            val decision = ImportDecision.decide(source.name, bytes).getOrThrow()
            val table = (decision as? ImportDecision.Mixed)?.table
            val prose = when (decision) {
                is ImportDecision.Prose -> decision.prose
                is ImportDecision.Mixed -> decision.prose
                is ImportDecision.Table -> error("这份 DOCX 只被判为表格，全文链没有启用")
            }
            val baseText = prose.content.segments.joinToString("\n\n") { it.text }
            val ocrStarted = System.currentTimeMillis()
            val ocr = DocxImageOcr.append(this, bytes, baseText)
            val ocrMs = System.currentTimeMillis() - ocrStarted
            val sandboxDir = File(filesDir.canonicalPath, "remote-docx-sandbox-$stem").apply {
                deleteRecursively(); mkdirs()
            }
            val sandbox = DatasetSandbox(sandboxDir)
            val imported = if (table != null) {
                sandbox.importMixed(source.name, ocr.text, StrictDatasetCsv.encode(table.columns, table.rows), System.currentTimeMillis())
            } else {
                sandbox.importProse(source.name, ocr.text, System.currentTimeMillis())
            }
            val entry = (imported as? ImportResult.Ok)?.entry ?: error("导入失败：${(imported as? ImportResult.Rejected)?.reason}")
            val input = SandboxDatasetRepository(sandbox).loadAnalysisInput(entry.id) ?: error("分析输入取不回")
            summary.put("decision", decision::class.simpleName).put("tableRows", table?.rows?.size ?: 0)
                .put("tableColumns", table?.columns?.size ?: 0).put("baseProseChars", baseText.length)
                .put("enrichedChars", ocr.text.length).put("segments", input.text?.segments?.size ?: 0)
                .put("ocrMs", ocrMs).put("ocrAttempted", ocr.attempted).put("ocrRecognized", ocr.recognized)
                .put("ocrEmpty", ocr.empty).put("ocrFailed", ocr.failed).put("ocrUnsupported", ocr.unsupported)
                .put("ocrSkippedByCap", ocr.skippedByCap)
            val expected = listOf("江北新区中心区地下空间一期项目", "监测频率", "预警等级", "全自动全站仪", "徕卡TM50")
            val coverage = JSONObject()
            expected.forEach { phrase -> coverage.put(phrase, ocr.text.contains(phrase)) }
            summary.put("textCoverage", coverage)
            writeSummary(outDir, summary)

            val transport = OpenAiCompatLlmClient(ModelEndpoint(endpoint, profile.model, key))
            val recording = RecordingLlmClient(transport, File(outDir, "calls.jsonl"), calls)
            val host = AgentHost(File(filesDir.canonicalPath, "remote-docx-agent-$stem").apply {
                deleteRecursively(); mkdirs()
            }, RedactingLlmClient(recording))
            try {
                val dataset = com.stragent.core.dataset.Dataset(
                    name = input.name,
                    importedAt = input.importedAtMs,
                    columns = input.columns,
                    rows = input.rows,
                    columnTypes = input.columnTypes,
                    text = input.text,
                )
                val overrides = mapOf(
                    ReportLib.INDUSTRY_PREF_KEY to "general",
                    ReportLib.TYPE_PREF_KEY to "standard",
                    ReportLib.STYLE_PREF_KEY to "professional",
                    ReportLib.DEPTH_PREF_KEY to "standard",
                )
                val requestedEngine = "report-deepdive"
                val result = host.report(dataset, styleOverrides = overrides, engineId = requestedEngine)
                File(outDir, "report.md").writeText(result.report)
                summary.put("ok", true).put("finishedAt", System.currentTimeMillis())
                    .put("settings", JSONObject().put("type", "standard").put("style", "professional")
                        .put("industry", "general").put("depth", "standard").put("depthLabel", InProcessSettings.depthLabel("standard")))
                    .put("requestedEngine", requestedEngine).put("engineId", result.engineId)
                    .put("engineFallback", ReportMaterialPolicy.routed(dataset, requestedEngine, overrides))
                    .put("materialRoute", ReportMaterialPolicy.REASON).put("reportFile", "report.md")
                    .put("elapsedMs", result.elapsedMs).put("reportChars", result.report.length)
                    .put("headings", headings(result.report)).put("gateFailed", result.gateFailed)
                    .put("qualityNotes", JSONArray(result.view.qualityNotes))
                    .put("verification", JSONObject().put("checked", result.verification.checked)
                        .put("unsourced", result.verification.unsourced.size)
                        .put("formula", result.verification.formula.size)
                        .put("arithmetic", result.verification.arithmetic.size)
                        .put("relations", result.verification.relations.size)
                        .put("fields", result.verification.fields.size))
                    .put("review", result.review?.let { review -> JSONObject().put("passed", review.passed)
                        .put("checked", review.checked).put("briefNumbers", review.briefNumbers)
                        .put("unsourced", review.unsourced.size).put("formula", review.formula.size)
                        .put("arithmetic", review.arithmetic.size).put("relations", review.relations.size)
                        .put("fields", review.fields.size) } ?: JSONObject().put("passed", false))
                    .put("usage", usage(calls)).put("calls", JSONArray(calls))
            } finally {
                host.close()
            }
        } catch (error: Throwable) {
            summary.put("ok", false).put("finishedAt", System.currentTimeMillis())
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
                .put("usage", usage(calls)).put("calls", JSONArray(calls))
            Log.e(TAG, "REMOTE_DOCX_ANALYSIS_FAILED|$summary", error)
        } finally {
            writeSummary(outDir, summary)
            wakeLock.release()
            runOnUiThread { finish() }
        }
    }

    private class RecordingLlmClient(
        private val delegate: LlmClient,
        private val callsFile: File,
        private val calls: MutableList<JSONObject>,
    ) : LlmClient, CancellableLlmClient {
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
            record(model, messages, temperature, maxTokens, false) { delegate.chat(model, messages, temperature, maxTokens) }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult = record(model, messages, temperature, maxTokens, onToken != null) {
            delegate.streamChat(model, messages, temperature, maxTokens, onToken)
        }

        override fun cancelActive() { (delegate as? CancellableLlmClient)?.cancelActive() }

        private fun record(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            stream: Boolean,
            block: () -> ChatResult,
        ): ChatResult {
            val started = System.currentTimeMillis()
            val row = JSONObject().put("model", model).put("messageCount", messages.size)
                .put("promptChars", messages.sumOf { it.second.length }).put("temperature", temperature)
                .put("maxTokens", maxTokens).put("stream", stream).put("startedAt", started)
            return try {
                val result = block()
                val tokens = (delegate as? OpenAiCompatLlmClient)?.lastTokenUsage
                row.put("ok", true).put("tokens", tokens ?: JSONObject.NULL).put("truncated", result.truncated)
                    .put("finishedAt", System.currentTimeMillis()).put("elapsedMs", System.currentTimeMillis() - started)
                result
            } catch (error: Throwable) {
                row.put("ok", false).put("error", error.javaClass.simpleName)
                    .put("finishedAt", System.currentTimeMillis()).put("elapsedMs", System.currentTimeMillis() - started)
                throw error
            } finally {
                synchronized(callsFile) {
                    calls += row
                    callsFile.appendText(row.toString() + "\n", Charsets.UTF_8)
                }
            }
        }
    }

    private companion object {
        const val TAG = "RemoteDocxAnalysisProbe"

        fun sha256(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { "%02x".format(it) }

        fun headings(text: String): JSONArray = JSONArray().also { out ->
            text.lineSequence().map(String::trim).filter { it.startsWith("#") }.forEach(out::put)
        }

        fun usage(calls: List<JSONObject>): JSONObject {
            val known = calls.mapNotNull { row -> if (row.has("tokens") && !row.isNull("tokens")) row.optInt("tokens") else null }
            return JSONObject().put("calls", calls.size).put("knownCalls", known.size)
                .put("unknownCalls", calls.size - known.size).put("knownTokens", known.sum())
        }

        fun writeSummary(dir: File, summary: JSONObject) {
            File(dir, "summary.json").writeText(summary.toString(2))
        }
    }
}
