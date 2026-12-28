package zcx.datainsight.platform.studio

import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * Studio WS 回合的 OkHttp 实现（批 T-STUDIO-LLM-PROTO-1）。
 *
 * 只做传输与计时：帧语义（去重/过滤/终态）全在 [StudioTurnAccumulator]；
 * 时间口径照引擎：ACK 400ms 后发 `chat.send`、空闲 40s、回合 90s、每 25s 一发 `ping`。
 */
data class StudioChatTiming(
    val ackMs: Long = StudioChatProtocol.ACK_MS,
    val idleMs: Long = StudioChatProtocol.IDLE_MS,
    val turnMs: Long = StudioChatProtocol.TURN_MS,
    val pingMs: Long = StudioChatProtocol.PING_MS,
)

class OkHttpStudioChatTransport(
    private val wsUrl: String = StudioChatProtocol.WS_URL,
    private val origin: String = StudioProtocol.DEFAULT_API_BASE,
    private val userAgent: String = StudioProtocol.USER_AGENT,
    private val timing: StudioChatTiming = StudioChatTiming(),
) : StudioChatTransport {
    private val ackMs: Long = timing.ackMs
    private val idleMs: Long = timing.idleMs
    private val turnMs: Long = timing.turnMs
    private val pingMs: Long = timing.pingMs
    private val client = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .followRedirects(false)
        .retryOnConnectionFailure(false)
        .build()
    private val scheduler = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "studio-chat").apply { isDaemon = true }
    }
    private val active = AtomicReference<WebSocket?>(null)
    private val currentPlan = AtomicReference<StudioTurnPlan?>(null)
    @Volatile private var cancelled = false

    override fun turn(plan: StudioTurnPlan, onText: ((String) -> Unit)?): StudioTurnResult {
        cancelled = false
        currentPlan.set(plan)
        val turnId = "t_" + UUID.randomUUID().toString().replace("-", "").take(16)
        val acc = StudioTurnAccumulator(turnId, onText)
        val done = CountDownLatch(1)
        val failure = AtomicReference<String?>(null)
        val timers = CopyOnWriteArrayList<ScheduledFuture<*>>()
        val socketRef = AtomicReference<WebSocket?>(null)
        val idleTimer = AtomicReference<ScheduledFuture<*>?>(null)

        fun finishFailure(reason: String) {
            if (done.count == 0L) return
            if (!failure.compareAndSet(null, reason)) return
            done.countDown()
        }

        fun armIdle() {
            idleTimer.getAndSet(null)?.cancel(false)
            idleTimer.set(
                scheduler.schedule(
                    { finishFailure("Step Studio ${idleMs / 1000} 秒没有输出（回合空闲超时）") },
                    idleMs,
                    TimeUnit.MILLISECONDS,
                ),
            )
        }

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                socketRef.set(webSocket)
                webSocket.send(StudioChatProtocol.projectSwitch(plan.projectId))
                timers += scheduler.schedule({
                    if (done.count > 0L) {
                        webSocket.send(
                            StudioChatProtocol.chatSend(
                                plan.projectId, plan.sessionId, acc.currentTurnId, plan.text, plan.model,
                            ),
                        )
                        armIdle()
                    }
                }, ackMs, TimeUnit.MILLISECONDS)
                timers += scheduler.schedule(
                    { finishFailure("Step Studio 回合超时（${turnMs / 1000} 秒）") },
                    turnMs,
                    TimeUnit.MILLISECONDS,
                )
                timers += scheduler.scheduleWithFixedDelay({
                    if (done.count > 0L) runCatching { webSocket.send(StudioChatProtocol.ping()) }
                }, pingMs, pingMs, TimeUnit.MILLISECONDS)
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val frame = runCatching { JSONObject(text) }.getOrNull() ?: return
                val terminal = acc.accept(frame)
                if (terminal) {
                    val failed = acc.failed
                    if (failed != null) finishFailure(failed) else done.countDown()
                } else {
                    armIdle()
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                finishFailure(if (cancelled) "本回合已取消" else "Step Studio WebSocket 意外断开")
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                finishFailure(
                    if (cancelled) "本回合已取消" else "Step Studio 连接失败（${t.javaClass.simpleName}）",
                )
            }
        }

        val webSocket = client.newWebSocket(
            Request.Builder().url(wsUrl)
                .header("Cookie", plan.cookie)
                .header("Origin", origin)
                .header("User-Agent", userAgent)
                .build(),
            listener,
        )
        active.set(webSocket)
        try {
            if (!done.await(turnMs + 5_000, TimeUnit.MILLISECONDS)) {
                finishFailure("Step Studio 回合超时（${turnMs / 1000} 秒）")
            }
        } finally {
            idleTimer.getAndSet(null)?.cancel(false)
            timers.forEach { it.cancel(false) }
            runCatching { webSocket.close(1000, "done") }
            active.compareAndSet(webSocket, null)
            currentPlan.set(null)
        }
        val reason = failure.get()
        if (reason != null) throw StudioChatException(StudioCookie.redactSecrets(reason, plan.cookie))
        return acc.result()
    }

    override fun cancelActive() {
        cancelled = true
        val plan = currentPlan.get() ?: return
        active.get()?.let { ws ->
            runCatching { ws.send(StudioChatProtocol.interrupt(plan.projectId, plan.sessionId)) }
            runCatching { ws.close(1000, "cancelled") }
        }
        currentPlan.set(null)
    }
}
