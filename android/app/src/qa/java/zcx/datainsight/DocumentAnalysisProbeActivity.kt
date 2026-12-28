package zcx.datainsight

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.util.Log
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.AnalysisForegroundLease
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.LocalLlmClient
import zcx.datainsight.platform.agent.ReportMaterialPolicy
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.ocr.DocxImageOcr
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.StrictDatasetCsv

/** QA-only：用任意 DOCX 验证全文、全部表格与内嵌图片 OCR 是否进入真实报告链。 */
class DocumentAnalysisProbeActivity : Activity() {
    private val finished = AtomicBoolean(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "document-analysis-probe").start()
    }

    private fun runProbe() {
        val analysisThread = Thread.currentThread()
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DataInsight:docx-analysis").apply { acquire(2 * 60 * 60 * 1000L) }
        val outDir = File(filesDir, "benchmarks").apply { mkdirs() }
        val stem = intent.getStringExtra("output") ?: "docx-analysis-review"
        val outFile = File(outDir, "$stem.json")
        try {
            val path = intent.getStringExtra("path") ?: error("缺少 path")
            val source = File(path)
            check(source.isFile) { "文件不存在：$path" }
            val bytes = source.readBytes()
            val decision = ImportDecision.decide(source.name, bytes).getOrThrow()
            val table = (decision as? ImportDecision.Mixed)?.table
            val prose = when (decision) {
                is ImportDecision.Prose -> decision.prose
                is ImportDecision.Mixed -> decision.prose
                is ImportDecision.Table -> error("这份 DOCX 只被判为表格，全文链没有启用")
            }
            val baseText = prose.content.segments.joinToString("\n\n") { it.text }
            val ocr = DocxImageOcr.append(this, bytes, baseText)
            val sandboxDir = File(filesDir.canonicalPath, "docx-analysis-sandbox").apply { deleteRecursively(); mkdirs() }
            val sandbox = DatasetSandbox(sandboxDir)
            val imported = if (table != null) {
                sandbox.importMixed(source.name, ocr.text, StrictDatasetCsv.encode(table.columns, table.rows), System.currentTimeMillis())
            } else {
                sandbox.importProse(source.name, ocr.text, System.currentTimeMillis())
            }
            val entry = (imported as? ImportResult.Ok)?.entry ?: error("导入失败：${(imported as? ImportResult.Rejected)?.reason}")
            val input = SandboxDatasetRepository(sandbox).loadAnalysisInput(entry.id) ?: error("分析输入取不回")
            val summary = JSONObject()
                .put("file", source.name)
                .put("bytes", bytes.size)
                .put("decision", decision::class.simpleName)
                .put("tableRows", table?.rows?.size ?: 0)
                .put("tableColumns", table?.columns?.size ?: 0)
                .put("baseProseChars", baseText.length)
                .put("enrichedChars", ocr.text.length)
                .put("segments", input.text?.segments?.size ?: 0)
                .put("ocrAttempted", ocr.attempted)
                .put("ocrRecognized", ocr.recognized)
                .put("ocrEmpty", ocr.empty)
                .put("ocrFailed", ocr.failed)
                .put("ocrUnsupported", ocr.unsupported)
                .put("ocrSkippedByCap", ocr.skippedByCap)
                .put("deviceModel", Build.MODEL)
            val expected = listOf("江北新区中心区地下空间一期项目", "监测频率", "预警等级", "全自动全站仪", "徕卡TM50")
            val coverage = JSONObject()
            expected.forEach { phrase -> coverage.put(phrase, ocr.text.contains(phrase)) }
            summary.put("textCoverage", coverage)
            if (intent.getBooleanExtra("analyze", true)) {
                val modelDir = File(intent.getStringExtra("modelDir") ?: File(filesDir, "models/qwen3.5-4b").absolutePath)
                val modelId = intent.getStringExtra("modelId") ?: modelDir.name
                val lastProgress = AtomicLong(System.currentTimeMillis())
                // 2026-12-23：与生产同口径读运行时选项（覆盖文件 files/agent/local-runtime.json 可切 kvcache_mmap 等）
                // 2026-12-24 第二刀：本探针走本地通道——默认与 AccessController 同口径跳过语义审查；
                // QA 对照实验可通过 semanticReview=true 显式开启（不改变产品默认策略）。
                val semanticReview = intent.getBooleanExtra("semanticReview", false)
                System.setProperty("stragent.skip.semantic.review", if (semanticReview) "0" else "1")
                zcx.datainsight.platform.agent.residentLocalLlm.setOptions(
                    zcx.datainsight.platform.agent.LocalRuntimeOptions.load(filesDir),
                )
                val client = ProgressLlmClient(
                    LocalLlmClient(modelDir, modelId),
                ) {
                    lastProgress.set(System.currentTimeMillis())
                }
                val host = AgentHost(
                    File(filesDir.canonicalPath, "docx-analysis-agent").apply { deleteRecursively(); mkdirs() },
                    client,
                    onProgress = { phase, progress ->
                        Log.i(TAG, "DOCX_ANALYSIS_PROGRESS|$phase|${progress?.done}/${progress?.total}|${progress?.title}")
                    },
                )
                AnalysisForegroundLease.begin(this, "DOCX 分析验证")
                Thread({
                    while (!finished.get()) {
                        if (System.currentTimeMillis() - lastProgress.get() >= TimeUnit.MINUTES.toMillis(5)) {
                            val dumpFile = File(outDir, "$stem-thread-dump-${System.currentTimeMillis()}.txt")
                            val single = "Thread ${analysisThread.name} (${analysisThread.id}) state=${analysisThread.state}\n" +
                                analysisThread.stackTrace.joinToString("\n") { "    at $it" }
                            runCatching { dumpFile.writeText(single) }
                            Log.e(TAG, "DOCX_ANALYSIS_THREAD_DUMP|$single")
                            runCatching {
                                val all = Thread.getAllStackTraces().entries.joinToString("\n\n") { (thread, frames) ->
                                    "Thread ${thread.name} (${thread.id}) state=${thread.state}\n" +
                                        frames.joinToString("\n") { "    at $it" }
                                }
                                dumpFile.appendText("\n\n$all")
                            }.onFailure { Log.e(TAG, "DOCX_ANALYSIS_ALL_THREADS_FAILED", it) }
                            break
                        }
                        Thread.sleep(10_000)
                    }
                }, "document-analysis-watchdog").apply { isDaemon = true; start() }
                try {
                    val dataset = com.stragent.core.dataset.Dataset(
                        name = input.name,
                        importedAt = input.importedAtMs,
                        columns = input.columns,
                        rows = input.rows,
                        columnTypes = input.columnTypes,
                        text = input.text,
                    )
                    Log.i(TAG, "DOCX_ANALYSIS_REPORT_BEGIN")
                    val result = host.report(
                        dataset,
                        styleOverrides = mapOf(
                            "agent.engine" to "report-deepdive",
                            "analysis.reportType" to "standard",
                            "analysis.industry" to "general",
                            "analysis.style" to "professional",
                            "analysis.depth" to "standard",
                        ),
                        engineId = "report-deepdive",
                        localBrief = true,
                    )
                    Log.i(TAG, "DOCX_ANALYSIS_REPORT_END chars=${result.report.length}")
                    File(outDir, "$stem.md").writeText(result.report)
                    summary.put("reportChars", result.report.length)
                        .put("engineId", result.engineId)
                        .put("materialRoute", ReportMaterialPolicy.REASON)
                        .put("gateFailed", result.gateFailed)
                        .put("reviewPassed", result.review?.passed ?: false)
                    // 2026-12-23 gateFailed 排查：把门禁明细带出来（不改变判定，只加读数）
                    val v = result.verification
                    summary.put("verify", JSONObject()
                        .put("checked", v.checked)
                        .put("unsourced", v.unsourced.size)
                        .put("formula", v.formula.size)
                        .put("arithmetic", v.arithmetic.size)
                        .put("relations", v.relations.size)
                        .put("fields", v.fields.size)
                        .put("unsourcedSample", v.unsourced.take(8).joinToString(" | ") { it.value + "@" + it.context.take(40) })
                        .put("formulaSample", v.formula.take(8).joinToString(" | ") { it.value + "@" + it.context.take(40) })
                        .put("relationSample", v.relations.take(4).joinToString(" | ") { it.claimed + "≠" + it.expected })
                        .put("fieldSample", v.fields.take(4).joinToString(" | ") { it.field }))
                    result.review?.let { r ->
                        summary.put("review", JSONObject()
                            .put("checked", r.checked)
                            .put("briefNumbers", r.briefNumbers)
                            .put("unsourced", r.unsourced.size)
                            .put("formula", r.formula.size)
                            .put("arithmetic", r.arithmetic.size)
                            .put("relations", r.relations.size)
                            .put("fields", r.fields.size)
                            .put("unsourcedSample", r.unsourced.take(8).joinToString(" | ").take(400))
                            .put("formulaSample", r.formula.take(8).joinToString(" | ").take(400))
                            .put("relationSample", r.relations.take(4).joinToString(" | ").take(400))
                            .put("fieldSample", r.fields.take(4).joinToString(" | ").take(200)))
                    }
                    /* 2026-12-24 语义审查排查：1,283 token 输出偏长——把 semantic 明细/计数与 qualityNotes 落进结果，
                     * 下次真机轮可直接取回（此前只有 token 数，取不回 issue 明细）。 */
                    val semantic = result.view.semantic
                    summary.put("semanticCount", semantic.size)
                        .put("semantic", JSONArray(semantic.take(40).map { issue ->
                            JSONObject().put("kind", issue.kind).put("quote", issue.quote.take(120)).put("why", issue.why.take(160))
                        }))
                        .put("qualityNotes", JSONArray(result.view.qualityNotes.take(40)))
                        .put("semanticReviewRequested", semanticReview)
                } finally {
                    Log.i(TAG, "DOCX_ANALYSIS_HOST_CLOSE_BEGIN")
                    host.close()
                    Log.i(TAG, "DOCX_ANALYSIS_HOST_CLOSE_END")
                    AnalysisForegroundLease.end(this)
                }
            }
            outFile.writeText(summary.toString(2))
            Log.i(TAG, "DOCX_ANALYSIS_PROBE|$summary")
        } catch (error: Throwable) {
            val failure = JSONObject()
                .put("error", error.javaClass.simpleName)
                .put("message", error.message ?: "")
                .put("file", outFile.absolutePath)
            File(outDir, "$stem-failed-${System.currentTimeMillis()}.json").writeText(failure.toString(2))
            Log.e(TAG, "DOCX_ANALYSIS_PROBE_FAILED|$failure", error)
        } finally {
            wakeLock.release()
            finished.set(true)
            runOnUiThread { finish() }
        }
    }

    private class ProgressLlmClient(
        private val delegate: LlmClient,
        private val onProgress: () -> Unit,
    ) : LlmClient {
        override fun chat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
        ): ChatResult {
            onProgress()
            Log.i("DocumentAnalysisProbe", "DOCX_ANALYSIS_MODEL_BEGIN|chat|messages=${messages.size}|chars=${messages.sumOf { it.second.length }}")
            return delegate.chat(model, messages, temperature, maxTokens).also {
                onProgress()
                Log.i("DocumentAnalysisProbe", "DOCX_ANALYSIS_MODEL_END|chat|chars=${it.text.length}")
            }
        }

        override fun streamChat(
            model: String,
            messages: List<Pair<String, String>>,
            temperature: Double,
            maxTokens: Int,
            onToken: ((String) -> Unit)?,
        ): ChatResult {
            onProgress()
            Log.i("DocumentAnalysisProbe", "DOCX_ANALYSIS_MODEL_BEGIN|stream|messages=${messages.size}|chars=${messages.sumOf { it.second.length }}")
            return delegate.streamChat(model, messages, temperature, maxTokens, onToken).also {
                onProgress()
                Log.i("DocumentAnalysisProbe", "DOCX_ANALYSIS_MODEL_END|stream|chars=${it.text.length}")
            }
        }
    }

    private companion object { const val TAG = "DocumentAnalysisProbe" }
}
