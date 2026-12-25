package zcx.datainsight.platform.agent

import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EgressConsentGateTest {
    private fun preview(text: String = "金额 120") =
        EgressConsent.preview(DatasetIdentity("ds_1", "v1"), Channel.OPENAI, "https://api.example.invalid/v1", text, true)

    @Test
    fun `未同意先挂起并弹窗 同意后持久化且同预览二次放行`() = runBlocking {
        var persisted: Set<String> = emptySet()
        val gate = EgressConsentGate(persist = { persisted = it })
        val first = preview()
        val waiting = async { gate.ensureConsent(first) }
        yield()
        assertNotNull("未同意时应弹出确认", gate.prompt.value)
        assertEquals(EgressConsent.key(first), gate.prompt.value?.consentKey)
        gate.resolve(true)
        assertTrue(waiting.await())
        assertNull("确认后关闭弹窗", gate.prompt.value)
        assertTrue(persisted.contains(EgressConsent.key(first)))

        // 同内容/接收方/样本范围：不再弹窗直接放行
        assertTrue(gate.ensureConsent(first))
        assertNull(gate.prompt.value)
    }

    @Test
    fun `拒绝不持久化 同预览仍需再次确认`() = runBlocking {
        var persisted: Set<String>? = null
        val gate = EgressConsentGate(persist = { persisted = it })
        val p = preview()
        val waiting = async { gate.ensureConsent(p) }
        yield()
        gate.resolve(false)
        assertFalse(waiting.await())
        assertNull(persisted)
        assertFalse(gate.grantedSnapshot().contains(EgressConsent.key(p)))
    }

    @Test
    fun `内容或接收方变化必须重新同意`() = runBlocking {
        val persisted = mutableSetOf<String>()
        val gate = EgressConsentGate(persist = { persisted.addAll(it) })
        val a = preview("金额 120")
        val waitingA = async { gate.ensureConsent(a) }
        yield()
        gate.resolve(true)
        assertTrue(waitingA.await())
        val b = preview("金额 120\n新增一行")
        val waitingB = async { gate.ensureConsent(b) }
        yield()
        assertNotNull("内容变化必须重新弹窗", gate.prompt.value)
        gate.resolve(false)
        assertFalse(waitingB.await())
    }

    @Test
    fun `并发请求 fail-closed 不覆盖当前弹窗`() = runBlocking {
        val gate = EgressConsentGate()
        val first = preview("A")
        val waiting = async { gate.ensureConsent(first) }
        yield()
        assertFalse("已有待确认时第二个请求拒绝，不覆盖", gate.ensureConsent(preview("B")))
        assertEquals(EgressConsent.key(first), gate.prompt.value?.consentKey)
        gate.resolve(false)
        assertFalse(waiting.await())
    }
}
