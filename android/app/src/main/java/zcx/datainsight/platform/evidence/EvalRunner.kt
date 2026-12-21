package zcx.datainsight.platform.evidence

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import zcx.datainsight.platform.ExportFormat
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.LocalTableImport
import zcx.datainsight.vendor.stragent.parseXlsxBook
import zcx.datainsight.vendor.stragent.pickedOrThrow
import java.io.ByteArrayInputStream
import java.security.MessageDigest

/**
 * 离线评测器（MA-2.4 纯层）：消费 MA-2.2 的任务集，按输入现算指标并与期望比对。
 *
 * 三条纪律：
 *  1. **不回读正文**：结果只含 taskId / 分档 / 状态 / 指标名与差值；摘要摘要（digest）也不含原文。
 *  2. **三态不折**：跳过就是 SKIP（带原因），缺输入/摘要不符/未知指标是 FAIL，绝不把"没算"写成通过。
 *  3. **输入先验身份**：每份输入按任务声明的 SHA-256 先核对；摘要不符当场 FAIL，不拿另一份文件算。
 *
 * 这一层不联网、不调模型、不读设备；CI 接线与基线门禁不在本批。
 */
enum class EvalStatus { PASS, FAIL, SKIP }

data class EvalTaskResult(
    val taskId: String,
    val split: EvalSplit,
    val status: EvalStatus,
    /** 只给指标名与差值/原因，不含正文。 */
    val detail: String,
)

data class EvalSummary(
    val results: List<EvalTaskResult>,
    val tunePassed: Int,
    val tuneFailed: Int,
    val holdoutPassed: Int,
    val holdoutFailed: Int,
    val skipped: Int,
    /** 台账摘要：只由 taskId/状态/指标差值拼成，不含输入正文。 */
    val digest: String,
) {
    val ok: Boolean get() = tuneFailed == 0 && holdoutFailed == 0

    val line: String
        get() = "tune ${tunePassed} pass / ${tuneFailed} fail · holdout ${holdoutPassed} pass / ${holdoutFailed} fail · " +
            "skip $skipped · digest ${digest.take(12)}…"
}

object EvalRunner {

    /**
     * @param readInput 仓内相对路径 → 字节；null = 文件不在场（交回 FAIL，不静默跳过）。
     */
    fun run(set: EvalTaskSet, readInput: (String) -> ByteArray?): EvalSummary {
        EvalTaskContract.validate(set)
        return summarize(set.tasks.map { task -> runTask(task, readInput) })
    }

    /** 从任务结果现算计数与摘要；基线 codec 也走这一处，避免两套口径。 */
    internal fun summarize(results: List<EvalTaskResult>): EvalSummary {
        val tune = results.filter { it.split == EvalSplit.TUNE }
        val holdout = results.filter { it.split == EvalSplit.HOLDOUT }
        return EvalSummary(
            results = results,
            tunePassed = tune.count { it.status == EvalStatus.PASS },
            tuneFailed = tune.count { it.status == EvalStatus.FAIL },
            holdoutPassed = holdout.count { it.status == EvalStatus.PASS },
            holdoutFailed = holdout.count { it.status == EvalStatus.FAIL },
            skipped = results.count { it.status == EvalStatus.SKIP },
            digest = digestOf(results),
        )
    }

    private fun runTask(task: EvalTask, readInput: (String) -> ByteArray?): EvalTaskResult {
        task.skipReason?.let { return result(task, EvalStatus.SKIP, it) }
        val inputs = ArrayList<Pair<String, ByteArray>>()
        for (ref in task.inputRefs) {
            val bytes = readInput(ref.path)
                ?: return result(task, EvalStatus.FAIL, "输入不在场：${ref.path}")
            val digestActual = sha256(bytes)
            if (digestActual != ref.digest) return result(task, EvalStatus.FAIL, "输入摘要漂了：${ref.path}")
            inputs += ref.path to bytes
        }
        val context = Context(task.taskId, inputs)
        val details = ArrayList<String>()
        for (expected in task.expected) {
            val got = context.metric(expected.name)
                ?: return result(task, EvalStatus.FAIL, "指标不支持：${expected.name}")
            expected.value?.let { want ->
                if (kotlin.math.abs(got - want) > 1e-9) {
                    return result(task, EvalStatus.FAIL, "${expected.name} 期望 $want 实得 $got")
                }
                details += "${expected.name}=$got"
            }
            expected.textDigest?.let { return result(task, EvalStatus.FAIL, "文本摘要指标尚未实现：${expected.name}") }
        }
        return result(task, EvalStatus.PASS, details.joinToString("｜"))
    }

    private fun result(task: EvalTask, status: EvalStatus, detail: String) =
        EvalTaskResult(task.taskId, task.split, status, detail)

    /** 只看 taskId/状态/读数；不拼任何输入文本。 */
    private fun digestOf(results: List<EvalTaskResult>): String {
        val text = results.joinToString("\n") { "${it.taskId}|${it.status}|${it.detail}" }
        return sha256(text.toByteArray(Charsets.UTF_8))
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    /** 一份任务预解析出来的形状；指标解析只在需要时落地。 */
    private class Context(private val taskId: String, private val inputs: List<Pair<String, ByteArray>>) {
        private val fileName: String = inputs.firstOrNull()?.first.orEmpty().substringAfterLast('/')
        private val bytes: ByteArray = inputs.firstOrNull()?.second ?: ByteArray(0)
        private val decision by lazy { ImportDecision.decide(fileName, bytes) }
        private val table by lazy { (decision.getOrNull() as? ImportDecision.Table)?.table }
        private val book by lazy {
            if (!fileName.endsWith(".xlsx", ignoreCase = true)) null
            else runCatching { parseXlsxBook(ByteArrayInputStream(bytes)) }.getOrNull()
        }

        fun metric(name: String): Double? = when (name) {
            "rows" -> rows()
            "exportFormats" -> ExportFormat.report.size.toDouble()
            "importedRows" -> jsonSplit()?.first?.toDouble()
            "truncated" -> jsonSplit()?.second?.toDouble()
            "selectedRows" -> runCatching { book?.pickedOrThrow()?.table?.rows?.size?.toDouble() }.getOrNull()
            "emptySheetsSkipped" -> book?.selected?.toDouble()
            "sheets" -> book?.sheets?.size?.toDouble()
            /* 表格路是否接受：正文路兜底不算"这份表格被接收"（PDF 改名成 csv 的那一形）。 */
            "accepted" -> if (decision.getOrNull() is ImportDecision.Table) 1.0 else 0.0
            else -> null
        }

        private fun rows(): Double? = table?.rows?.size?.toDouble()
            ?: runCatching { book?.pickedOrThrow()?.table?.rows?.size?.toDouble() }.getOrNull()

        /** JSON 顶层简单值数组：标量算 importedRows，嵌套值算 truncated（与任务集的八类口径一致）。 */
        private fun jsonSplit(): Pair<Int, Int>? {
            if (taskId.substringAfter('-') != "json") return null
            return runCatching {
                val root = JSONTokener(String(bytes, Charsets.UTF_8)).nextValue()
                val array = when (root) {
                    is JSONArray -> root
                    is JSONObject -> root.keys().asSequence()
                        .mapNotNull { key -> root.opt(key) as? JSONArray }.firstOrNull()
                    else -> null
                } ?: return@runCatching null
                var scalar = 0
                var nested = 0
                for (i in 0 until array.length()) {
                    val item = array.opt(i)
                    if (item is JSONArray || item is JSONObject) nested += 1 else scalar += 1
                }
                scalar to nested
            }.getOrNull()
        }
    }
}
