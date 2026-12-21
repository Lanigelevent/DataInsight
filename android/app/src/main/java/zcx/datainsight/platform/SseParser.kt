package zcx.datainsight.platform

/**
 * 一个 SSE 事件：类型（`event:` 字段，缺省 `message`）与拼接后的数据（`data:` 字段）。
 *
 * 只装字符串，不解析 JSON——解析留给调用方决定失败时怎么交代。
 */
data class SseEvent(val type: String, val data: String)

/**
 * SSE 行解析器（D5-T-202：从 [EngineClient.stream] 里拆出来的纯状态机）。
 *
 * 为什么单独成类：原来「读行 → 判空行 → 拼 data → 分发」四层嵌套挤在一个函数里，
 * 既过不了 detekt 的嵌套门，也只能在真起一个 HTTP 服务端时才能验证。拆成
 * 「喂一行、出一个事件」之后，整段协议判定都能在 JVM 里逐行对账。
 *
 * 口径与引擎侧 `/exec/stream` 一致：
 *   · 空行是事件边界，交出一个事件并清空暂存；
 *   · `event:` 设置类型，缺省 `message`；
 *   · `data:` 追加数据（多行直接相连，与改造前逐字相同——引擎每条事件只写一行 JSON）；
 *   · `:` 注释与其他字段忽略；
 *   · 流没有以空行收尾时，由 [flush] 交出最后一个事件。
 */
class SseParser {
    private var eventType = "message"
    private val data = StringBuilder()

    /** 喂一行。命中事件边界且暂存非空时返回该事件，其余情况返回 null。 */
    fun feed(line: String): SseEvent? = when {
        line.isBlank() -> flush()
        line.startsWith("event:") -> {
            eventType = line.removePrefix("event:").trim()
            null
        }
        line.startsWith("data:") -> {
            data.append(line.removePrefix("data:").trim())
            null
        }
        else -> null
    }

    /** 交出暂存的事件（流结束时的收尾）。没有暂存数据时返回 null，不制造空事件。 */
    fun flush(): SseEvent? {
        if (data.isEmpty()) return null
        val event = SseEvent(eventType, data.toString())
        eventType = "message"
        data.setLength(0)
        return event
    }
}
