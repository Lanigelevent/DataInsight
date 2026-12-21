package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.amoo.AmooError

class ModelErrorPolicyTest {

    @Test
    fun `分类：凭据 限流 超时 服务端 上下文超长 坏请求 传输`() {
        assertEquals(FailureKind.AUTH, ModelErrorPolicy.classify(401))
        assertEquals(FailureKind.AUTH, ModelErrorPolicy.classify(403))
        assertEquals(FailureKind.RATE_LIMIT, ModelErrorPolicy.classify(429))
        assertEquals(FailureKind.TIMEOUT, ModelErrorPolicy.classify(408))
        assertEquals(FailureKind.SERVER, ModelErrorPolicy.classify(503))
        assertEquals(FailureKind.CONTEXT_TOO_LONG, ModelErrorPolicy.classify(400, "This model's maximum context length is 8192"))
        assertEquals(FailureKind.BAD_REQUEST, ModelErrorPolicy.classify(400, "invalid json"))
        assertEquals(FailureKind.TRANSPORT, ModelErrorPolicy.classify(null))
    }

    @Test
    fun `凭据错不重试，直接给出下一步`() {
        val d = ModelErrorPolicy.decide(ModelFailure(FailureKind.AUTH, 401), attempt = 1)
        assertTrue(d is RetryDecision.GiveUp && d.reason.contains("Key"))
    }

    @Test
    fun `限流照 Retry-After 办，用满次数才放弃`() {
        val first = ModelErrorPolicy.decide(ModelFailure(FailureKind.RATE_LIMIT, 429, retryAfterMs = 7_000), attempt = 1)
        assertEquals(RetryDecision.Retry(7_000), first)
        val last = ModelErrorPolicy.decide(ModelFailure(FailureKind.RATE_LIMIT, 429), attempt = ModelErrorPolicy.RATE_LIMIT_TRIES)
        assertTrue(last is RetryDecision.GiveUp)
    }

    @Test
    fun `瞬断类有限重试`() {
        assertTrue(ModelErrorPolicy.decide(ModelFailure(FailureKind.SERVER, 502), attempt = 1) is RetryDecision.Retry)
        val out = ModelErrorPolicy.decide(ModelFailure(FailureKind.SERVER, 502), attempt = ModelErrorPolicy.TRANSIENT_TRIES)
        assertTrue(out is RetryDecision.GiveUp && out.reason.contains("502"))
    }

    @Test
    fun `上下文超长先降档一次，降过还超就放弃`() {
        val f = ModelFailure(FailureKind.CONTEXT_TOO_LONG, 400)
        assertEquals(RetryDecision.DowngradeDepth, ModelErrorPolicy.decide(f, attempt = 1))
        assertTrue(ModelErrorPolicy.decide(f, attempt = 2, downgraded = true) is RetryDecision.GiveUp)
    }

    @Test
    fun `AMOO 错误码与 Plutrol 码表逐条可查、每条都有中文与下一步`() {
        val plutrol = listOf(
            "AMOO_UNAVAILABLE", "NO_WINDOW", "AMOO_NOT_VISIBLE", "NO_INPUT", "NO_SEND_BUTTON", "NO_DRAWER_TRIGGER",
            "DRAWER_NOT_OPEN", "NO_NEW_CHAT", "NEW_CHAT_NOT_READY", "INPUT_BUSY", "TYPE_FAILED", "TAP_FAILED",
            "SEND_NOT_CONFIRMED", "ANSWER_TIMEOUT", "NEEDS_ACCESSIBILITY", "A11Y_RECONNECTING", "AMOO_BUSY", "DEVICE_BUSY",
        )
        for (c in plutrol) assertTrue("码表缺 $c", AmooError.of(c) != null)
        assertTrue(AmooError.entries.all { it.brief.isNotBlank() && it.next.isNotBlank() })
        assertEquals(null, AmooError.of("NOT_A_CODE"))
    }
}
