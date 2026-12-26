package zcx.datainsight.platform.agent

import java.net.URI

/** 百炼 Token Plan 的官方文档模型清单（2026-12-26 核对），与 Plutrol 的 documented-models 同口径。 */
object TokenPlanDocs {
    const val CHECKED_AT: String = "2026-12-26"
    const val PERSONAL_DOCS: String =
        "https://help.aliyun.com/zh/model-studio/token-plan-personal-overview"
    const val TEAM_DOCS: String =
        "https://help.aliyun.com/zh/model-studio/token-plan-team-overview"

    /** 个人版 29 个（含 auto、图像、语音、视频与 decision-model）；顺序按官方文档分组。 */
    val PERSONAL: List<String> = listOf(
        "auto",
        "qwen4-max",
        "qwen4-35b-a3b",
        "qwen3.8-max",
        "qwen3.8-flash",
        "qwen3.7-max",
        "qwen3.7-plus",
        "qwen3.6-flash",
        "qwen-image-3.0-pro",
        "qwen-audio-3.0-tts-plus",
        "qwen-audio-3.0-realtime-plus",
        "qwen-audio-3.0-asr-flash",
        "wan2.7-image",
        "wan2.7-image-pro",
        "wan3.0-video",
        "deepseek-v4.1-flash-1214",
        "deepseek-v4.1-flash-1017",
        "deepseek-v4.1-flash",
        "deepseek-v4-pro",
        "deepseek-v4-pro-0813",
        "deepseek-v4-flash-0731",
        "glm-5.4",
        "glm-5.3",
        "glm-5.2",
        "happyhorse-1.1-i2v",
        "happyhorse-1.1-t2v",
        "happyhorse-1.1-r2v",
        "happywan",
        "decision-model",
    )

    /** 团队版在个人版之外多出的 10 个（仅当实时回执已证明团队版时补齐）。 */
    val TEAM_ONLY: List<String> = listOf(
        "qwen3.6-plus",
        "qwen-image-2.0",
        "qwen-image-2.0-pro",
        "kimi-k3.1-pro",
        "kimi-k2.7-code",
        "kimi-k2.6",
        "kimi-k2.5",
        "glm-5.1",
        "glm-5",
        "MiniMax-M2.5",
    )

    private val HOSTS = setOf(
        "token-plan.cn-beijing.maas.aliyuncs.com",
        "token-plan.maas.qianwenaiapi.com",
        "token-plan.maas.qwencloudapi.com",
    )

    /** 路由 id 或端点主机命中即适用；自定义代理不强行认领。 */
    fun applies(providerId: String?, baseUrl: String): Boolean {
        if (providerId != null && providerId.startsWith("qwen-token-plan")) return true
        val host = runCatching { URI(baseUrl.trim()).host?.lowercase() }.getOrNull() ?: return false
        return host in HOSTS
    }

    /** 个人版路由（显式 individual）恒为个人版；其余仅当实时回执里出现团队版专属模型才判团队版。 */
    fun editionOf(providerId: String?, baseUrl: String, liveIds: Collection<String>): TokenPlanEdition {
        if (!applies(providerId, baseUrl)) return TokenPlanEdition.PERSONAL
        if (providerId != null && providerId.contains("individual")) return TokenPlanEdition.PERSONAL
        return if (liveIds.any { it in TEAM_ONLY }) TokenPlanEdition.TEAM else TokenPlanEdition.PERSONAL
    }

    fun documentedIds(providerId: String?, baseUrl: String, liveIds: Collection<String>): List<String> {
        if (!applies(providerId, baseUrl)) return emptyList()
        val edition = editionOf(providerId, baseUrl, liveIds)
        return if (edition == TokenPlanEdition.TEAM) PERSONAL + TEAM_ONLY else PERSONAL
    }

    fun isTeamOnly(id: String): Boolean = id in TEAM_ONLY

    /**
     * 把官方文档模型按顺序补进现有清单：已有模型保留能力并叠加「官方文档」来源，
     * 缺失的按内置事实表补一条；实时回执里文档之外的新模型排在后面，不去掉。
     * 个人版时丢掉仅由模型目录带入的团队版专属行（实时回执证明团队版时不会被丢）。
     */
    fun withDocumented(
        entries: List<ModelEntry>,
        providerId: String?,
        baseUrl: String,
        liveIds: Set<String> = entries.filter { ModelOrigin.LIVE in it.origins }.map { it.id }.toSet(),
    ): List<ModelEntry> {
        if (!applies(providerId, baseUrl)) return entries
        val edition = editionOf(providerId, baseUrl, liveIds)
        val docs = documentedIds(providerId, baseUrl, liveIds)
        val docSet = docs.toSet()
        val existing = LinkedHashMap<String, ModelEntry>()
        for (entry in entries) existing[entry.id] = entry
        val result = ArrayList<ModelEntry>(docs.size + entries.size)
        val seen = HashSet<String>()
        for (id in docs) {
            seen += id
            val found = existing[id]
            val doc = documentedEntry(id)
            result += if (found != null) {
                ModelDirectory.mergeEntry(found.copy(origins = found.origins + ModelOrigin.DOCUMENTED), doc)
            } else {
                doc
            }
        }
        for (entry in entries) {
            val skip = entry.id in seen || entry.id in docSet ||
                (edition != TokenPlanEdition.TEAM && isTeamOnly(entry.id) && ModelOrigin.LIVE !in entry.origins)
            if (!skip) result += entry
        }
        return result
    }

    /** 实时回执失败时的兜底：只能确认个人版（团队版专属模型需要实时回执证明）。 */
    fun fallback(providerId: String?, baseUrl: String): List<ModelEntry> {
        if (!applies(providerId, baseUrl)) return emptyList()
        return PERSONAL.map { documentedEntry(it) }
    }

    private fun documentedEntry(id: String): ModelEntry =
        TokenPlanFacts.entry(id).copy(origins = setOf(ModelOrigin.DOCUMENTED))
}

enum class TokenPlanEdition { PERSONAL, TEAM }

/** Token Plan 官方文档模型的能力快照；未知字段保持 null/空，不拿默认值冒充。 */
private object TokenPlanFacts {
    private val RAW = """
        auto	Auto 智能路由	0	0	text		CHAT
        qwen4-max	Qwen4 Max	1000000	262144	text,image,video,pdf	none,low,high,xhigh	CHAT
        qwen4-35b-a3b	Qwen4 35B-A3B	1000000	262144	text,image,video	none,low,high,xhigh	CHAT
        qwen3.8-max	Qwen3.8 Max	1000000	131072	text,image,video,pdf	low,medium,xhigh	CHAT
        qwen3.8-flash	Qwen3.8 Flash	1000000	131072	text,image,video	low,medium,xhigh	CHAT
        qwen3.7-max	Qwen3.7 Max	1000000	131072	text		CHAT
        qwen3.7-plus	Qwen3.7 Plus	1000000	65536	text,image,video		CHAT
        qwen3.6-flash	Qwen3.6 Flash	1000000	65536	text,image,video		CHAT
        qwen-image-3.0-pro	Qwen Image 3.0 Pro	0	0	text,image		IMAGE
        qwen-audio-3.0-tts-plus	Qwen Audio 3.0 TTS Plus	0	0	text		AUDIO
        qwen-audio-3.0-realtime-plus	Qwen Audio 3.0 Realtime Plus	0	0	text,audio		AUDIO
        qwen-audio-3.0-asr-flash	Qwen Audio 3.0 ASR Flash	0	0	audio		AUDIO
        wan2.7-image	Wan2.7 Image	8192	0	text,image		IMAGE
        wan2.7-image-pro	Wan2.7 Image Pro	8192	0	text,image		IMAGE
        wan3.0-video	Wan3.0 Video	0	0	text,image		VIDEO
        deepseek-v4.1-flash-1214	DeepSeek V4.1 Flash 1214	1000000	384000	text,image	low,high,max	CHAT
        deepseek-v4.1-flash-1017	DeepSeek V4.1 Flash 1017	1000000	384000	text,image	low,high,max	CHAT
        deepseek-v4.1-flash	DeepSeek V4.1 Flash	1000000	384000	text,image	low,high,max	CHAT
        deepseek-v4-pro	DeepSeek V4 Pro	1000000	384000	text	high,max	CHAT
        deepseek-v4-pro-0813	DeepSeek V4 Pro 0813	1000000	384000	text	low,high,max	CHAT
        deepseek-v4-flash-0731	DeepSeek V4 Flash 0731	1000000	384000	text	low,high,max	CHAT
        glm-5.4	GLM-5.4	1048576	131072	text,image,video	low,high,max	CHAT
        glm-5.3	GLM-5.3	1000000	131072	text	low,high,max	CHAT
        glm-5.2	GLM-5.2	1000000	131072	text	high,max	CHAT
        happyhorse-1.1-i2v	HappyHorse 1.1 Image-to-Video	0	0	image,text		VIDEO
        happyhorse-1.1-t2v	HappyHorse 1.1 Text-to-Video	0	0	text		VIDEO
        happyhorse-1.1-r2v	HappyHorse 1.1 Reference-to-Video	0	0	image,text		VIDEO
        happywan	HappyWan	0	0	text,image,video,audio		VIDEO
        decision-model	Decision Model	0	0	text		DECISION
        qwen3.6-plus	Qwen3.6 Plus	1000000	65536	text,image,video		CHAT
        qwen-image-2.0	Qwen Image 2.0	8192	0	text,image		IMAGE
        qwen-image-2.0-pro	Qwen Image 2.0 Pro	8192	0	text,image		IMAGE
        kimi-k3.1-pro	Kimi K3.1 Pro	1048576	1048576	text,image	low,medium,high,max	CHAT
        kimi-k2.7-code	Kimi K2.7 Code	262144	16384	text,image,video		CHAT
        kimi-k2.6	Kimi K2.6	262144	262144	text,image,video		CHAT
        kimi-k2.5	Kimi K2.5	262144	98304	text,image,video		CHAT
        glm-5.1	GLM-5.1	202752	128000	text		CHAT
        glm-5	GLM-5	202752	16384	text		CHAT
        MiniMax-M2.5	MiniMax-M2.5	196608	32768	text		CHAT
    """.trimIndent()

    private val entries: Map<String, ModelEntry> by lazy {
        RAW.lines().filter { it.isNotBlank() }.associate { line ->
            val cells = line.split('\t')
            val id = cells[0]
            id to ModelEntry(
                id = id,
                name = cells[1],
                contextTokens = cells[2].toIntOrNull()?.takeIf { it > 0 },
                maxTokens = cells[3].toIntOrNull()?.takeIf { it > 0 },
                inputModalities = cells[4].split(',').filter { it.isNotBlank() },
                reasoningEfforts = cells.getOrNull(5).orEmpty().split(',').filter { it.isNotBlank() },
                origins = emptySet(),
                category = runCatching { ModelCategory.valueOf(cells[6]) }.getOrDefault(ModelCategory.CHAT),
            )
        }
    }

    fun entry(id: String): ModelEntry = entries[id] ?: ModelEntry(id = id, origins = emptySet())
}
