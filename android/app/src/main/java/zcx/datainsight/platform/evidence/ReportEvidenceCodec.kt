package zcx.datainsight.platform.evidence

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

class ReportEvidenceDecodeException : IllegalStateException("报告证据摘要损坏或含未知字段；原始存储未改动")

/**
 * 会话消息里那份证据摘要的严格 JSON codec。
 *
 * 只认当前 schema：未知字段、未知状态、非数 expected、坏引用一律拒；引用逐条交给
 * [EvidenceCodec] 校验（编号/摘要/定位范围），所以"落盘的证据"和当场的证据是同一套边界。
 */
internal object ReportEvidenceCodec {
    private const val SCHEMA_VERSION = 1

    fun write(summary: ReportEvidenceSummary): JSONObject = JSONObject()
        .put("schemaVersion", SCHEMA_VERSION)
        .put("state", summary.state.name)
        .put("reasonCode", summary.reasonCode ?: JSONObject.NULL)
        .put("claims", JSONArray().also { array ->
            summary.claims.forEach { claim ->
                array.put(JSONObject()
                    .put("claimId", claim.claimId)
                    .put("verified", claim.verified)
                    .put("expected", claim.expected ?: JSONObject.NULL)
                    .put("reasonCode", claim.reasonCode))
            }
        })
        .put("references", JSONArray().also { array ->
            summary.references.forEach { ref -> array.put(JSONObject(EvidenceCodec.write(ref))) }
        })

    fun read(obj: JSONObject): ReportEvidenceSummary = try {
        assertKeys(obj, setOf("schemaVersion", "state", "reasonCode", "claims", "references"))
        val schema = obj.get("schemaVersion") as? Int ?: throw ReportEvidenceDecodeException()
        require(schema == SCHEMA_VERSION)
        ReportEvidenceSummary(
            state = enumValue<ReportEvidenceState>(obj.get("state")),
            claims = readClaims(obj.getJSONArray("claims")),
            reasonCode = optionalString(obj, "reasonCode"),
            references = readReferences(obj.getJSONArray("references")),
        )
    } catch (_: JSONException) {
        throw ReportEvidenceDecodeException()
    } catch (_: IllegalArgumentException) {
        throw ReportEvidenceDecodeException()
    } catch (_: EvidenceDecodeException) {
        throw ReportEvidenceDecodeException()
    }

    private fun readClaims(array: JSONArray): List<ClaimVerification> = (0 until array.length()).map { index ->
        val obj = array.getJSONObject(index)
        assertKeys(obj, setOf("claimId", "verified", "expected", "reasonCode"))
        ClaimVerification(
            claimId = string(obj, "claimId"),
            verified = obj.get("verified") as? Boolean ?: throw ReportEvidenceDecodeException(),
            expected = expected(obj.get("expected")),
            reasonCode = string(obj, "reasonCode"),
        )
    }

    private fun readReferences(array: JSONArray): List<EvidenceRef> = (0 until array.length()).map { index ->
        EvidenceCodec.read(array.getJSONObject(index).toString())
    }

    private fun expected(value: Any?): Double? = when (value) {
        JSONObject.NULL -> null
        is Number -> value.toDouble().also { require(it.isFinite()) }
        else -> throw ReportEvidenceDecodeException()
    }

    private inline fun <reified T : Enum<T>> enumValue(value: Any?): T {
        val name = value as? String ?: throw ReportEvidenceDecodeException()
        return runCatching { enumValueOf<T>(name) }.getOrElse { throw ReportEvidenceDecodeException() }
    }

    private fun assertKeys(obj: JSONObject, allowed: Set<String>) {
        require(obj.keys().asSequence().all { it in allowed }) { "报告证据含未知字段" }
    }

    private fun string(obj: JSONObject, key: String): String {
        val value = obj.get(key) as? String ?: throw ReportEvidenceDecodeException()
        require(value.isNotBlank())
        return value
    }

    private fun optionalString(obj: JSONObject, key: String): String? = when (val value = obj.get(key)) {
        JSONObject.NULL -> null
        is String -> value.also { require(it.isNotBlank()) }
        else -> throw ReportEvidenceDecodeException()
    }
}
