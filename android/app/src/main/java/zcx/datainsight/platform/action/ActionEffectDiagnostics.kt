package zcx.datainsight.platform.action

import org.json.JSONArray
import org.json.JSONObject

data class ActionEffectSummary(
    val invocationId: String,
    val verb: DataActionVerb,
    val targetType: DataActionTargetType,
    val state: ActionEffectState,
    val reasonCode: String?,
    val startedAt: Long,
    val finishedAt: Long?,
    val evidenceType: ActionEffectEvidenceType?,
    val evidenceDigest: String?,
)

object ActionEffectDiagnostics {
    fun summary(receipt: ActionEffectReceipt): ActionEffectSummary = ActionEffectSummary(
        invocationId = receipt.invocationId,
        verb = receipt.verb,
        targetType = receipt.target.type,
        state = receipt.state,
        reasonCode = receipt.reasonCode,
        startedAt = receipt.startedAt,
        finishedAt = receipt.finishedAt,
        evidenceType = receipt.evidence?.type,
        evidenceDigest = receipt.evidence?.digest,
    )

    fun json(items: List<ActionEffectSummary>): String = JSONArray().also { array ->
        items.forEach { item ->
            array.put(JSONObject()
                .put("invocationId", item.invocationId)
                .put("verb", item.verb.name)
                .put("targetType", item.targetType.name)
                .put("state", item.state.name)
                .put("reasonCode", item.reasonCode ?: JSONObject.NULL)
                .put("startedAt", item.startedAt)
                .put("finishedAt", item.finishedAt ?: JSONObject.NULL)
                .put("evidenceType", item.evidenceType?.name ?: JSONObject.NULL)
                .put("evidenceDigest", item.evidenceDigest ?: JSONObject.NULL))
        }
    }.toString(2)
}
