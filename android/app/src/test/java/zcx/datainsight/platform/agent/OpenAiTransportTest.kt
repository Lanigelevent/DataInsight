package zcx.datainsight.platform.agent

import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

/** 只访问本测试自起回环 HTTP 桩；不用真实 Key、不碰手机、不调用真实模型。 */
class OpenAiTransportTest {
    private val sampleKey = "test-only-key"
    private data class UsageCall(
        val model: String,
        val tokens: Int?,
        val ok: Boolean,
        val code: String?,
        val startedAt: Long,
        val finishedAt: Long,
    )

    private fun server() = LoopbackServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private fun client(s: LoopbackServer) = OpenAiCompatLlmClient(ModelEndpoint("http://127.0.0.1:${s.address.port}/v1", "m", sampleKey))
    private fun jsonReply(content: String) = JSONObject().put("choices", org.json.JSONArray().put(
        JSONObject().put("message", JSONObject().put("content", content)).put("finish_reason", "stop"),
    )).toString()

    @Test
    fun `地址只允许https或回环且拒绝隐藏凭据`() {
        assertEquals("/v1/chat/completions", ModelUrl.chatUrl("https://example.invalid/v1/").encodedPath)
        assertEquals("/v1/chat/completions", ModelUrl.chatUrl("https://example.invalid/v1/chat/completions").encodedPath)
        assertEquals("/v1/chat/completions", ModelUrl.chatUrl("https://example.invalid/v1/models").encodedPath)
        for (bad in listOf("http://192.0.2.1/v1", "https://u:pw@example.invalid/v1", "https://example.invalid/v1?key=x")) {
            val error = runCatching { ModelUrl.chatUrl(bad) }.exceptionOrNull()
            assertTrue(error is LlmTransportException)
            assertFalse(error!!.message.orEmpty().contains("pw"))
        }
    }

    @Test
    fun `非流式请求回环实跑且保留空白缺用量不编零`() {
        val s = server()
        val sent = AtomicReference<JSONObject>()
        s.createContext("/v1/chat/completions") { ex ->
            sent.set(JSONObject(ex.requestBody.bufferedReader().readText()))
            assertEquals("Bearer $sampleKey", ex.requestHeaders.getFirst("Authorization"))
            val body = jsonReply(" hi \n ").toByteArray()
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        s.start()
        try {
            val c = client(s)
            val out = c.chat("default", listOf("user" to "question"), 0.2, 100)
            assertEquals(" hi \n ", out.text)
            assertFalse(sent.get().getBoolean("stream"))
            assertEquals("m", sent.get().getString("model"))
            assertNull(c.lastTokenUsage)
        } finally { s.stop(0) }
    }

    @Test
    fun `成功回合落一次用量且服务商token原样保留`() {
        val s = server()
        s.createContext("/v1/chat/completions") { ex ->
            val body = JSONObject()
                .put("choices", org.json.JSONArray().put(
                    JSONObject().put("message", JSONObject().put("content", "ok")).put("finish_reason", "stop"),
                ))
                .put("usage", JSONObject().put("total_tokens", 32))
                .toString().toByteArray()
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        s.start()
        try {
            val usage = mutableListOf<UsageCall>()
            val c = OpenAiCompatLlmClient(
                ModelEndpoint("http://127.0.0.1:${s.address.port}/v1", "m", sampleKey),
                onUsage = { model, tokens, ok, code, start, end ->
                    usage += UsageCall(model, tokens, ok, code, start, end)
                },
            )
            assertEquals("ok", c.chat("m", listOf("user" to "hi"), 0.0, 8).text)
            assertEquals(1, usage.size)
            assertEquals("m", usage.single().model)
            assertEquals(32, usage.single().tokens)
            assertTrue(usage.single().ok)
            assertNull(usage.single().code)
            assertTrue(usage.single().finishedAt >= usage.single().startedAt)
        } finally { s.stop(0) }
    }

    @Test
    fun `失败回合也落账且没报token不写零`() {
        val s = server()
        s.createContext("/v1/chat/completions") { ex ->
            ex.sendResponseHeaders(401, -1)
            ex.close()
        }
        s.start()
        try {
            val usage = mutableListOf<UsageCall>()
            val c = OpenAiCompatLlmClient(
                ModelEndpoint("http://127.0.0.1:${s.address.port}/v1", "m", sampleKey),
                onUsage = { model, tokens, ok, code, start, end ->
                    usage += UsageCall(model, tokens, ok, code, start, end)
                },
            )
            assertTrue(runCatching { c.chat("m", emptyList(), 0.0, 8) }.exceptionOrNull() is LlmTransportException)
            assertEquals(1, usage.size)
            assertEquals("m", usage.single().model)
            assertNull(usage.single().tokens)
            assertFalse(usage.single().ok)
            assertEquals("model_unavailable", usage.single().code)
            assertTrue(usage.single().finishedAt >= usage.single().startedAt)
        } finally { s.stop(0) }
    }

    @Test
    fun `空Key的本机服务不发Authorization头`() {
        val s = server()
        val auth = AtomicReference<String?>()
        s.createContext("/v1/chat/completions") { ex ->
            auth.set(ex.requestHeaders.getFirst("Authorization"))
            val body = jsonReply("ok").toByteArray()
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        s.start()
        try {
            val c = OpenAiCompatLlmClient(ModelEndpoint("http://127.0.0.1:${s.address.port}/v1", "m", ""))
            assertEquals("ok", c.chat("m", listOf("user" to "hi"), 0.0, 8).text)
            assertEquals(null, auth.get())
        } finally { s.stop(0) }
    }

    @Test
    fun `重定向不跟随不把Key送第二主机`() {
        val s = server()
        val trap = server()
        val hits = AtomicInteger()
        trap.createContext("/") { ex -> hits.incrementAndGet(); ex.sendResponseHeaders(204, -1); ex.close() }
        s.createContext("/v1/chat/completions") { ex ->
            ex.responseHeaders.add("Location", "http://127.0.0.1:${trap.address.port}/trap")
            ex.sendResponseHeaders(307, -1)
            ex.close()
        }
        s.start(); trap.start()
        try {
            val error = runCatching { client(s).chat("m", emptyList(), 0.2, 100) }.exceptionOrNull()
            assertTrue(error is LlmTransportException)
            assertEquals(0, hits.get())
        } finally { s.stop(0); trap.stop(0) }
    }

    @Test
    fun `流式正文等于回调拼接且有结束帧才完整`() {
        val delta = listOf(" ", "中", "文\n", "尾 ")
        val s = server()
        s.createContext("/v1/chat/completions") { ex ->
            val chunks = delta.joinToString("") { part ->
                val data = JSONObject().put("choices", org.json.JSONArray().put(JSONObject().put("delta", JSONObject().put("content", part))))
                "data: $data\n\n"
            }
            val body = (chunks + "data: [DONE]\n\n").toByteArray(Charsets.UTF_8)
            ex.responseHeaders.set("Content-Type", "text/event-stream")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        s.start()
        try {
            val seen = mutableListOf<String>()
            val result = client(s).streamChat("m", emptyList(), 0.2, 100, seen::add)
            assertEquals(delta.joinToString(""), result.text)
            assertEquals(result.text, seen.joinToString(""))
            assertFalse(result.truncated)
        } finally { s.stop(0) }
    }

    @Test
    fun `流式请求收到JSON回执时回退为一次完整增量`() {
        val s = server()
        s.createContext("/v1/chat/completions") { ex ->
            val body = jsonReply("完整回执").toByteArray()
            ex.responseHeaders.set("Content-Type", "application/json")
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        s.start()
        try {
            val seen = mutableListOf<String>()
            val result = client(s).streamChat("m", emptyList(), 0.0, 8, seen::add)
            assertEquals("完整回执", result.text)
            assertEquals(listOf("完整回执"), seen)
            assertFalse(result.truncated)
        } finally { s.stop(0) }
    }

    @Test
    fun `消息content兼容文本分片数组`() {
        val body = """{"choices":[{"message":{"content":[{"type":"text","text":"你"},{"type":"text","text":"好"}]},"finish_reason":"stop"}]}"""
        assertEquals("你好", OpenAiCompatLlmClient.parseChatResult(body).text)
    }

    @Test
    fun `只有partial没有结束帧必须标截断`() {
        val stream = OpenAiStream({})
        stream.accept("{\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}")
        assertTrue(stream.result().truncated)
        assertTrue(runCatching { OpenAiStream({}).result() }.exceptionOrNull() is LlmTransportException)
    }

    @Test
    fun `非流式回执保留reasoning_content且不混入正文`() {
        val body = """{"choices":[{"message":{"content":"ok","reasoning_content":"先核对数字"},"finish_reason":"stop"}],"usage":{"total_tokens":42}}"""
        val reply = OpenAiWire.reply(body)
        assertEquals("ok", reply.text)
        assertEquals("先核对数字", reply.reasoning)
        assertEquals(42, reply.tokens)
    }

    @Test
    fun `流式回执保留reasoning增量`() {
        val reasoning = mutableListOf<String>()
        val content = mutableListOf<String>()
        val stream = OpenAiStream(content::add, reasoning::add)
        stream.accept("""{"choices":[{"delta":{"reasoning_content":"先"}}]}""")
        stream.accept("""{"choices":[{"delta":{"reasoning_content":"想"}}]}""")
        stream.accept("""{"choices":[{"delta":{"content":"答"}}]}""")
        stream.accept("[DONE]")
        assertEquals("先想", stream.result().reasoning)
        assertEquals("答", stream.result().text)
        assertEquals(listOf("先", "想"), reasoning)
        assertEquals(listOf("答"), content)
    }

    @Test
    fun `预算阶梯重试把首轮tokens计入总用量且只落一次台账`() {
        OpenAiCompatLlmClient.resetBudgetLearningForTest()
        val s = server()
        val maxTokens = mutableListOf<Int>()
        val calls = AtomicInteger()
        s.createContext("/v1/chat/completions") { ex ->
            val body = JSONObject(ex.requestBody.bufferedReader().readText())
            maxTokens += body.getInt("max_tokens")
            if (calls.incrementAndGet() == 1) {
                val empty = """{"choices":[{"message":{"reasoning_content":"想太多"},"finish_reason":"length"}],"usage":{"total_tokens":100}}"""
                val bytes = empty.toByteArray()
                ex.sendResponseHeaders(200, bytes.size.toLong())
                ex.responseBody.use { it.write(bytes) }
            } else {
                val ok = """{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}],"usage":{"total_tokens":20}}"""
                val bytes = ok.toByteArray()
                ex.sendResponseHeaders(200, bytes.size.toLong())
                ex.responseBody.use { it.write(bytes) }
            }
        }
        s.start()
        try {
            val usage = mutableListOf<UsageCall>()
            val c = OpenAiCompatLlmClient(
                ModelEndpoint("http://127.0.0.1:${s.address.port}/v1", "budget-test-model", sampleKey),
                onUsage = { model, tokens, ok, code, start, end ->
                    usage += UsageCall(model, tokens, ok, code, start, end)
                },
            )
            val result = c.chat("budget-test-model", listOf("user" to "hi"), 0.0, 4096)
            assertEquals("ok", result.text)
            assertEquals(120, result.totalTokens)
            assertEquals(listOf(4096, 16384), maxTokens)
            assertEquals(1, usage.size)
            assertEquals(120, usage.single().tokens)
            assertEquals(16384, OpenAiCompatLlmClient.learnedBudgetFor("budget-test-model"))
        } finally {
            OpenAiCompatLlmClient.resetBudgetLearningForTest()
            s.stop(0)
        }
    }

    @Test
    fun `推理模型首轮直接给足预算避免隐藏重试与重复提示词`() {
        OpenAiCompatLlmClient.resetBudgetLearningForTest()
        assertEquals(32768, OpenAiCompatLlmClient.budgetHintFor("subq-savant-1.4-free"))
        assertEquals(32768, OpenAiCompatLlmClient.budgetHintFor("hy4-flash"))
        assertEquals(0, OpenAiCompatLlmClient.budgetHintFor("iceman-contributor-free"))
        val s = server()
        val maxTokens = mutableListOf<Int>()
        val hits = AtomicInteger()
        s.createContext("/v1/chat/completions") { ex ->
            hits.incrementAndGet()
            maxTokens += JSONObject(ex.requestBody.bufferedReader().readText()).getInt("max_tokens")
            val body = """{"choices":[{"message":{"content":null,"reasoning_content":"仍在推理"},"finish_reason":"length"}],"usage":{"total_tokens":300}}"""
                .toByteArray()
            ex.sendResponseHeaders(200, body.size.toLong())
            ex.responseBody.use { it.write(body) }
        }
        s.start()
        try {
            val c = client(s)
            val result = c.chat("subq-savant-1.4-free", listOf("user" to "长材料要点"), 0.0, 4096)
            assertEquals("", result.text)
            assertEquals(300, result.totalTokens)
            assertEquals(1, hits.get())
            assertEquals(listOf(32768), maxTokens)
        } finally {
            OpenAiCompatLlmClient.resetBudgetLearningForTest()
            s.stop(0)
        }
    }

    @Test
    fun `null用量不等于零且不合法用量不能被强转`() {
        for (raw in listOf("null", "-1", "1.5", "\"9\"")) {
            assertNull(OpenAiWire.tokenUsage(JSONObject("{\"usage\":{\"total_tokens\":$raw}}")))
        }
        assertEquals(0, OpenAiWire.tokenUsage(JSONObject("{\"usage\":{\"total_tokens\":0}}")))
    }

    @Test
    fun `并发请求互不抢占且都能收尾`() {
        val server = MockWebServer()
        val entered = CountDownLatch(2)
        val release = CountDownLatch(1)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                entered.countDown()
                check(release.await(5, TimeUnit.SECONDS))
                return MockResponse.Builder().code(200).body(jsonReply("ok")).build()
            }
        }
        server.start()
        val client = OpenAiCompatLlmClient(
            ModelEndpoint("http://127.0.0.1:${server.port}/v1", "m", sampleKey),
        )
        val errors = java.util.concurrent.CopyOnWriteArrayList<Throwable>()
        val first = Thread { runCatching { client.chat("m", listOf("user" to "a"), 0.0, 8) }.exceptionOrNull()?.let(errors::add) }
        val second = Thread { runCatching { client.chat("m", listOf("user" to "b"), 0.0, 8) }.exceptionOrNull()?.let(errors::add) }
        try {
            first.start(); second.start()
            assertTrue("两路请求没有同时进入运输层", entered.await(5, TimeUnit.SECONDS))
            release.countDown()
            first.join(5_000); second.join(5_000)
            assertFalse(first.isAlive || second.isAlive)
            assertTrue("并发调用被客户端抢占：$errors", errors.isEmpty())
            assertEquals(2, server.requestCount)
        } finally {
            release.countDown(); server.close(); first.join(5_000); second.join(5_000)
        }
    }

    @Test
    fun `单次调用硬超时——远端挂起不无限阻塞，超时以传输异常返回`() {
        val s = server()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        s.createContext("/v1/chat/completions") { ex ->
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            runCatching { ex.sendResponseHeaders(200, -1) }
            runCatching { ex.close() }
        }
        s.start()
        val c = OpenAiCompatLlmClient(
            ModelEndpoint("http://127.0.0.1:${s.address.port}/v1", "m", sampleKey),
            callTimeoutMs = 600,
        )
        val error = AtomicReference<Throwable>()
        val thread = Thread { runCatching { c.chat("m", emptyList(), 0.2, 100) }.exceptionOrNull()?.let(error::set) }
        try {
            thread.start()
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            thread.join(5_000)
            assertFalse("挂起调用必须被硬超时掐断", thread.isAlive)
            assertTrue(error.get() is LlmTransportException)
            assertTrue("超时原因要如实可辨：${error.get().message}", error.get().message.orEmpty().contains("超时"))
            assertFalse(error.get().message.orEmpty().contains(sampleKey))
        } finally {
            release.countDown()
            s.stop(0)
            thread.join(5_000)
        }
    }

    @Test
    fun `停止断开在途流且错误不带服务端原文`() {
        val s = server()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        s.createContext("/v1/chat/completions") { ex ->
            ex.sendResponseHeaders(200, 0)
            ex.responseBody.write("data: {\"choices\":[{\"delta\":{\"content\":\"x\"}}]}\n\n".toByteArray())
            ex.responseBody.flush()
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            ex.close()
        }
        s.start()
        val error = AtomicReference<Throwable>()
        val c = client(s)
        val thread = Thread { runCatching { c.streamChat("m", emptyList(), 0.2, 100) { } }.exceptionOrNull()?.let(error::set) }
        try {
            thread.start()
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            c.cancelActive()
            thread.join(5_000)
            assertFalse("停止必须真断开流", thread.isAlive)
            assertTrue(error.get() is LlmTransportException)
            assertTrue("主动停止应报取消而不是超时：${error.get().message}", error.get().message.orEmpty().contains("取消"))
            assertFalse(error.get().message.orEmpty().contains(sampleKey))
        } finally { release.countDown(); s.stop(0); thread.join(5_000) }
    }
}
