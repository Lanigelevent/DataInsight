package zcx.datainsight.platform.agent

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * 外发同意闸的纯状态机（P0-2）：已同意的 key 直接放行；未同意则挂起并暴露待确认弹窗，
 * 由 UI 调 [resolve] 决定；同意后持久化 key（绑定内容摘要/接收方/通道/样本范围）。
 * 同一时刻只允许一个待确认（并发调用 fail-closed，避免两个弹窗互相覆盖）。
 */
class EgressConsentGate(
    granted: Set<String> = emptySet(),
    private val persist: (Set<String>) -> Unit = {},
    private val promptSink: ((EgressPrompt?) -> Unit)? = null,
) {
    private val grantedKeys = granted.toMutableSet()
    private val promptState = MutableStateFlow<EgressPrompt?>(null)
    val prompt: StateFlow<EgressPrompt?> = promptState.asStateFlow()
    private var decision: CompletableDeferred<Boolean>? = null

    suspend fun ensureConsent(preview: EgressPreview): Boolean {
        val key = EgressConsent.key(preview)
        if (key in grantedKeys) return true
        if (decision != null) return false
        val pending = CompletableDeferred<Boolean>()
        decision = pending
        val prompt = EgressPrompt(preview, key)
        promptState.value = prompt
        promptSink?.invoke(prompt)
        return try {
            pending.await()
        } finally {
            promptState.value = null
            promptSink?.invoke(null)
            if (decision === pending) decision = null
        }
    }

    fun resolve(granted: Boolean) {
        val pending = decision ?: return
        val prompt = promptState.value
        if (granted && prompt != null) {
            grantedKeys.add(prompt.consentKey)
            persist(grantedKeys.toSet())
        }
        pending.complete(granted)
    }

    internal fun grantedSnapshot(): Set<String> = grantedKeys.toSet()
}
