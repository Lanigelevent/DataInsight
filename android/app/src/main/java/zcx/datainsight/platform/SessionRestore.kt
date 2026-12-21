package zcx.datainsight.platform

import org.json.JSONArray
import org.json.JSONObject
import zcx.datainsight.platform.evidence.ReportEvidenceCodec
import zcx.datainsight.platform.evidence.ReportEvidenceDecodeException
import zcx.datainsight.platform.evidence.ReportEvidenceSummary

/** 从本机会话 JSON 还原出的只读快照；报告只给 id，正文由归档提供（不把归档反推成 AgentReport）。 */
data class RestoredSession(
    val id: String,
    val datasetId: String,
    val messages: List<RestoredMessage>,
    val reportId: String?,
)

/**
 * 一条恢复出来的消息。
 *
 * `evidence` 是追问答复落盘时带的那份数字证据摘要（MA-1.5 扩展）；旧消息没有这个键。
 * 有键但读不回时 [evidenceUnreadable] 为真——界面说"记录读不出"，**不**折成"没有证据"。
 */
data class RestoredMessage(
    val role: String,
    val content: String,
    val evidence: ReportEvidenceSummary? = null,
    val evidenceUnreadable: Boolean = false,
    /** 本回合「本轮窗」行（T-MODEL-HEADER-SCOPE-2）；旧消息没有这个键。 */
    val usage: String? = null,
    /** 模型原始稿或净化掉的过程内容；旧消息没有这个键。 */
    val diagnostics: String = "",
)

/**
 * 会话 JSON → 恢复快照。口径：
 * · 缺 id / datasetId 一律 null（调用方说"这份会话读不出"，不猜归属）；
 * · 空正文消息跳过（旧写侧的占位不算一条对话）；
 * · `reportId` 为 JSON NULL 或空串时交 null（归档可能已被删除，界面要说"报告不在归档里"）。
 */
object SessionRestore {
    fun of(session: JSONObject?): RestoredSession? {
        session ?: return null
        val id = session.optString("id").takeIf { it.isNotBlank() } ?: return null
        val datasetId = session.optString("datasetId").takeIf { it.isNotBlank() } ?: return null
        val arr = session.optJSONArray("messages") ?: JSONArray()
        val messages = buildList {
            for (i in 0 until arr.length()) {
                val m = arr.optJSONObject(i)
                val content = m?.optString("content").orEmpty()
                if (m != null && content.isNotBlank()) {
                    val (evidence, unreadable) = restoreEvidence(m)
                    val usage = m.optString("usage").takeIf { it.isNotBlank() }
                    val diagnostics = m.optString("diagnostics", "")
                    add(RestoredMessage(m.optString("role"), content, evidence, unreadable, usage, diagnostics))
                }
            }
        }
        val reportId = session.optString("reportId").takeIf { it.isNotBlank() }
        return RestoredSession(id, datasetId, messages, reportId)
    }

    /** 有键且能读 ⇒ 摘要；有键但坏 ⇒ "读不出"（不是无证据）；无键/NULL ⇒ 旧消息，无证据。 */
    private fun restoreEvidence(message: JSONObject): Pair<ReportEvidenceSummary?, Boolean> {
        if (!message.has("evidence") || message.isNull("evidence")) return null to false
        val obj = message.optJSONObject("evidence") ?: return null to true
        return try {
            ReportEvidenceCodec.read(obj) to false
        } catch (_: ReportEvidenceDecodeException) {
            null to true
        }
    }
}
