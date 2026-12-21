package zcx.datainsight.platform.evidence

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

class EvalSummaryDecodeException : IllegalStateException("评测基线摘要损坏或含未知字段；原文件未改动")

/** 冻结基线的严格 JSON codec：只存脱敏摘要，不接受尾随垃圾/未知字段/计数或 digest 漂移。 */
internal object EvalSummaryCodec {
    private const val SCHEMA_VERSION = 1

    fun write(summary: EvalSummary): String = JSONObject()
        .put("schemaVersion", SCHEMA_VERSION)
        .put("results", JSONArray().also { array ->
            summary.results.forEach { item ->
                array.put(JSONObject()
                    .put("taskId", item.taskId)
                    .put("split", item.split.name)
                    .put("status", item.status.name)
                    .put("detail", item.detail))
            }
        })
        .put("tunePassed", summary.tunePassed)
        .put("tuneFailed", summary.tuneFailed)
        .put("holdoutPassed", summary.holdoutPassed)
        .put("holdoutFailed", summary.holdoutFailed)
        .put("skipped", summary.skipped)
        .put("digest", summary.digest)
        .toString(2)

    fun read(text: String): EvalSummary = decode(text) { tokener ->
        val root = tokener.nextValue() as? JSONObject ?: throw EvalSummaryDecodeException()
        require(tokener.nextClean() == '\u0000')
        assertKeys(root, setOf(
            "schemaVersion", "results", "tunePassed", "tuneFailed", "holdoutPassed", "holdoutFailed", "skipped", "digest",
        ))
        val schema = root.get("schemaVersion") as? Int ?: throw EvalSummaryDecodeException()
        require(schema == SCHEMA_VERSION)
        val results = readResults(root.getJSONArray("results"))
        val actual = EvalRunner.summarize(results)
        val counts = listOf(
            "tunePassed", "tuneFailed", "holdoutPassed", "holdoutFailed", "skipped",
        ).associateWith { root.get(it) as? Int ?: throw EvalSummaryDecodeException() }
        require(counts["tunePassed"] == actual.tunePassed)
        require(counts["tuneFailed"] == actual.tuneFailed)
        require(counts["holdoutPassed"] == actual.holdoutPassed)
        require(counts["holdoutFailed"] == actual.holdoutFailed)
        require(counts["skipped"] == actual.skipped)
        val digest = root.get("digest") as? String ?: throw EvalSummaryDecodeException()
        require(digest == actual.digest) { "基线 digest 与结果明细不一致" }
        actual
    }

    private fun readResults(array: JSONArray): List<EvalTaskResult> = (0 until array.length()).map { index ->
        val obj = array.getJSONObject(index)
        assertKeys(obj, setOf("taskId", "split", "status", "detail"))
        val taskId = obj.get("taskId") as? String ?: throw EvalSummaryDecodeException()
        require(taskId.isNotBlank())
        val split = enumValue<EvalSplit>(obj.get("split"))
        val status = enumValue<EvalStatus>(obj.get("status"))
        val detail = obj.get("detail") as? String ?: throw EvalSummaryDecodeException()
        EvalTaskResult(taskId, split, status, detail)
    }

    private inline fun <reified T : Enum<T>> enumValue(value: Any?): T {
        val name = value as? String ?: throw EvalSummaryDecodeException()
        return runCatching { enumValueOf<T>(name) }.getOrElse { throw EvalSummaryDecodeException() }
    }

    private fun decode(text: String, read: (JSONTokener) -> EvalSummary): EvalSummary = try {
        read(JSONTokener(text))
    } catch (_: JSONException) {
        throw EvalSummaryDecodeException()
    } catch (_: IllegalArgumentException) {
        throw EvalSummaryDecodeException()
    }

    private fun assertKeys(obj: JSONObject, allowed: Set<String>) {
        require(obj.keys().asSequence().all { it in allowed }) { "评测基线含未知字段" }
    }
}
