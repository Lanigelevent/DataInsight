package zcx.datainsight.platform.studio

import java.io.IOException

/** Studio 回合失败（消息已脱敏：不含 cookie）。 */
class StudioChatException(message: String) : IOException(message)

/** 一回合的入参；[cookie] 只在内存里交给 WS 握手，不落盘、不进日志。 */
data class StudioTurnPlan(
    val projectId: String,
    val model: String,
    val text: String,
    val sessionId: String?,
    val cookie: String,
)

/** WS 回合传输：阻塞式，调用方在 IO 线程执行；停止走 [cancelActive]。 */
interface StudioChatTransport {
    fun turn(plan: StudioTurnPlan, onText: ((String) -> Unit)?): StudioTurnResult
    fun cancelActive()
}

/** Studio 聊天端口：由 StudioChatClient 实现（HTTP 建项目 + WS 回合）；StudioLlmClient 只依赖这一形状。 */
interface StudioChatPort {
    fun chatTurn(model: String, text: String, onText: ((String) -> Unit)?): StudioTurnResult
    fun cancelActive()
}
