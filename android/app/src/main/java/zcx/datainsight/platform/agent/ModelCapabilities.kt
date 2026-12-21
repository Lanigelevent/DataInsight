package zcx.datainsight.platform.agent

enum class ProviderProtocol { OPENAI_CHAT_COMPAT, STUDIO_WEBSOCKET, AMOO_SCREEN, LOCAL_MNN }

enum class CapabilitySupport { SUPPORTED, UNSUPPORTED, UNKNOWN }

enum class ProviderAuth { API_KEY, STUDIO_SESSION, ACCESSIBILITY, LOCAL_FILE }

data class ModelCapabilities(
    val channel: Channel,
    val protocol: ProviderProtocol,
    val contextWindowTokens: Int?,
    val tools: CapabilitySupport,
    val vision: CapabilitySupport,
    val streaming: Boolean,
    val auth: ProviderAuth,
)

data class ModelRequestRequirements(
    val contextTokens: Int? = null,
    val tools: Boolean = false,
    val vision: Boolean = false,
    val streaming: Boolean = false,
)

sealed class CapabilityVerdict {
    data object Supported : CapabilityVerdict()
    data class Unsupported(val reason: String) : CapabilityVerdict()
    data class Unknown(val reason: String) : CapabilityVerdict()
}

object ModelCapabilityCatalog {
    val PROFILES: Map<Channel, ModelCapabilities> = mapOf(
        Channel.OPENAI to ModelCapabilities(
            channel = Channel.OPENAI,
            protocol = ProviderProtocol.OPENAI_CHAT_COMPAT,
            contextWindowTokens = null,
            tools = CapabilitySupport.SUPPORTED,
            vision = CapabilitySupport.UNKNOWN,
            streaming = ModelChannels.PROFILES.getValue(Channel.OPENAI).streaming,
            auth = ProviderAuth.API_KEY,
        ),
        Channel.STUDIO to ModelCapabilities(
            channel = Channel.STUDIO,
            protocol = ProviderProtocol.STUDIO_WEBSOCKET,
            contextWindowTokens = null,
            tools = CapabilitySupport.UNKNOWN,
            vision = CapabilitySupport.UNKNOWN,
            streaming = ModelChannels.PROFILES.getValue(Channel.STUDIO).streaming,
            auth = ProviderAuth.STUDIO_SESSION,
        ),
        Channel.AMOO to ModelCapabilities(
            channel = Channel.AMOO,
            protocol = ProviderProtocol.AMOO_SCREEN,
            contextWindowTokens = null,
            tools = CapabilitySupport.UNSUPPORTED,
            vision = CapabilitySupport.UNSUPPORTED,
            streaming = ModelChannels.PROFILES.getValue(Channel.AMOO).streaming,
            auth = ProviderAuth.ACCESSIBILITY,
        ),
        Channel.LOCAL to ModelCapabilities(
            channel = Channel.LOCAL,
            protocol = ProviderProtocol.LOCAL_MNN,
            contextWindowTokens = null,
            tools = CapabilitySupport.UNSUPPORTED,
            vision = CapabilitySupport.UNSUPPORTED,
            streaming = ModelChannels.PROFILES.getValue(Channel.LOCAL).streaming,
            auth = ProviderAuth.LOCAL_FILE,
        ),
    )
}

object ModelCapabilityGate {
    fun check(capabilities: ModelCapabilities, requirements: ModelRequestRequirements): CapabilityVerdict {
        requirements.contextTokens?.let { tokens ->
            val limit = capabilities.contextWindowTokens
            if (limit != null && tokens > limit) return CapabilityVerdict.Unsupported("CONTEXT_LIMIT")
        }
        if (requirements.tools) support(capabilities.tools, "TOOLS")?.let { return it }
        if (requirements.vision) support(capabilities.vision, "VISION")?.let { return it }
        if (requirements.streaming && !capabilities.streaming) return CapabilityVerdict.Unsupported("STREAMING")
        return CapabilityVerdict.Supported
    }

    private fun support(value: CapabilitySupport, feature: String): CapabilityVerdict? = when (value) {
        CapabilitySupport.SUPPORTED -> null
        CapabilitySupport.UNSUPPORTED -> CapabilityVerdict.Unsupported(feature)
        CapabilitySupport.UNKNOWN -> CapabilityVerdict.Unknown(feature)
    }
}
