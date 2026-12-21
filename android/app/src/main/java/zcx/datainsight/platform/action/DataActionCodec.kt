package zcx.datainsight.platform.action

import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

class DataActionDecodeException : IllegalStateException("数据动作契约损坏或含未知字段；原始存储未改动")

internal object DataActionCodec {
    fun writeCommand(command: DataActionCommand): String = JSONObject()
        .put("invocationId", command.invocationId)
        .put("verb", command.verb.name)
        .put("target", writeTarget(command.target))
        .put("contentDigest", command.contentDigest)
        .put("requestedAt", command.requestedAt)
        .toString()

    fun readCommand(text: String): DataActionCommand = decode(text) { obj ->
        assertKeys(obj, setOf("invocationId", "verb", "target", "contentDigest", "requestedAt"))
        DataActionCommand(
            string(obj, "invocationId"),
            DataActionVerb.valueOf(string(obj, "verb")),
            readTarget(obj.getJSONObject("target")),
            string(obj, "contentDigest"),
            long(obj, "requestedAt"),
        ).also(DataActionContract::validate)
    }

    fun writeReceipt(receipt: ActionEffectReceipt): String = JSONObject()
        .put("schemaVersion", receipt.schemaVersion)
        .put("invocationId", receipt.invocationId)
        .put("verb", receipt.verb.name)
        .put("target", writeTarget(receipt.target))
        .put("contentDigest", receipt.contentDigest)
        .put("state", receipt.state.name)
        .put("requestedAt", receipt.requestedAt)
        .put("startedAt", receipt.startedAt)
        .put("finishedAt", receipt.finishedAt ?: JSONObject.NULL)
        .put("reasonCode", receipt.reasonCode ?: JSONObject.NULL)
        .put("evidence", receipt.evidence?.let(::writeEvidence) ?: JSONObject.NULL)
        .put("reconciliation", receipt.reconciliation?.let(::writeReconciliation) ?: JSONObject.NULL)
        .toString()

    fun readReceipt(text: String): ActionEffectReceipt = decode(text) { obj ->
        assertKeys(obj, setOf("schemaVersion", "invocationId", "verb", "target", "contentDigest", "state",
            "requestedAt", "startedAt", "finishedAt", "reasonCode", "evidence", "reconciliation"))
        ActionEffectReceipt(
            int(obj, "schemaVersion"),
            string(obj, "invocationId"),
            DataActionVerb.valueOf(string(obj, "verb")),
            readTarget(obj.getJSONObject("target")),
            string(obj, "contentDigest"),
            ActionEffectState.valueOf(string(obj, "state")),
            long(obj, "requestedAt"),
            long(obj, "startedAt"),
            optionalLong(obj, "finishedAt"),
            optionalString(obj, "reasonCode"),
            optionalObject(obj, "evidence", ::readEvidence),
            optionalObject(obj, "reconciliation", ::readReconciliation),
        ).also(DataActionContract::validate)
    }

    private fun writeTarget(target: DataActionTarget): JSONObject = JSONObject()
        .put("type", target.type.name)
        .put("id", target.id)

    private fun readTarget(obj: JSONObject): DataActionTarget {
        assertKeys(obj, setOf("type", "id"))
        return DataActionTarget(DataActionTargetType.valueOf(string(obj, "type")), string(obj, "id"))
    }

    private fun writeEvidence(evidence: ActionEffectEvidence): JSONObject = JSONObject()
        .put("type", evidence.type.name)
        .put("digest", evidence.digest)

    private fun readEvidence(obj: JSONObject): ActionEffectEvidence {
        assertKeys(obj, setOf("type", "digest"))
        return ActionEffectEvidence(ActionEffectEvidenceType.valueOf(string(obj, "type")), string(obj, "digest"))
    }

    private fun writeReconciliation(value: ActionReconciliation): JSONObject = JSONObject()
        .put("resolution", value.resolution.name)
        .put("evidence", writeEvidence(value.evidence))
        .put("at", value.at)
        .put("reasonCode", value.reasonCode ?: JSONObject.NULL)

    private fun readReconciliation(obj: JSONObject): ActionReconciliation {
        assertKeys(obj, setOf("resolution", "evidence", "at", "reasonCode"))
        return ActionReconciliation(
            ActionEffectState.valueOf(string(obj, "resolution")),
            readEvidence(obj.getJSONObject("evidence")),
            long(obj, "at"),
            optionalString(obj, "reasonCode"),
        )
    }
}

private fun <T> decode(text: String, read: (JSONObject) -> T): T = try {
    val tokener = JSONTokener(text)
    val obj = tokener.nextValue() as? JSONObject ?: throw DataActionDecodeException()
    require(tokener.nextClean() == '\u0000')
    read(obj)
} catch (_: JSONException) {
    throw DataActionDecodeException()
} catch (_: IllegalArgumentException) {
    throw DataActionDecodeException()
}

private fun assertKeys(obj: JSONObject, allowed: Set<String>) {
    require(obj.keys().asSequence().all { it in allowed }) { "契约含未知字段" }
}

private fun string(obj: JSONObject, key: String): String = obj.get(key) as? String ?: throw DataActionDecodeException()

private fun optionalString(obj: JSONObject, key: String): String? = when (val value = obj.get(key)) {
    JSONObject.NULL -> null
    is String -> value
    else -> throw DataActionDecodeException()
}

private fun long(obj: JSONObject, key: String): Long = when (val value = obj.get(key)) {
    is Long -> value
    is Int -> value.toLong()
    else -> throw DataActionDecodeException()
}

private fun optionalLong(obj: JSONObject, key: String): Long? = if (obj.isNull(key)) null else long(obj, key)

private fun int(obj: JSONObject, key: String): Int = when (val value = obj.get(key)) {
    is Int -> value
    else -> throw DataActionDecodeException()
}

private fun <T> optionalObject(obj: JSONObject, key: String, read: (JSONObject) -> T): T? =
    if (obj.isNull(key)) null else read(obj.getJSONObject(key))
