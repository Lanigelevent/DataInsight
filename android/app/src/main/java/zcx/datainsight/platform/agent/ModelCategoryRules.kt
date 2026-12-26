package zcx.datainsight.platform.agent

/** 模型大类判定：显式 type/输出模态优先，其次按官方模型 ID 形状兜底。 */
object ModelCategoryRules {
    private val VIDEO_TOKENS = listOf("video", "happyhorse", "happywan")
    private val VIDEO_SUFFIXES = listOf("-t2v", "-i2v", "-r2v")
    private val AUDIO_TOKENS = listOf("audio", "tts", "asr")

    fun of(id: String, type: String = "", outputModalities: List<String> = emptyList()): ModelCategory {
        typeCategory(type)?.let { return it }
        val lower = id.lowercase()
        val outputs = outputModalities.map { it.lowercase() }
        return when {
            isImage(lower, outputs) -> ModelCategory.IMAGE
            isVideo(lower, outputs) -> ModelCategory.VIDEO
            isAudio(lower, outputs) -> ModelCategory.AUDIO
            lower.contains("embedding") -> ModelCategory.EMBEDDING
            lower == "decision-model" || lower.startsWith("decision-") -> ModelCategory.DECISION
            else -> ModelCategory.CHAT
        }
    }

    private fun typeCategory(type: String): ModelCategory? = when (type.lowercase()) {
        "image" -> ModelCategory.IMAGE
        "video" -> ModelCategory.VIDEO
        "audio", "speech", "transcription", "realtime", "live" -> ModelCategory.AUDIO
        "embedding", "reranking" -> ModelCategory.EMBEDDING
        "decision" -> ModelCategory.DECISION
        else -> null
    }

    private fun isImage(lower: String, outputs: List<String>): Boolean =
        "image" in outputs || lower.contains("-image")

    private fun isVideo(lower: String, outputs: List<String>): Boolean =
        "video" in outputs || VIDEO_TOKENS.any { lower.contains(it) } || VIDEO_SUFFIXES.any { lower.endsWith(it) }

    private fun isAudio(lower: String, outputs: List<String>): Boolean =
        "audio" in outputs || AUDIO_TOKENS.any { lower.contains(it) }
}
