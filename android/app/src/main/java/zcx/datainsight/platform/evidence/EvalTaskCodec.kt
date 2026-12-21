package zcx.datainsight.platform.evidence

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

class EvalTaskDecodeException : IllegalStateException("评测任务契约损坏或含未知字段；原始存储未改动")

internal object EvalTaskCodec {
    fun writeTask(task: EvalTask): String = writeObject(task).toString()

    fun readTask(text: String): EvalTask = decodeObject(text, ::readObject)

    fun writeSet(set: EvalTaskSet): String = JSONArray().also { array -> set.tasks.forEach { array.put(writeObject(it)) } }.toString()

    fun readSet(text: String): EvalTaskSet = decode(text) { tokener ->
        val array = tokener.nextValue() as? JSONArray ?: throw EvalTaskDecodeException()
        require(tokener.nextClean() == '\u0000')
        EvalTaskSet((0 until array.length()).map { readObject(array.getJSONObject(it)) }).also(EvalTaskContract::validate)
    }

    private fun writeObject(task: EvalTask): JSONObject = JSONObject()
        .put("schemaVersion", task.schemaVersion)
        .put("taskId", task.taskId)
        .put("split", task.split.name)
        .put("inputRefs", JSONArray().also { array -> task.inputRefs.forEach { array.put(writeInput(it)) } })
        .put("expected", JSONArray().also { array -> task.expected.forEach { array.put(writeExpectation(it)) } })
        .put("skipReason", task.skipReason ?: JSONObject.NULL)

    private fun readObject(obj: JSONObject): EvalTask {
        assertKeys(obj, setOf("schemaVersion", "taskId", "split", "inputRefs", "expected", "skipReason"))
        return EvalTask(
            int(obj, "schemaVersion"),
            string(obj, "taskId"),
            EvalSplit.valueOf(string(obj, "split")),
            readInputs(obj.getJSONArray("inputRefs")),
            readExpectations(obj.getJSONArray("expected")),
            optionalString(obj, "skipReason"),
        ).also(EvalTaskContract::validate)
    }

    private fun writeInput(input: EvalInputRef): JSONObject = JSONObject()
        .put("path", input.path)
        .put("digest", input.digest)

    private fun readInputs(array: JSONArray): List<EvalInputRef> = (0 until array.length()).map { index ->
        val obj = array.getJSONObject(index)
        assertKeys(obj, setOf("path", "digest"))
        EvalInputRef(string(obj, "path"), string(obj, "digest"))
    }

    private fun writeExpectation(expectation: EvalExpectation): JSONObject = JSONObject()
        .put("name", expectation.name)
        .put("value", expectation.value ?: JSONObject.NULL)
        .put("textDigest", expectation.textDigest ?: JSONObject.NULL)

    private fun readExpectations(array: JSONArray): List<EvalExpectation> = (0 until array.length()).map { index ->
        val obj = array.getJSONObject(index)
        assertKeys(obj, setOf("name", "value", "textDigest"))
        EvalExpectation(string(obj, "name"), optionalDouble(obj, "value"), optionalString(obj, "textDigest"))
    }

}

private fun decodeObject(text: String, read: (JSONObject) -> EvalTask): EvalTask = decode(text) { tokener ->
    val obj = tokener.nextValue() as? JSONObject ?: throw EvalTaskDecodeException()
    require(tokener.nextClean() == '\u0000')
    read(obj)
}

private fun <T> decode(text: String, read: (JSONTokener) -> T): T = try {
    read(JSONTokener(text))
} catch (_: JSONException) {
    throw EvalTaskDecodeException()
} catch (_: IllegalArgumentException) {
    throw EvalTaskDecodeException()
}

private fun assertKeys(obj: JSONObject, allowed: Set<String>) {
    require(obj.keys().asSequence().all { it in allowed }) { "评测契约含未知字段" }
}

private fun string(obj: JSONObject, key: String): String = obj.get(key) as? String ?: throw EvalTaskDecodeException()

private fun optionalString(obj: JSONObject, key: String): String? {
    if (!obj.has(key) || obj.isNull(key)) return null
    return obj.get(key) as? String ?: throw EvalTaskDecodeException()
}

private fun optionalDouble(obj: JSONObject, key: String): Double? = when (val value = obj.get(key)) {
    JSONObject.NULL -> null
    is Double -> value
    is Long -> value.toDouble()
    is Int -> value.toDouble()
    else -> throw EvalTaskDecodeException()
}

private fun int(obj: JSONObject, key: String): Int = obj.get(key) as? Int ?: throw EvalTaskDecodeException()
