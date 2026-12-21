package zcx.datainsight.platform.context

import java.security.MessageDigest

enum class ContextTrust { TRUSTED_POLICY, USER_INSTRUCTION, DATASET, TOOL_RESULT, HISTORY, RUNTIME_FACT }

data class ContextPin(
    val datasetId: String,
    val datasetDigest: String,
    val reportId: String? = null,
    val reportDigest: String? = null,
)

data class ContextBlock(
    val id: String,
    val trust: ContextTrust,
    val content: String,
    val digest: String = ContextDigest.sha256(content),
)

data class ContextEnvelope(
    val policyHash: String,
    val pin: ContextPin?,
    val blocks: List<ContextBlock>,
)

data class CompressedContext(
    val original: ContextEnvelope,
    val compressed: ContextEnvelope,
    val summarizedBlockIds: List<String>,
)

object ContextDigest {
    fun sha256(text: String): String = MessageDigest.getInstance("SHA-256")
        .digest(text.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it) }
}

object ContextCompression {
    fun compress(envelope: ContextEnvelope, recentHistory: Int = RECENT_HISTORY): CompressedContext {
        require(recentHistory >= 0) { "保留历史轮数不能为负" }
        val history = envelope.blocks.filter { it.trust == ContextTrust.HISTORY }
        val keepHistory = history.takeLast(recentHistory)
        val summarized = history.dropLast(recentHistory)
        val fixed = envelope.blocks.filter { it.trust != ContextTrust.HISTORY }
        val summary = if (summarized.isEmpty()) emptyList() else listOf(
            ContextBlock(
                id = "history-summary",
                trust = ContextTrust.HISTORY,
                content = summarized.joinToString(";") { "${it.id}@${it.digest}" },
            ),
        )
        val compressed = envelope.copy(blocks = fixed + summary + keepHistory)
        return CompressedContext(envelope, compressed, summarized.map { it.id })
    }

    private const val RECENT_HISTORY = 6
}
