package zcx.datainsight.platform.studio

import java.io.File
import java.net.InetSocketAddress
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import zcx.datainsight.platform.agent.LoopbackServer

class StudioChatClientTest {
    private lateinit var dir: File
    private lateinit var env: StudioEnv
    private lateinit var store: StudioSessionStore
    private lateinit var server: LoopbackServer
    private lateinit var transport: StudioTransport
    private lateinit var chat: FakeChatTransport
    private var posts = 0
    private val deletes = mutableListOf<String>()
    @Volatile private var nextStatus = 200
    @Volatile private var nextText: String? = null

    private class FakeChatTransport : StudioChatTransport {
        val plans = mutableListOf<StudioTurnPlan>()
        var cancelCalls = 0
        override fun turn(plan: StudioTurnPlan, onText: ((String) -> Unit)?): StudioTurnResult {
            plans += plan
            onText?.invoke("片")
            return StudioTurnResult("你好", "想到", 7, true, false, "s1", "t1")
        }

        override fun cancelActive() { cancelCalls++ }
    }

    @Before
    fun setUp() {
        dir = Files.createTempDirectory("studio-chat-test").toFile()
        server = LoopbackServer.create(InetSocketAddress("127.0.0.1", 0), 8)
        server.createContext("/") { ex ->
            when {
                ex.method == "POST" && ex.path == "/api/projects" -> {
                    posts += 1
                    ex.requestBody.close()
                    val status = nextStatus
                    val text = nextText ?: """{"project":{"id":"p$posts"}}"""
                    val bytes = text.toByteArray(Charsets.UTF_8)
                    ex.sendResponseHeaders(status, bytes.size.toLong())
                    ex.responseBody.write(bytes)
                }
                ex.method == "DELETE" -> {
                    deletes += ex.path
                    val bytes = "{}".toByteArray(Charsets.UTF_8)
                    ex.sendResponseHeaders(200, bytes.size.toLong())
                    ex.responseBody.write(bytes)
                }
                else -> ex.sendResponseHeaders(404, -1)
            }
        }
        server.start()
        env = StudioEnv(
            apiBase = "http://127.0.0.1:${server.address.port}",
            sessionPath = File(dir, "session.json").absolutePath,
            configPath = File(dir, "config.json").absolutePath,
            timeoutMs = 1_000,
        )
        store = StudioSessionStore(env)
        transport = StudioTransport(env)
        chat = FakeChatTransport()
    }

    @After
    fun tearDown() {
        server.stop(0)
        dir.deleteRecursively()
    }

    private fun client() = StudioChatClient(env, store, transport, chat)

    @Test
    fun `没有登录态时不发任何请求也不调用回合`() {
        val client = client()
        assertEquals("", client.sessionCookie())
        val error = runCatching { client.chatTurn("auto", "分析数据", null) }.exceptionOrNull()
        assertTrue(error is StudioChatException)
        assertTrue(error!!.message.orEmpty().contains("登录态已失效"))
        assertEquals(0, posts)
        assertTrue(chat.plans.isEmpty())
    }

    @Test
    fun `建项目后同提示缓存复用并带会话 cookie 转交回合`() {
        store.writeSession("sid=abc", "paste", true)
        val client = client()
        assertEquals("sid=abc", client.sessionCookie())
        val deltas = mutableListOf<String>()
        val result = client.chatTurn("auto", "分析数据", null)
        assertEquals("你好", result.text)
        assertEquals("s1", result.sessionId)
        assertEquals(1, posts)
        assertEquals(1, chat.plans.size)
        val plan = chat.plans.single()
        assertEquals("p1", plan.projectId)
        assertEquals("auto", plan.model)
        assertEquals("分析数据", plan.text)
        assertEquals("sid=abc", plan.cookie)
        assertEquals(null, plan.sessionId)

        client.chatTurn("auto", "分析数据") { deltas += it }
        assertEquals("同提示应命中项目缓存", 1, posts)
        assertEquals(2, chat.plans.size)
        assertEquals(listOf("片"), deltas)
        client.cancelActive()
        assertEquals(1, chat.cancelCalls)
    }

    @Test
    fun `项目缓存超上限会淘汰最旧项目并发 DELETE`() {
        store.writeSession("sid=abc", "paste", true)
        val client = client()
        repeat(StudioChatProtocol.MAX_PROJECTS + 1) { index ->
            client.chatTurn("auto", "分析第 $index 批数据", null)
        }
        assertEquals(StudioChatProtocol.MAX_PROJECTS + 1, posts)
        assertEquals(listOf("/api/projects/p1"), deletes)
        assertEquals("p${StudioChatProtocol.MAX_PROJECTS + 1}", chat.plans.last().projectId)
    }

    @Test
    fun `创建项目失败按 HTTP 状态与响应形状分档`() {
        store.writeSession("sid=abc", "paste", true)
        val client = client()
        val cases = listOf(
            Triple(401, "{}", "登录已过期（HTTP 401）"),
            Triple(403, "{}", "登录已过期（HTTP 403）"),
            Triple(500, "{}", "Step Studio 返回 HTTP 500"),
            Triple(200, "not-json", "响应不是 JSON"),
            Triple(200, "{}", "响应里没有项目编号"),
        )
        for ((index, item) in cases.withIndex()) {
            val (status, body, expected) = item
            nextStatus = status
            nextText = body
            val error = runCatching { client.chatTurn("auto", "失败用例 $index", null) }.exceptionOrNull()
            assertTrue(error is StudioChatException)
            assertTrue("期望含「$expected」，实际：${error!!.message}", error.message.orEmpty().contains(expected))
        }
        nextStatus = 200
        nextText = """{"id":"direct-id"}"""
        client.chatTurn("auto", "直接返回 id", null)
        assertEquals("direct-id", chat.plans.last().projectId)
    }

    @Test
    fun `连不上站点时给出可读的失败原因`() {
        store.writeSession("sid=abc", "paste", true)
        val unused = LoopbackServer.create(InetSocketAddress("127.0.0.1", 0), 1)
        val deadPort = unused.address.port
        unused.stop(0)
        val deadEnv = StudioEnv(
            apiBase = "http://127.0.0.1:$deadPort",
            sessionPath = env.sessionPath,
            configPath = env.configPath,
            timeoutMs = 1_000,
        )
        val deadClient = StudioChatClient(deadEnv, StudioSessionStore(deadEnv), StudioTransport(deadEnv), chat)
        val error = runCatching { deadClient.chatTurn("auto", "连不上", null) }.exceptionOrNull()
        assertTrue(error is StudioChatException)
        assertTrue(error!!.message.orEmpty().contains("连不上 Step Studio（创建项目失败）"))
    }
}
