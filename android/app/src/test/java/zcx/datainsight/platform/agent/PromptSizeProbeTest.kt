package zcx.datainsight.platform.agent

import com.stragent.core.ports.ChatResult
import com.stragent.core.ports.LlmClient
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * 计划阶段 B · 提示词尺寸读数：classic 流水线每次调模型发出去多少字。
 *
 * 这是 AMOO 通道（`Inference.TOTAL_CHARS = 7600` / `MESSAGE_CHARS = 2600`，Plutrol 现取）能否承接 classic 的决定性读数，
 * 所以只**记录**、不对上限下断言——超了是事实，要由读数说出来，不是被测试挡住。断言只保证"真的量到了"。
 * 读数落 `build/reports/prompt-size/readings.tsv`（每次覆盖；引用时连 mtime 一起报）。
 */
class PromptSizeProbeTest {

    private class RecordingLlm : LlmClient {
        val calls = mutableListOf<Pair<Int, Int>>() // (总字数, 最长单条)
        override fun chat(model: String, messages: List<Pair<String, String>>, temperature: Double, maxTokens: Int): ChatResult {
            calls.add(messages.sumOf { it.second.length } to (messages.maxOfOrNull { it.second.length } ?: 0))
            val prompt = messages.joinToString("\n") { it.second }
            val text = if (prompt.contains("\"issues\"")) "{\"issues\":[]}" else "## 总体概览\n\n数据整体平稳。\n"
            return ChatResult(text, (text.length / 4).coerceAtLeast(1))
        }
    }

    private val golden = File("src/test/resources/golden")

    @Test
    fun `classic 每次调用的提示词尺寸（金标 × 三档详尽度）`() {
        val files = golden.listFiles { f -> f.name.endsWith(".csv") }.orEmpty().sortedBy { it.name }
        assertTrue("金标数据集应在 ${golden.absolutePath}", files.size >= 7)
        val out = StringBuilder("dataset\tdepth\tcalls\tmax_total_chars\tmax_single_chars\tover_7600\tover_2600\n")
        var measured = 0
        for (f in files) {
            for (depth in listOf("brief", "standard", "deep")) {
                val llm = RecordingLlm()
                val host = AgentHost(Files.createTempDirectory("prompt-size").toFile(), llm)
                val ds = host.datasetOf(f.name, f.readText(), importedAt = 1)
                host.report(ds, styleOverrides = mapOf("analysis.depth" to depth))
                host.close()
                val maxTotal = llm.calls.maxOfOrNull { it.first } ?: 0
                val maxSingle = llm.calls.maxOfOrNull { it.second } ?: 0
                out.append("${f.name}\t$depth\t${llm.calls.size}\t$maxTotal\t$maxSingle\t")
                    .append("${llm.calls.count { it.first > 7600 }}\t${llm.calls.count { it.second > 2600 }}\n")
                if (llm.calls.isNotEmpty()) measured++
            }
        }
        val dest = File("build/reports/prompt-size").apply { mkdirs() }.resolve("readings.tsv")
        dest.writeText(out.toString())
        println(out)
        assertTrue("每一格都应真的调到模型（量不到就不是读数）", measured == files.size * 3)
    }
}
