package zcx.datainsight.platform.evidence

import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener
import zcx.datainsight.platform.agent.DatasetIdentity

class EvidenceDecodeException : IllegalStateException("证据契约损坏或含未知字段；原始存储未改动")

internal object EvidenceCodec {
    fun write(ref: EvidenceRef): String = JSONObject()
        .put("id", ref.id)
        .put("dataset", JSONObject().put("id", ref.dataset.id).put("digest", ref.dataset.digest))
        .put("locator", writeLocator(ref.locator))
        .toString()

    fun read(text: String): EvidenceRef = decode(text) { obj ->
        assertKeys(obj, setOf("id", "dataset", "locator"))
        val dataset = obj.getJSONObject("dataset")
        assertKeys(dataset, setOf("id", "digest"))
        EvidenceRef(
            string(obj, "id"),
            DatasetIdentity(string(dataset, "id"), string(dataset, "digest")),
            readLocator(obj.getJSONObject("locator")),
        ).also(EvidenceContract::validate)
    }

    private fun writeLocator(locator: EvidenceLocator): JSONObject = when (locator) {
        is EvidenceLocator.Rows -> JSONObject()
            .put("kind", locator.kind)
            .put("first", locator.first)
            .put("last", locator.last)
            .put("filterDigest", locator.filterDigest ?: JSONObject.NULL)
        is EvidenceLocator.Aggregate -> JSONObject()
            .put("kind", locator.kind)
            .put("stepId", locator.stepId)
            .put("operation", locator.operation)
            .put("columns", JSONObject().put("values", locator.columns))
            .put("filterDigest", locator.filterDigest ?: JSONObject.NULL)
        is EvidenceLocator.ToolCall -> JSONObject()
            .put("kind", locator.kind)
            .put("callId", locator.callId)
            .put("tool", locator.tool)
            .put("argsDigest", locator.argsDigest)
            .put("resultDigest", locator.resultDigest)
        is EvidenceLocator.Report -> JSONObject()
            .put("kind", locator.kind)
            .put("reportId", locator.reportId)
            .put("reportDigest", locator.reportDigest)
            .put("section", locator.section ?: JSONObject.NULL)
    }

    private fun readLocator(obj: JSONObject): EvidenceLocator = when (string(obj, "kind")) {
        "ROWS" -> {
            assertKeys(obj, setOf("kind", "first", "last", "filterDigest"))
            EvidenceLocator.Rows(int(obj, "first"), int(obj, "last"), optionalString(obj, "filterDigest"))
        }
        "AGGREGATE" -> {
            assertKeys(obj, setOf("kind", "stepId", "operation", "columns", "filterDigest"))
            EvidenceLocator.Aggregate(
                string(obj, "stepId"),
                string(obj, "operation"),
                strings(obj.getJSONObject("columns"), "values"),
                optionalString(obj, "filterDigest"),
            )
        }
        "TOOL_CALL" -> {
            assertKeys(obj, setOf("kind", "callId", "tool", "argsDigest", "resultDigest"))
            EvidenceLocator.ToolCall(
                string(obj, "callId"),
                string(obj, "tool"),
                string(obj, "argsDigest"),
                string(obj, "resultDigest"),
            )
        }
        "REPORT" -> {
            assertKeys(obj, setOf("kind", "reportId", "reportDigest", "section"))
            EvidenceLocator.Report(string(obj, "reportId"), string(obj, "reportDigest"), optionalString(obj, "section"))
        }
        else -> throw EvidenceDecodeException()
    }

    private fun decode(text: String, read: (JSONObject) -> EvidenceRef): EvidenceRef = try {
        val tokener = JSONTokener(text)
        val obj = tokener.nextValue() as? JSONObject ?: throw EvidenceDecodeException()
        require(tokener.nextClean() == '\u0000')
        read(obj)
    } catch (_: JSONException) {
        throw EvidenceDecodeException()
    } catch (_: IllegalArgumentException) {
        throw EvidenceDecodeException()
    }

    private fun assertKeys(obj: JSONObject, allowed: Set<String>) {
        require(obj.keys().asSequence().all { it in allowed }) { "证据契约含未知字段" }
    }

    private fun string(obj: JSONObject, key: String): String = obj.get(key) as? String ?: throw EvidenceDecodeException()

    private fun optionalString(obj: JSONObject, key: String): String? = when (val value = obj.get(key)) {
        JSONObject.NULL -> null
        is String -> value
        else -> throw EvidenceDecodeException()
    }

    private fun int(obj: JSONObject, key: String): Int = obj.get(key) as? Int ?: throw EvidenceDecodeException()

    private fun strings(obj: JSONObject, key: String): List<String> {
        assertKeys(obj, setOf(key))
        val array = obj.getJSONArray(key)
        return (0 until array.length()).map { index -> array.get(index) as? String ?: throw EvidenceDecodeException() }
    }
}
