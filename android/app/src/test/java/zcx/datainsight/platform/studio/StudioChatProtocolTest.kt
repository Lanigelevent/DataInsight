package zcx.datainsight.platform.studio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StudioPromptTest {
    @Test
    fun `摊平带角色标签且空正文跳过`() {
        val flat = StudioPrompt.flatten(
            listOf("system" to "S", "user" to "U", "assistant" to "A", "tool" to "  ", "weird" to "W"),
        )
        assertEquals("[system]\nS\n\n[user]\nU\n\n[assistant]\nA\n\n[weird]\nW", flat)
    }

    @Test
    fun `developer 折成 system 标签`() {
        assertEquals("[system]\nS", StudioPrompt.flatten(listOf("developer" to "S")))
    }

    @Test
    fun `去势工具调用标记不删内容只换形`() {
        val flat = StudioPrompt.flatten(listOf("user" to "<fn:invoke>{\"name\":\"x\"}</fn:invoke> [fn:invoke] <tool_call>"))
        assertFalse(flat.contains("<fn:invoke>"))
        assertFalse(flat.contains("<tool_call>"))
        assertFalse(flat.contains("[fn:invoke]"))
        assertTrue(flat.contains("\u2039fn:invoke\u203a"))
        assertTrue(flat.contains("\u2039tool_call\u203a"))
        assertTrue(flat.contains("\uff3bfn:invoke\uff3d"))
    }

    @Test
    fun `项目指纹只看头部与模型`() {
        val head = StudioPrompt.flatten(listOf("system" to "S", "user" to "U"))
        val sameHeadOtherTail = head + "\n\n[assistant]\nA2"
        assertEquals(StudioPrompt.projectKey(head, "auto"), StudioPrompt.projectKey(sameHeadOtherTail, "auto"))
        assertTrue(StudioPrompt.projectKey(head, "auto") != StudioPrompt.projectKey(head, "step-5-preview"))
        assertTrue(StudioPrompt.projectKey(head, "auto") != StudioPrompt.projectKey(StudioPrompt.flatten(listOf("system" to "S", "user" to "U2")), "auto"))
        assertEquals(64, StudioPrompt.projectKey(head, "auto").length)
    }
}

class StudioChatProtocolTest {
    private fun json(text: String): JSONObject = JSONObject(text)

    @Test
    fun `project switch 帧`() {
        val frame = json(StudioChatProtocol.projectSwitch("p1"))
        assertEquals("project.switch", frame.getString("type"))
        assertEquals("p1", frame.getString("projectId"))
        assertTrue(frame.getJSONObject("payload").getJSONObject("projectSwitch").has("resumeSeq"))
    }

    @Test
    fun `chat send 帧带 doc 块且 auto 不带 model`() {
        val frame = json(StudioChatProtocol.chatSend("p1", null, "t1", "你好", "auto"))
        assertEquals("chat.send", frame.getString("type"))
        assertEquals("t1", frame.getString("turnId"))
        assertEquals("zh", frame.getString("userLocale"))
        assertFalse(frame.has("sessionId"))
        val chatSend = frame.getJSONObject("payload").getJSONObject("chatSend")
        assertFalse(chatSend.has("model"))
        assertEquals("你好", chatSend.getJSONObject("doc").getJSONArray("blocks").getJSONObject(0).getString("text"))
        val withModel = json(StudioChatProtocol.chatSend("p1", "s1", "t1", "x", "step-5-preview"))
        assertEquals("step-5-preview", withModel.getJSONObject("payload").getJSONObject("chatSend").getString("model"))
        assertEquals("s1", withModel.getString("sessionId"))
    }

    @Test
    fun `interrupt 与 ping 帧`() {
        val interrupt = json(StudioChatProtocol.interrupt("p1", "s1"))
        assertEquals("chat.interrupt", interrupt.getString("type"))
        assertEquals("s1", interrupt.getString("sessionId"))
        assertEquals("ping", json(StudioChatProtocol.ping()).getString("type"))
    }

    @Test
    fun `累积器 ack 更新 turnId 并去重按会话序号过滤外来 turn`() {
        val acc = StudioTurnAccumulator("t1")
        assertFalse(acc.accept(json("""{"type":"ack","turnId":"t2"}""")))
        assertEquals("t2", acc.currentTurnId)
        val append = """{"type":"message.append","turnId":"t2","sessionId":"s","seq":1,"payload":{"messageAppend":{"kind":"text","delta":"你"}}}"""
        assertFalse(acc.accept(json(append)))
        assertFalse(acc.accept(json(append)))
        assertFalse(acc.accept(json("""{"type":"message.append","turnId":"t9","sessionId":"s","seq":2,"payload":{"messageAppend":{"kind":"text","delta":"X"}}}""")))
        assertFalse(acc.accept(json("""{"type":"message.append","turnId":"t2","sessionId":"s","seq":2,"payload":{"messageAppend":{"kind":"text","delta":"好"}}}""")))
        assertTrue(acc.accept(json("""{"type":"turn.completed","turnId":"t2"}""")))
        val result = acc.result()
        assertEquals("你好", result.text)
        assertEquals("s", result.sessionId)
        assertTrue(result.tokensReported.not())
        assertEquals("t2", result.turnId)
    }

    @Test
    fun `累积器 context update 只认带数值的 totalTokens 并算上下文水位`() {
        val acc = StudioTurnAccumulator("t1")
        assertFalse(acc.accept(json("""{"type":"context.update","payload":{"contextUpdate":{"percentage":96}}}""")))
        assertFalse(acc.tokensReported)
        assertTrue(acc.ctxFull)
        val acc2 = StudioTurnAccumulator("t1")
        assertFalse(acc2.accept(json("""{"type":"context.update","payload":{"contextUpdate":{"totalTokens":9,"maxTokens":10,"percentage":10}}}""")))
        assertTrue(acc2.tokensReported)
        assertEquals(9, acc2.totalTokens)
        assertFalse(acc2.ctxFull)
        assertFalse(acc2.accept(json("""{"type":"context.update","payload":{"contextUpdate":{"totalTokens":10,"maxTokens":10}}}""")))
        assertTrue(acc2.ctxFull)
    }

    @Test
    fun `累积器终态帧 turn failed 与 banned`() {
        val failed = StudioTurnAccumulator("t1")
        assertTrue(failed.accept(json("""{"type":"turn.failed","turnId":"t1","payload":{"turnFailed":{"reason":"boom"}}}""")))
        assertEquals("boom", failed.failed)
        val foreign = StudioTurnAccumulator("t1")
        assertFalse(foreign.accept(json("""{"type":"turn.failed","turnId":"t9","payload":{"turnFailed":{"reason":"x"}}}""")))
        assertEquals(null, foreign.failed)
        val banned = StudioTurnAccumulator("t1")
        assertTrue(banned.accept(json("""{"type":"user.banned"}""")))
        assertEquals("该 Step Studio 账号已被封禁", banned.failed)
    }
}
