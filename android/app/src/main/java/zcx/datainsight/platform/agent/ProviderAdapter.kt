package zcx.datainsight.platform.agent

interface ProviderProtocolAdapter {
    val channel: Channel
    val capabilities: ModelCapabilities
}

class ProviderAdapterRegistry(adapters: List<ProviderProtocolAdapter>) {
    private val adapters = adapters.associateBy { it.channel }

    init {
        require(adapters.size == this.adapters.size) { "同一通道不得注册多个 provider 适配器" }
        this.adapters.values.forEach { require(it.capabilities.channel == it.channel) { "适配器通道与能力画像不一致" } }
    }

    fun forChannel(channel: Channel): ProviderProtocolAdapter? = adapters[channel]
}

sealed class ProviderExecutionPlan {
    data class Call(val adapter: ProviderProtocolAdapter) : ProviderExecutionPlan()
    data class Deterministic(val reason: String) : ProviderExecutionPlan()
}

object ProviderPlanner {
    fun plan(
        channel: Channel,
        requirements: ModelRequestRequirements,
        registry: ProviderAdapterRegistry,
        ready: Boolean = true,
    ): ProviderExecutionPlan {
        if (!ready) return ProviderExecutionPlan.Deterministic("NOT_CONFIGURED")
        val adapter = registry.forChannel(channel) ?: return ProviderExecutionPlan.Deterministic("ADAPTER_MISSING")
        return when (val verdict = ModelCapabilityGate.check(adapter.capabilities, requirements)) {
            is CapabilityVerdict.Supported -> ProviderExecutionPlan.Call(adapter)
            is CapabilityVerdict.Unsupported -> ProviderExecutionPlan.Deterministic("UNSUPPORTED:${verdict.reason}")
            is CapabilityVerdict.Unknown -> ProviderExecutionPlan.Deterministic("UNKNOWN:${verdict.reason}")
        }
    }
}

enum class ProviderFailureKind { NOT_CONFIGURED, AUTH, NETWORK, SERVER, RATE_LIMIT, BAD_REQUEST, CONTEXT_LIMIT }

data class ProviderFailure(val kind: ProviderFailureKind, val httpCode: Int? = null)

object ProviderFailureClassifier {
    fun classify(configured: Boolean, failure: FailureKind? = null, httpCode: Int? = null): ProviderFailure {
        if (!configured) return ProviderFailure(ProviderFailureKind.NOT_CONFIGURED)
        val kind = failure ?: ModelErrorPolicy.classify(httpCode)
        return ProviderFailure(
            when (kind) {
                FailureKind.AUTH -> ProviderFailureKind.AUTH
                FailureKind.TRANSPORT, FailureKind.TIMEOUT -> ProviderFailureKind.NETWORK
                FailureKind.SERVER -> ProviderFailureKind.SERVER
                FailureKind.RATE_LIMIT -> ProviderFailureKind.RATE_LIMIT
                FailureKind.CONTEXT_TOO_LONG -> ProviderFailureKind.CONTEXT_LIMIT
                FailureKind.BAD_REQUEST -> ProviderFailureKind.BAD_REQUEST
            },
            httpCode,
        )
    }
}
