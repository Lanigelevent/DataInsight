package zcx.datainsight

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.util.Log
import java.io.File
import java.io.FileWriter
import java.security.MessageDigest
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.agent.LocalRuntimeOptions
import zcx.datainsight.platform.agent.LocalTokenSink
import zcx.datainsight.platform.agent.NativeLocalLlm
import zcx.datainsight.platform.agent.ReportWritingPolicy
import zcx.datainsight.platform.agent.budgetedLocalPrompt

/** QA-only device benchmark entry. Not part of debug/release source sets. */
class LocalModelBenchmarkActivity : Activity() {
    private data class Case(
        val id: String,
        val prompt: String,
        val maxTokens: Int,
        val contains: List<String>,
        val forbids: List<String>,
        val exact: String?,
        val jsonKeys: List<String>,
        val numbers: List<String>,
    )

    private val finished = AtomicBoolean(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val modelDir = File(intent.getStringExtra("modelDir") ?: File(filesDir, "models/qwen3-1.7b").absolutePath)
        val modelId = intent.getStringExtra("modelId") ?: modelDir.name
        val runs = intExtra("runs", 3)
        val warmup = intExtra("warmup", 1)
        val options = intent.getStringExtra("options") ?: LocalRuntimeOptions.load(filesDir)
        val suite = File(intent.getStringExtra("suitePath") ?: File(filesDir, "benchmarks/local-model-benchmark.json").absolutePath)
        val cancelAfterMs = longExtra("cancelAfterMs")
        if (cancelAfterMs != null) {
            Thread({ runCancellationProbe(modelDir, modelId, options, cancelAfterMs) }, "local-model-cancel").start()
        } else {
            Thread({ runBenchmark(modelDir, modelId, runs, warmup, options, suite) }, "local-model-benchmark").start()
        }
    }

    private fun runCancellationProbe(modelDir: File, modelId: String, options: String, cancelAfterMs: Long) {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DataInsight:local-model-cancel").apply { acquire(10 * 60 * 1000L) }
        var outFile: File? = null
        try {
            check(modelDir.isDirectory) { "模型目录不存在: ${modelDir.absolutePath}" }
            check(cancelAfterMs in 0..60_000) { "cancelAfterMs 越界: $cancelAfterMs" }
            val handle = NativeLocalLlm.nativeCreate(modelDir.absolutePath, options)
            check(handle != 0L) { "模型加载失败: $modelDir" }
            try {
                val prompt = budgetedLocalPrompt(listOf(
                    "system" to ReportWritingPolicy.REQUIREMENTS,
                    "user" to "请写一篇不少于 600 字的零售行业周报，包含销售概览、门店表现、异常与下周关注。",
                ))
                val firstChunk = CountDownLatch(1)
                val chunks = mutableListOf<String>()
                val readings = LongArray(4)
                val text = AtomicReference("")
                val error = AtomicReference<Throwable?>()
                val worker = Thread({
                    try {
                        text.set(NativeLocalLlm.nativeGenerateStream(
                            handle, prompt, 768, readings,
                            LocalTokenSink { chunks += it; firstChunk.countDown() },
                        ))
                    } catch (t: Throwable) {
                        error.set(t)
                    }
                }, "native-generate-cancel-probe")
                worker.start()
                check(firstChunk.await(60, TimeUnit.SECONDS)) { "首 token 未在 60 秒内到达" }
                Thread.sleep(cancelAfterMs)
                val cancelStart = System.nanoTime()
                NativeLocalLlm.nativeCancel(handle)
                worker.join(15_000)
                val cancelMs = (System.nanoTime() - cancelStart) / 1_000_000
                check(!worker.isAlive) { "取消后生成线程仍在运行" }
                error.get()?.let { throw it }
                val cancelled = NativeLocalLlm.nativeWasCancelled(handle)
                NativeLocalLlm.nativeResetCancel(handle)
                val followReadings = LongArray(4)
                val followText = NativeLocalLlm.nativeGenerate(handle, "用一句话介绍你自己。", 32, followReadings)
                val record = JSONObject()
                    .put("model", modelId)
                    .put("options", options)
                    .put("cancelAfterMs", cancelAfterMs)
                    .put("cancelMs", cancelMs)
                    .put("cancelled", cancelled)
                    .put("chunks", chunks.size)
                    .put("charsBeforeCancel", text.get().length)
                    .put("tokensBeforeCancel", readings[3])
                    .put("ttftMs", readings[0])
                    .put("followUpChars", followText.length)
                    .put("followUpTokens", followReadings[3])
                    .put("deviceModel", Build.MODEL)
                    .put("deviceSdk", Build.VERSION.SDK_INT)
                val outDir = File(filesDir, "benchmarks").apply { mkdirs() }
                outFile = File(outDir, "cancel-$modelId-${System.currentTimeMillis()}.json")
                outFile.writeText(record.toString(2))
                Log.i(TAG, "LOCAL_MODEL_CANCEL|$record")
                check(cancelled) { "MNN 没有报告 USER_CANCEL" }
                check(followText.isNotBlank()) { "取消后同一句柄无法继续生成" }
            } finally {
                NativeLocalLlm.nativeDestroy(handle)
            }
        } catch (error: Throwable) {
            val failure = JSONObject()
                .put("model", modelId)
                .put("error", error.javaClass.simpleName)
                .put("message", error.message ?: "")
                .put("file", outFile?.absolutePath ?: "")
            Log.e(TAG, "LOCAL_MODEL_CANCEL_FAILED|$failure", error)
            outFile?.parentFile?.let { dir ->
                File(dir, "cancel-$modelId-failed-${System.currentTimeMillis()}.json").writeText(failure.toString(2))
            }
        } finally {
            wakeLock.release()
            finished.set(true)
            runOnUiThread { finish() }
        }
    }

    private fun runBenchmark(modelDir: File, modelId: String, runs: Int, warmup: Int, options: String, suite: File) {
        val power = getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DataInsight:local-model-benchmark").apply { acquire(2 * 60 * 60 * 1000L) }
        var outFile: File? = null
        try {
            check(modelDir.isDirectory) { "模型目录不存在: ${modelDir.absolutePath}" }
            check(suite.isFile) { "测试集不存在: ${suite.absolutePath}" }
            check(runs in 1..20 && warmup in 0..10) { "runs/warmup 越界: $runs/$warmup" }
            val cases = readCases(suite.readText(Charsets.UTF_8))
            check(cases.isNotEmpty()) { "测试集为空: ${suite.absolutePath}" }
            val outDir = File(filesDir, "benchmarks").apply { mkdirs() }
            outFile = File(outDir, "$modelId-${System.currentTimeMillis()}.jsonl")
            val writer = FileWriter(outFile)
            val records = mutableListOf<JSONObject>()
            val thermalBefore = thermalStatus(power)
            Log.i(TAG, "LOCAL_MODEL_BENCH_STATUS|start model=$modelId dir=${modelDir.absolutePath} cases=${cases.size} runs=$runs warmup=$warmup options=$options")
            val loadStart = System.nanoTime()
            val handle = NativeLocalLlm.nativeCreate(modelDir.absolutePath, options)
            val loadMs = (System.nanoTime() - loadStart) / 1_000_000
            check(handle != 0L) { "模型加载失败: $modelDir" }
            try {
                repeat(warmup) {
                    val prompt = benchmarkPrompt(cases.first())
                    NativeLocalLlm.nativeGenerate(handle, prompt, minOf(32, cases.first().maxTokens), LongArray(4))
                }
                for (case in cases) {
                    repeat(runs) { run ->
                        val readings = LongArray(4)
                        val chunks = mutableListOf<String>()
                        val prompt = benchmarkPrompt(case)
                        val text = NativeLocalLlm.nativeGenerateStream(
                            handle,
                            prompt,
                            case.maxTokens,
                            readings,
                            LocalTokenSink { chunks += it },
                        )
                        val problems = evaluate(case, text)
                        val record = JSONObject()
                            .put("model", modelId)
                            .put("case", case.id)
                            .put("run", run + 1)
                            .put("loadMs", loadMs)
                            .put("ttftMs", readings[0])
                            .put("prefillMs", readings[1])
                            .put("decodeMs", readings[2])
                            .put("tokens", readings[3])
                            .put("chars", text.length)
                            .put("promptChars", prompt.length)
                            .put("chunks", chunks.size)
                            .put("qualityOk", problems.isEmpty())
                            .put("problems", JSONArray(problems))
                            .put("text", text)
                            .put("textSha256", sha256(text))
                            .put("vmHwmKb", vmHwmKb())
                        writer.write(record.toString())
                        writer.write("\n")
                        writer.flush()
                        records += record
                        Log.i(TAG, "LOCAL_MODEL_BENCH|$record")
                    }
                }
            } finally {
                NativeLocalLlm.nativeDestroy(handle)
                writer.close()
            }
            val summary = JSONObject()
                .put("model", modelId)
                .put("modelDir", modelDir.absolutePath)
                .put("options", options)
                .put("cases", cases.size)
                .put("runs", runs)
                .put("qualityPassed", records.count { it.optBoolean("qualityOk") })
                .put("qualityTotal", records.size)
                .put("ttftP50", median(records.map { it.optLong("ttftMs") }))
                .put("prefillP50", median(records.map { it.optLong("prefillMs") }))
                .put("decodeP50", median(records.map { it.optLong("decodeMs") }))
                .put("tokensP50", median(records.map { it.optLong("tokens") }))
                .put("vmHwmPeakKb", records.maxOfOrNull { it.optInt("vmHwmKb") } ?: 0)
                .put("thermalBefore", thermalBefore)
                .put("thermalAfter", thermalStatus(power))
                .put("deviceModel", Build.MODEL)
                .put("deviceSdk", Build.VERSION.SDK_INT)
                .put("file", outFile.absolutePath)
                .put("caseSummaries", caseSummaries(records))
            File(outFile.parentFile, "${outFile.nameWithoutExtension}.summary.json").writeText(summary.toString(2))
            Log.i(TAG, "LOCAL_MODEL_BENCH_SUMMARY|$summary")
        } catch (error: Throwable) {
            val failure = JSONObject()
                .put("model", modelId)
                .put("modelDir", modelDir.absolutePath)
                .put("error", error.javaClass.simpleName)
                .put("message", error.message ?: "")
                .put("file", outFile?.absolutePath ?: "")
            Log.e(TAG, "LOCAL_MODEL_BENCH_FAILED|$failure", error)
            outFile?.parentFile?.let { dir ->
                File(dir, "$modelId-failed-${System.currentTimeMillis()}.json").writeText(failure.toString(2))
            }
        } finally {
            wakeLock.release()
            finished.set(true)
            runOnUiThread { finish() }
        }
    }

    private fun benchmarkPrompt(case: Case): String {
        /* 2026-12-25：缺数字格式纪律时，repetition_penalty 1.2 下 `2,000` 千分位 / 中文数字两例会失分；
         * 在含数字的题面给系统提示补一条格式纪律（与 LocalPromptBudget 旧门控版同文同构，题面无数字的不加）。 */
        val rule = if (case.prompt.any { it.isDigit() }) "\n" + NUMBER_FORMAT_RULE else ""
        return budgetedLocalPrompt(
            listOf("system" to (ReportWritingPolicy.REQUIREMENTS + rule), "user" to case.prompt),
        )
    }

    private fun readCases(text: String): List<Case> {
        val array = JSONArray(text)
        return (0 until array.length()).map { i ->
            val o = array.getJSONObject(i)
            Case(
                id = o.getString("id"),
                prompt = expandPrompt(o.getString("prompt")),
                maxTokens = o.optInt("maxTokens", 128),
                contains = o.optJSONArray("contains").strings(),
                forbids = o.optJSONArray("forbids").strings(),
                exact = if (o.has("exact")) o.getString("exact") else null,
                jsonKeys = o.optJSONArray("jsonKeys").strings(),
                numbers = o.optJSONArray("numbers").strings(),
            )
        }
    }

    private fun JSONArray?.strings(): List<String> = this?.let { a -> (0 until a.length()).map { a.getString(it) } }.orEmpty()

    private fun evaluate(case: Case, text: String): List<String> {
        val problems = mutableListOf<String>()
        case.contains.forEach { if (!text.contains(it)) problems += "missing:$it" }
        case.forbids.forEach { if (text.contains(it)) problems += "forbidden:$it" }
        case.exact?.let { if (text.trim() != it) problems += "exact-mismatch" }
        case.numbers.forEach { if (!text.contains(it)) problems += "number-missing:$it" }
        if (case.jsonKeys.isNotEmpty()) {
            val start = text.indexOf('{')
            val end = text.lastIndexOf('}')
            val obj = if (start >= 0 && end > start) runCatching { JSONObject(text.substring(start, end + 1)) }.getOrNull() else null
            if (obj == null) problems += "invalid-json" else case.jsonKeys.forEach { if (!obj.has(it)) problems += "json-key-missing:$it" }
        }
        return problems
    }

    private fun expandPrompt(prompt: String): String {
        if (!prompt.contains("{{LONG_CONTEXT}}")) return prompt
        val filler = "本月各门店销售记录已核对，数据来源为收银系统导出；金额单位为元，未含税，退货已冲减。".repeat(90)
        return prompt.replace("{{LONG_CONTEXT}}", "$filler\n最终结论：本月销售额合计 2700 元。")
    }

    private fun caseSummaries(records: List<JSONObject>): JSONArray {
        val result = JSONArray()
        records.map { it.getString("case") }.distinct().forEach { id ->
            val rows = records.filter { it.getString("case") == id }
            result.put(JSONObject()
                .put("case", id)
                .put("qualityPassed", rows.count { it.optBoolean("qualityOk") })
                .put("qualityTotal", rows.size)
                .put("ttftP50", median(rows.map { it.optLong("ttftMs") }))
                .put("prefillP50", median(rows.map { it.optLong("prefillMs") }))
                .put("decodeP50", median(rows.map { it.optLong("decodeMs") }))
                .put("tokensP50", median(rows.map { it.optLong("tokens") }))
                .put("vmHwmPeakKb", rows.maxOfOrNull { it.optInt("vmHwmKb") } ?: 0))
        }
        return result
    }

    private fun median(values: List<Long>): Long {
        if (values.isEmpty()) return -1
        val sorted = values.sorted()
        return sorted[sorted.size / 2]
    }

    private fun vmHwmKb(): Int = File("/proc/self/status").readLines()
        .firstOrNull { it.startsWith("VmHWM:") }
        ?.substringAfter(':')?.trim()?.substringBefore(' ')?.toIntOrNull() ?: 0

    private fun thermalStatus(power: PowerManager): Int =
        if (Build.VERSION.SDK_INT >= 29) power.currentThermalStatus else -1

    private fun sha256(text: String): String = MessageDigest.getInstance("SHA-256")
        .digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }

    private fun intExtra(name: String, default: Int): Int =
        intent.getStringExtra(name)?.toIntOrNull() ?: intent.getIntExtra(name, default)

    private fun longExtra(name: String): Long? =
        intent.getStringExtra(name)?.toLongOrNull() ?: intent.getLongExtra(name, -1L).takeIf { it >= 0 }

    override fun onDestroy() {
        if (!finished.get()) Log.w(TAG, "LOCAL_MODEL_BENCH_STATUS|activity-destroyed-before-finish")
        super.onDestroy()
    }

    private companion object {
        const val TAG = "LocalModelBenchmark"
        const val NUMBER_FORMAT_RULE = "本地数字格式纪律：数字一律用阿拉伯数字原样书写（如 2000、700），不要写成中文数字（如两千、七百），不要加千分位逗号（如 2,000）。"
    }
}
