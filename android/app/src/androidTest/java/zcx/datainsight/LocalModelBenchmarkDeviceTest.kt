package zcx.datainsight

import android.content.Context
import android.os.Build
import android.os.PowerManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.FileWriter
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import zcx.datainsight.platform.agent.LocalBenchmarkDiscipline
import zcx.datainsight.platform.agent.LocalRuntimeOptions
import zcx.datainsight.platform.agent.LocalTokenSink
import zcx.datainsight.platform.agent.NativeLocalLlm
import zcx.datainsight.platform.agent.ReportWritingPolicy
import zcx.datainsight.platform.agent.budgetedLocalPrompt

@RunWith(AndroidJUnit4::class)
class LocalModelBenchmarkDeviceTest {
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

    @Test
    fun benchmarkAnyModel() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val context = instrumentation.targetContext
        val args = InstrumentationRegistry.getArguments()
        val modelDir = File(args.getString("modelDir") ?: File(context.filesDir, "models/qwen3-1.7b").absolutePath)
        val modelId = args.getString("modelId") ?: modelDir.name
        val runs = (args.getString("runs") ?: "3").toIntOrNull() ?: 3
        val warmup = (args.getString("warmup") ?: "1").toIntOrNull() ?: 1
        val options = args.getString("options") ?: LocalRuntimeOptions.load(context.filesDir)
        val suiteName = args.getString("suite") ?: "local-model-benchmark.json"
        val cases = readCases(instrumentation.context.assets.open(suiteName).bufferedReader(Charsets.UTF_8).use { it.readText() })
        check(modelDir.isDirectory) { "模型目录不存在: ${modelDir.absolutePath}" }
        check(cases.isNotEmpty()) { "测试集为空: $suiteName" }

        val outDir = File(context.filesDir, "benchmarks").apply { mkdirs() }
        val outFile = File(outDir, "$modelId-${System.currentTimeMillis()}.jsonl")
        val writer = FileWriter(outFile)
        val records = mutableListOf<JSONObject>()
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val thermalBefore = thermalStatus(power)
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
                        .put("textSha256", sha256(text))
                        .put("vmHwmKb", vmHwmKb())
                    writer.write(record.toString())
                    writer.write("\n")
                    writer.flush()
                    records += record
                    println("LOCAL_MODEL_BENCH|$record")
                }
            }
        } finally {
            NativeLocalLlm.nativeDestroy(handle)
            writer.close()
        }
        val summary = JSONObject()
            .put("model", modelId)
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
            .put("file", outFile.absolutePath)
        println("LOCAL_MODEL_BENCH_SUMMARY|$summary")
        assertTrue("基准没有产出任何记录", records.isNotEmpty())
    }

    private fun benchmarkPrompt(case: Case): String = budgetedLocalPrompt(
        listOf("system" to (ReportWritingPolicy.REQUIREMENTS + LocalBenchmarkDiscipline.suffixFor(case.prompt)), "user" to case.prompt),
    )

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
}
