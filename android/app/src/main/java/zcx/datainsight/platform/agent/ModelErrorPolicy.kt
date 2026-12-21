package zcx.datainsight.platform.agent

/**
 * 模型通道失败的分类与重试口径（计划阶段 E1；对照 LiteLLM 的错误映射）。纯函数：给一次失败，答"重不重试、隔多久、到头了怎么说"。
 *
 * 预算归属（D3-D-058）：这里只有**次数**上限与 `Retry-After` 的照办，没有"一件事能花多久"的常量——
 * 退避时长要么来自服务端的 `Retry-After`，要么是固定的短间隔，不由应用替 agent 拍时限。
 */
enum class FailureKind { AUTH, RATE_LIMIT, TIMEOUT, SERVER, CONTEXT_TOO_LONG, BAD_REQUEST, TRANSPORT }

data class ModelFailure(val kind: FailureKind, val httpCode: Int? = null, val retryAfterMs: Long? = null)

sealed class RetryDecision {
    data class Retry(val afterMs: Long) : RetryDecision()

    /** 降一档详尽度再试一次（只用于上下文超长）。 */
    object DowngradeDepth : RetryDecision()

    /** 不再重试：回落确定性叙述，[reason] 写进报告抬头。 */
    data class GiveUp(val reason: String) : RetryDecision()
}

object ModelErrorPolicy {
    const val RATE_LIMIT_TRIES = 3
    const val TRANSIENT_TRIES = 2
    const val SHORT_BACKOFF_MS = 1_000L

    fun classify(httpCode: Int?, bodyHint: String = ""): FailureKind = when {
        httpCode == null -> FailureKind.TRANSPORT
        httpCode == 401 || httpCode == 403 -> FailureKind.AUTH
        httpCode == 429 -> FailureKind.RATE_LIMIT
        httpCode == 408 -> FailureKind.TIMEOUT
        httpCode in 500..599 -> FailureKind.SERVER
        httpCode == 400 && CONTEXT_HINT.containsMatchIn(bodyHint) -> FailureKind.CONTEXT_TOO_LONG
        else -> FailureKind.BAD_REQUEST
    }

    /** [attempt] 从 1 起：第几次失败。[downgraded] = 这一轮已经降过档。 */
    fun decide(failure: ModelFailure, attempt: Int, downgraded: Boolean = false): RetryDecision = when (failure.kind) {
        FailureKind.AUTH -> RetryDecision.GiveUp("模型通道拒绝了凭据（HTTP ${failure.httpCode}）：请检查 Key 或重新登录")
        FailureKind.BAD_REQUEST -> RetryDecision.GiveUp("模型通道不接受这次请求（HTTP ${failure.httpCode}）")
        FailureKind.CONTEXT_TOO_LONG ->
            if (downgraded) RetryDecision.GiveUp("降到简要档后内容仍超过模型上下文上限") else RetryDecision.DowngradeDepth
        FailureKind.RATE_LIMIT ->
            if (attempt < RATE_LIMIT_TRIES) RetryDecision.Retry(failure.retryAfterMs ?: SHORT_BACKOFF_MS * attempt)
            else RetryDecision.GiveUp("模型通道限流，已按服务端要求重试 $RATE_LIMIT_TRIES 次仍未放行")
        FailureKind.TIMEOUT, FailureKind.SERVER, FailureKind.TRANSPORT ->
            if (attempt < TRANSIENT_TRIES) RetryDecision.Retry(SHORT_BACKOFF_MS * attempt)
            else RetryDecision.GiveUp(giveUpTransient(failure))
    }

    private fun giveUpTransient(f: ModelFailure): String = when (f.kind) {
        FailureKind.TIMEOUT -> "模型通道超时，重试 $TRANSIENT_TRIES 次仍未回答"
        FailureKind.SERVER -> "模型通道服务端出错（HTTP ${f.httpCode}），重试 $TRANSIENT_TRIES 次仍未恢复"
        else -> "连不上模型通道，重试 $TRANSIENT_TRIES 次仍未连上"
    }

    private val CONTEXT_HINT = Regex("context_length|maximum context|too many tokens|上下文", RegexOption.IGNORE_CASE)
}
