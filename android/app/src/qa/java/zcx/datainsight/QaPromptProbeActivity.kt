package zcx.datainsight

import android.app.Activity
import android.content.Context
import android.os.Bundle
import android.os.PowerManager
import android.util.Log
import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import zcx.datainsight.platform.agent.AgentHost
import zcx.datainsight.platform.agent.LocalRuntimeOptions
import zcx.datainsight.platform.agent.NativeLocalLlm
import zcx.datainsight.platform.agent.budgetedLocalPrompt
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.StrictDatasetCsv
import zcx.datainsight.platform.ocr.DocxImageOcr

/** QA-only：① dump 模式用假模型抓真实提示词；② run 模式对给定提示词跑原生生成（定因/对照）。 */
class QaPromptProbeActivity : Activity() {
    private val finished = AtomicBoolean(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Thread({ runProbe() }, "qa-prompt-probe").start()
    }

    private fun runProbe() {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DataInsight:qa-prompt-probe").apply { acquire(2 * 60 * 60 * 1000L) }
        val outDir = File(filesDir, "qa-prompt-probe").apply { mkdirs() }
        try {
            val mode = intent.getStringExtra("mode") ?: "dump"
            val stem = intent.getStringExtra("output") ?: "qa-prompt-probe"
            if (mode == "dump") runDump(outDir, stem) else runGenerate(outDir, stem)
        } catch (error: Throwable) {
            Log.e(TAG, "QA_PROMPT_PROBE_FAILED", error)
            runCatching { File(outDir, "failed-${System.currentTimeMillis()}.txt").writeText(error.stackTraceToString()) }
        } finally {
            wakeLock.release()
            finished.set(true)
            runOnUiThread { finish() }
        }
    }

    private fun runDump(outDir: File, stem: String) {
        val path = intent.getStringExtra("path") ?: error("缺少 path")
        val source = File(path)
        check(source.isFile) { "文件不存在：$path" }
        val bytes = source.readBytes()
        val decision = ImportDecision.decide(source.name, bytes).getOrThrow()
        val table = (decision as? ImportDecision.Mixed)?.table
        val prose = when (decision) {
            is ImportDecision.Prose -> decision.prose
            is ImportDecision.Mixed -> decision.prose
            is ImportDecision.Table -> error("这份 DOCX 只被判为表格")
        }
        val baseText = prose.content.segments.joinToString("\n\n") { it.text }
        val ocr = DocxImageOcr.append(this, bytes, baseText)
        val sandboxDir = File(filesDir.canonicalPath, "qa-prompt-sandbox").apply { deleteRecursively(); mkdirs() }
        val sandbox = DatasetSandbox(sandboxDir)
        val imported = if (table != null) {
            sandbox.importMixed(source.name, ocr.text, StrictDatasetCsv.encode(table.columns, table.rows), System.currentTimeMillis())
        } else {
            sandbox.importProse(source.name, ocr.text, System.currentTimeMillis())
        }
        val entry = (imported as? ImportResult.Ok)?.entry ?: error("导入失败")
        val input = SandboxDatasetRepository(sandbox).loadAnalysisInput(entry.id) ?: error("分析输入取不回")
        val dataset = com.stragent.core.dataset.Dataset(
            name = input.name,
            importedAt = input.importedAtMs,
            columns = input.columns,
            rows = input.rows,
            columnTypes = input.columnTypes,
            text = input.text,
        )
        val outFile = File(outDir, "$stem.jsonl")
        outFile.writeText("")
        var n = 0
        val lock = Any()
        val fake = object : LlmClient {
            override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult =
                capture(messages, maxTokens).second

            override fun streamChat(
                model: String,
                messages: List<Pair<String, String>>,
                temperature: Double,
                maxTokens: Int,
                onToken: ((String) -> Unit)?,
            ): ChatResult = capture(messages, maxTokens).second

            private fun capture(messages: List<Pair<String, String>>, maxTokens: Int): Pair<Int, ChatResult> {
                val prompt = budgetedLocalPrompt(messages, Int.MAX_VALUE)
                val isMap = prompt.contains("从给定文本块中提取要点")
                val idx = synchronized(lock) {
                    val my = n
                    val rec = JSONObject().put("n", my).put("kind", if (isMap) "map" else "other")
                        .put("len", prompt.length).put("prompt", prompt)
                    outFile.appendText(rec.toString() + "\n")
                    n += 1
                    my
                }
                val reply = if (isMap) {
                    """{"points":[],"keyNumbers":[]}"""
                } else {
                    "## 章\n\n内容。"
                }
                return idx to ChatResult(reply, 1, truncated = false, model = "fake")
            }
        }
        val host = AgentHost(
            File(filesDir.canonicalPath, "qa-prompt-agent").apply { deleteRecursively(); mkdirs() },
            fake,
        )
        try {
            runCatching {
                host.report(
                    dataset,
                    styleOverrides = mapOf(
                        "agent.engine" to "report-deepdive",
                        "analysis.reportType" to "standard",
                        "analysis.industry" to "general",
                        "analysis.style" to "professional",
                        "analysis.depth" to "standard",
                    ),
                    engineId = "report-deepdive",
                )
            }
        } finally {
            runCatching { host.close() }
        }
        Log.i(TAG, "QA_PROMPT_DUMP_DONE|$stem|n=$n")
    }

    private fun runGenerate(outDir: File, stem: String) {
        val promptPath = intent.getStringExtra("promptPath") ?: error("缺少 promptPath")
        val prompt = File(promptPath).readText(Charsets.UTF_8)
        val modelDir = File(intent.getStringExtra("modelDir") ?: File(filesDir, "models/qwen3.5-4b").absolutePath)
        val modelId = intent.getStringExtra("modelId") ?: modelDir.name
        val maxTokens = intent.getStringExtra("maxTokens")?.toIntOrNull() ?: 16384
        val options = intent.getStringExtra("optionsJson") ?: LocalRuntimeOptions.load(filesDir)
        val readings = LongArray(4)
        val started = System.currentTimeMillis()
        val handle = NativeLocalLlm.nativeCreate(modelDir.absolutePath, options)
        check(handle != 0L) { "模型加载失败" }
        val text = try {
            NativeLocalLlm.nativeGenerate(handle, prompt, maxTokens, readings)
        } finally {
            NativeLocalLlm.nativeDestroy(handle)
        }
        val elapsed = System.currentTimeMillis() - started
        val summary = JSONObject()
            .put("modelId", modelId)
            .put("maxTokens", maxTokens)
            .put("options", options)
            .put("promptChars", prompt.length)
            .put("ttftMs", readings[0])
            .put("prefillMs", readings[1])
            .put("decodeMs", readings[2])
            .put("tokens", readings[3])
            .put("hitLimit", readings[3] >= maxTokens)
            .put("chars", text.length)
            .put("elapsedMs", elapsed)
            .put("textHead", text.take(2000))
            .put("textTail", text.takeLast(2000))
        File(outDir, "$stem.json").writeText(summary.toString(2))
        File(outDir, "$stem.txt").writeText(text)
        Log.i(TAG, "QA_PROMPT_RUN_DONE|$stem|" + summary)
    }

    private companion object { const val TAG = "QaPromptProbe" }
}
