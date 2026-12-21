package zcx.datainsight.platform.studio

import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** B3：OkHttp 5.x 的真实 WS 环回——握手、发帧、收帧、终态，不再只靠假端口证明协议。 */
class OkHttpStudioChatTransportWsTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.close()
    }

    @Test
    fun `真实 WS 环回：project_switch 后收 chat_send 并回 terminal 帧`() {
        val sent = AtomicReference("")
        val serverListener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = Unit
            override fun onMessage(webSocket: WebSocket, text: String) {
                if (!text.contains("\"type\":\"chat.send\"")) return
                sent.set(text)
                val turnId = Regex("\"turnId\":\"([^\"]+)\"").find(text)?.groupValues?.get(1).orEmpty()
                webSocket.send("""{"type":"ack","turnId":"$turnId","sessionId":"s1"}""")
                webSocket.send(
                    """{"type":"message.append","turnId":"$turnId","sessionId":"s1","seq":1,"payload":{"messageAppend":{"kind":"text","delta":"你好"}}}""",
                )
                webSocket.send("""{"type":"turn.completed","turnId":"$turnId","sessionId":"s1"}""")
                webSocket.close(1000, "done")
            }
        }
        server.enqueue(MockResponse.Builder().webSocketUpgrade(serverListener).build())
        val transport = OkHttpStudioChatTransport(
            wsUrl = server.url("/ws").toString(),
            origin = "https://example.test",
            timing = StudioChatTiming(ackMs = 10, idleMs = 8_000, turnMs = 8_000, pingMs = 60_000),
        )
        val deltas = CopyOnWriteArrayList<String>()
        val result = transport.turn(
            StudioTurnPlan(projectId = "p1", model = "auto", text = "分析", sessionId = null, cookie = "sid=abc"),
        ) { deltas += it }

        assertTrue("没有收到 chat.send：${sent.get()}", sent.get().contains("\"projectId\":\"p1\""))
        assertEquals(listOf("你好"), deltas.toList())
        assertEquals("你好", result.text)
        assertEquals("s1", result.sessionId)
        val handshake = server.takeRequest()
        assertEquals("sid=abc", handshake.headers["Cookie"])
        assertEquals("https://example.test", handshake.headers["Origin"])
    }
}