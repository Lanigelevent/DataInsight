package zcx.datainsight.platform.agent

import java.net.URI
import java.security.MessageDigest

/** 编号与内容版本一起才是"这份数据"；只绑编号会让改过内容的旧同意继续生效。 */
data class DatasetIdentity(val id: String, val digest: String)

/** 同意绑定内容版本、接收地址、样本范围和预览原文，不能只绑定通道名。 */
data class EgressPreview(
    val datasetId: String,
    val datasetDigest: String,
    val destination: String,
    val channel: Channel,
    val text: String,
    val masked: Int,
    val includesSampleRows: Boolean,
)

/** 待用户确认的一次外发：key 与预览内容一起带到界面；用户同意后按 [consentKey] 记忆。 */
data class EgressPrompt(val preview: EgressPreview, val consentKey: String)

object EgressConsent {
    fun key(preview: EgressPreview): String {
        val fields = listOf(preview.datasetId, preview.datasetDigest, preview.channel.slug, preview.destination,
            preview.includesSampleRows.toString(), digest(preview.text))
        val encoded = fields.joinToString("") { "${it.length}:$it" }
        return "egress.v2." + digest(encoded)
    }

    fun needsConsent(granted: Set<String>, current: EgressPreview): Boolean = key(current) !in granted

    /** 与出站内容共用同一把脱敏尺子；同意预览不再另建词表。 */
    fun mask(text: String): Pair<String, Int> {
        val (redacted, summary) = EgressRedaction.redact(text)
        return redacted to summary.hits
    }

    fun preview(
        dataset: DatasetIdentity,
        channel: Channel,
        host: String?,
        payload: String,
        includesSampleRows: Boolean,
    ): EgressPreview {
        require(dataset.id.isNotBlank() && dataset.digest.isNotBlank()) { "外发缺数据集身份" }
        val (masked, hits) = mask(payload)
        val recipient = if (channel == Channel.AMOO) "com.stepos.ailauncher（会写进你的 AMOO 对话历史）" else address(host)
        return EgressPreview(dataset.id, dataset.digest, recipient, channel, masked, hits, includesSampleRows)
    }

    private fun address(host: String?): String {
        require(!host.isNullOrBlank()) { "外发缺实际接收地址" }
        val uri = URI(host).normalize()
        require(uri.scheme == "https" || uri.scheme == "http") { "外发地址协议不合法" }
        require(uri.userInfo == null && uri.query == null && uri.fragment == null) { "外发地址不能含凭据或参数" }
        require(!uri.host.isNullOrBlank()) { "外发地址缺主机名" }
        return uri.toASCIIString().trimEnd('/')
    }

    private fun digest(text: String): String = MessageDigest.getInstance("SHA-256")
        .digest(text.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
}
