package zcx.datainsight

import android.app.Activity
import android.os.Bundle
import com.stragent.core.csv.Csv
import com.stragent.core.dataset.Dataset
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
import zcx.datainsight.platform.agent.LlmTransportException
import zcx.datainsight.platform.agent.ModelCredential
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelSources
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient
import zcx.datainsight.platform.agent.RedactingLlmClient
import zcx.datainsight.platform.dataset.ImportDecision

/**
 * QA-only：47 行业 × 8 风格真实报告矩阵（可续跑）。
 *
 * - 真实调用需用户按轮授权；`mockBaseUrl` 仅供机制干跑（假 Key，不冒充模型质量）。
 * - 样本目录约定：`filesDir/matrix-samples/<industry-id>/<file>.(docx|pdf|pptx|xlsx)`；
 *   行业样本缺失时如实记 `sample_unavailable`，不跳过计数。
 * - 续跑：`resumeDir/progress.json` 记已完成 case id；重跑同目录自动跳过。
 * - 固定报告类型/深度（默认 standard/standard），矩阵轴为行业 × 风格。
 */
class SamplesMatrixActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runMatrix() }, "samples-matrix").start()
    }

    private fun runMatrix() {
        val resumeDir = File(
            intent.getStringExtra("resumeDir") ?: File(filesDir, "benchmarks/matrix-resume").absolutePath,
        ).apply { mkdirs() }
        val textConcurrency = intent.getStringExtra("textConcurrency")?.toIntOrNull()?.coerceIn(1, 16)
        if (textConcurrency != null) {
            com.stragent.core.config.Config.source = { name ->
                if (name == "STRAGENT_TEXT_CONCURRENCY") textConcurrency.toString() else null
            }
        }
        val summary = JSONObject().put("ok", false).put("startedAt", System.currentTimeMillis())
        val reports = JSONArray()
        summary.put("reports", reports)
        AnalysisForegroundLease.begin(this, "报告矩阵")
        var host: AgentHost? = null
        try {
            val mockBase = intent.getStringExtra("mockBaseUrl")
            val client: com.stragent.core.ports.LlmClient
            if (mockBase != null) {
                client = RedactingLlmClient(
                    OpenAiCompatLlmClient(
                        ModelEndpoint(mockBase, intent.getStringExtra("mockModel") ?: "mock-model",
                            intent.getStringExtra("mockKey") ?: "test-only-key"),
                    ),
                )
                summary.put("mock", true).put("reportEndpoint", mockBase)
            } else {
                val prefs = FilePrefsStore(File(filesDir, "agent/prefs"))
                val profiles = KeyProfiles.decode(prefs.get(ModelSources.KEY_PROFILES, ""))
                val providerId = intent.getStringExtra("providerId")?.trim()?.takeIf { it.isNotEmpty() } ?: "qwen"
                val profile = profiles.firstOrNull { it.id == providerId }
                    ?: profiles.firstOrNull { it.id.startsWith(providerId) }
                    ?: error("没有已配置的 $providerId 档案")
                val receipt = CredentialStore(
                    File(filesDir, ModelCredential.DIR), KeystoreProtector(), KeyProfiles.credentialFile(profile.id),
                ).read()
                check(receipt is KeyReceipt.Present) { "${profile.id} 凭据不可用" }
                val model = intent.getStringExtra("modelOverride")?.trim()?.takeIf { it.isNotEmpty() } ?: profile.model
                val minBudget = intent.getStringExtra("minBudget")?.toIntOrNull() ?: 16384
                client = MinimumBudgetLlmClient(
                    RedactingLlmClient(
                        OpenAiCompatLlmClient(
                            ModelEndpoint(profile.baseUrl, model, receipt.key),
                            callTimeoutMs = 12 * 60 * 1000,
                        ),
                    ),
                    minBudget,
                )
                summary.put("reportEndpoint", profile.baseUrl).put("model", model).put("provider", profile.id)
                summary.put("minBudget", minBudget)
            }
            /* 稳定宿主根：断点（checkpoints/）与 kv 草稿跨进程重启可续；按流隔离，
             * 避免 finance/healthcare 等同一行业在多条并发流里共用断点文件互相踩。 */
            val matrixHost = AgentHost(File(filesDir, "agent-qa-samples-matrix-${resumeDir.name}"), client)
            host = matrixHost
            val samplesDir = File(
                intent.getStringExtra("samplesDir") ?: File(filesDir, "matrix-samples").absolutePath,
            )
            val industries = intent.getStringExtra("industries")?.split(',')?.map(String::trim)
                ?.filter(String::isNotEmpty) ?: ReportLib.industries.map { it.id }
            val styles = intent.getStringExtra("styles")?.split(',')?.map(String::trim)
                ?.filter(String::isNotEmpty) ?: ReportLib.reportStyles.map { it.id }
            val type = intent.getStringExtra("type") ?: "standard"
            val depth = intent.getStringExtra("depth") ?: "standard"
            val done = readDone(resumeDir)
            summary.put("industries", industries.size).put("styles", styles.size).put("type", type).put("depth", depth)
            summary.put("textConcurrency", textConcurrency ?: 3)
            summary.put("engineId", intent.getStringExtra("engineId")?.trim()?.takeIf { it.isNotEmpty() } ?: "report-standard")
            var failed = 0
            var aborted = false
            loops@ for (industry in industries) {
                val pending = styles.filter { "${industry}__$it" !in done }
                if (pending.isEmpty()) continue
                val sample = findSample(samplesDir, industry)
                if (sample == null) {
                    // 样本缺失是确定性终态：记入进度避免看门狗为 done<total 反复空转重挂。
                    reports.put(JSONObject().put("industry", industry).put("ok", false).put("error", "sample_unavailable"))
                    failed += 1
                    for (style in pending) done.add("${industry}__$style")
                    writeProgress(resumeDir, done)
                    writeSummary(resumeDir, summary)
                    continue
                }
                val dataset = runCatching { importSample(sample) }.getOrNull()
                if (dataset == null) {
                    // 导入失败可能是瞬时资源问题：不记 done，收束本流交给看门狗稍后重试。
                    reports.put(JSONObject().put("industry", industry).put("ok", false).put("error", "sample_import_failed"))
                    failed += 1
                    aborted = true
                    summary.put("abortedBy", industry)
                    writeSummary(resumeDir, summary)
                    break@loops
                }
                for (style in pending) {
                    val id = "${industry}__$style"
                    val record = runReport(matrixHost, dataset, id, industry, style, type, depth, resumeDir)
                    reports.put(record)
                    if (record.optBoolean("ok")) {
                        done.add(id)
                        writeProgress(resumeDir, done)
                        writeSummary(resumeDir, summary)
                        continue
                    }
                    failed += 1
                    if (record.optBoolean("retryable")) {
                        /* 远端抖动/超时：不写 done、立刻收束本流；看门狗稍后重挂，
                         * agent/kv 里的章节草稿与要点缓存让同一 case 从断点续跑，
                         * 不把剩余 case 一起打向坏服务端。 */
                        aborted = true
                        summary.put("abortedBy", id)
                        writeSummary(resumeDir, summary)
                        break@loops
                    }
                    // 确定性失败：记 done 防止整条流被单例卡死；record.ok=false 如实留痕。
                    done.add(id)
                    writeProgress(resumeDir, done)
                    writeSummary(resumeDir, summary)
                }
            }
            summary.put("ok", failed == 0)
            summary.put("failed", failed)
            summary.put("aborted", aborted)
            summary.put("finishedAt", System.currentTimeMillis())
            writeSummary(resumeDir, summary)
            matrixHost.close()
            host = null
        } catch (error: Throwable) {
            summary.put("ok", false).put("error", error.javaClass.simpleName).put("message", error.message ?: "")
            summary.put("finishedAt", System.currentTimeMillis())
            writeSummary(resumeDir, summary)
            android.util.Log.e("SamplesMatrix", "SAMPLES_MATRIX_FAILED|$summary", error)
        } finally {
            runCatching { host?.close() }
            AnalysisForegroundLease.end(this)
            runOnUiThread { finish() }
        }
    }

    private fun importSample(file: File): Dataset {
        val bytes = file.readBytes()
        val decision = ImportDecision.decide(file.name, bytes).getOrThrow()
        val now = System.currentTimeMillis()
        return when (decision) {
            is ImportDecision.Table -> Dataset(
                file.name, now, decision.table.columns, decision.table.rows,
                Csv.inferTypes(decision.table.rows, decision.table.columns.size),
            )
            is ImportDecision.Prose -> Dataset(
                file.name, now, emptyList(), emptyList(), emptyList(), text = decision.prose.content,
            )
            is ImportDecision.Mixed -> Dataset(
                file.name, now, decision.table.columns, decision.table.rows,
                Csv.inferTypes(decision.table.rows, decision.table.columns.size), text = decision.prose.content,
            )
        }
    }

    private fun findSample(dir: File, industry: String): File? {
        val exts = setOf("docx", "pdf", "pptx", "xlsx")
        val sub = File(dir, industry)
        val candidates = (sub.listFiles()?.toList().orEmpty() + dir.listFiles()?.filter { it.isFile && it.name.startsWith("$industry.") }.orEmpty())
            .filter { it.isFile && it.extension.lowercase() in exts }
        return candidates.sortedBy { it.name }.firstOrNull()
    }

    private fun runReport(
        host: AgentHost,
        dataset: Dataset,
        id: String,
        industry: String,
        style: String,
        type: String,
        depth: String,
        outDir: File,
    ): JSONObject {
        val started = System.nanoTime()
        return try {
            val overrides = mapOf(
                ReportLib.INDUSTRY_PREF_KEY to industry,
                ReportLib.TYPE_PREF_KEY to type,
                ReportLib.STYLE_PREF_KEY to style,
                ReportLib.DEPTH_PREF_KEY to depth,
            )
            val result = host.report(
                dataset,
                styleOverrides = overrides,
                engineId = intent.getStringExtra("engineId")?.trim()?.takeIf { it.isNotEmpty() } ?: "report-standard",
            )
            File(outDir, "$id.md").writeText(result.report)
            JSONObject().put("id", id).put("ok", true)
                .put("industry", industry).put("style", style).put("type", type).put("depth", depth)
                .put("engineId", result.engineId).put("elapsedMs", result.elapsedMs)
                .put("chars", result.report.length)
                .put("gateFailed", result.gateFailed)
                .put("verificationChecked", result.verification.checked)
                .put("verificationUnsourced", result.verification.unsourced.size)
                .put("reviewPassed", result.review?.passed ?: false)
                .put("file", "$id.md")
        } catch (error: Throwable) {
            JSONObject().put("id", id).put("ok", false)
                .put("industry", industry).put("style", style).put("type", type).put("depth", depth)
                .put("error", error.javaClass.simpleName).put("message", error.message ?: "")
                .put("retryable", error is LlmTransportException)
                .put("elapsedMs", (System.nanoTime() - started) / 1_000_000)
        }
    }

    private fun readDone(dir: File): MutableSet<String> {
        val f = File(dir, "progress.json")
        if (!f.exists()) return mutableSetOf()
        return runCatching {
            val arr = JSONObject(f.readText()).optJSONArray("done") ?: JSONArray()
            (0 until arr.length()).map { arr.getString(it) }.toMutableSet()
        }.getOrDefault(mutableSetOf())
    }

    private fun writeProgress(dir: File, done: Set<String>) {
        File(dir, "progress.json").writeText(JSONObject().put("done", JSONArray(done.sorted())).toString(2))
    }

    private fun writeSummary(dir: File, summary: JSONObject) {
        File(dir, "summary.json").writeText(summary.toString(2))
        android.util.Log.i("SamplesMatrix", "SAMPLES_MATRIX|${dir.name}|ok=${summary.optBoolean("ok")}")
    }
}

/** QA-only：推理模型在 4096 预算下常把额度花在 reasoning_content（空且截断），每次都要放大重试；直接给足起步预算，省掉一轮往返。
 *  长尾 503/超时由上层收束：抛 LlmTransportException 让本流退出、看门狗重挂后从 agent/kv 增量缓存续跑；
 *  仅对快速连接失败做 1 次 5s 重试；单次调用硬上限由 OpenAiCompatLlmClient.callTimeoutMs（12 分钟）保证。 */
private class MinimumBudgetLlmClient(
    private val inner: com.stragent.core.ports.LlmClient,
    private val minBudget: Int,
) : com.stragent.core.ports.LlmClient {
    override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): com.stragent.core.ports.ChatResult =
        transportRetry { inner.chat(model, messages, temperature, maxOf(maxTokens, minBudget)) }

    override fun streamChat(
        model: String,
        messages: List<Pair<String, String>>,
        temperature: Double,
        maxTokens: Int,
        onToken: ((String) -> Unit)?,
    ): com.stragent.core.ports.ChatResult =
        transportRetry { inner.streamChat(model, messages, temperature, maxOf(maxTokens, minBudget), onToken) }

    private fun <T> transportRetry(block: () -> T): T {
        var attempt = 1
        while (true) {
            try {
                return block()
            } catch (error: LlmTransportException) {
                val message = error.message.orEmpty()
                // 长尾 503（OpenCode Go 约 680s 才回）与 12 分钟硬超时不在原地重试：每块/每章已增量落盘，
                // 直接抛给上层收束本流，看门狗重挂后从断点续跑；仅对快速连接失败做 1 次短退避重试。
                if (!message.contains("连接失败") || attempt >= 2) throw error
                android.util.Log.w("SamplesMatrix", "fast_transport_retry|attempt=$attempt|$message")
                try {
                    Thread.sleep(5_000L)
                } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                    throw error
                }
                attempt += 1
            }
        }
    }
}
