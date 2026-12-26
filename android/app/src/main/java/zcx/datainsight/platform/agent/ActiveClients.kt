package zcx.datainsight.platform.agent

import java.util.concurrent.ConcurrentHashMap

/**
 * 在途模型调用的停止槽位：按工作流分槽登记，停止键只取消自己那一槽。
 * 旧实现是单指针：并发时后登记的会覆盖前者，按「停止分析」可能掐到文本总结/追问。
 */
class ActiveClients {
    enum class Slot { ANALYSIS, FOLLOWUP, TEXT_SUMMARY, TEXT_FOLLOWUP }

    private val slots = ConcurrentHashMap<Slot, CancellableLlmClient>()

    fun register(slot: Slot, client: CancellableLlmClient?) {
        if (client != null) slots[slot] = client
    }

    /** 只清自己登记的那一枚：若同一槽位已被新客户端替换，不误清新的。 */
    fun clear(slot: Slot, client: CancellableLlmClient?) {
        if (client != null) slots.remove(slot, client)
    }

    fun cancel(slot: Slot) {
        slots.remove(slot)?.cancelActive()
    }

    fun current(slot: Slot): CancellableLlmClient? = slots[slot]
}
