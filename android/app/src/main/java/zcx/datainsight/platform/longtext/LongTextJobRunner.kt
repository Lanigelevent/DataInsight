package zcx.datainsight.platform.longtext

/** 单块/汇总的摘要客户端；真模型接入口另按轮授权接线，本轮只验作业结构。 */
fun interface LongTextClient {
    suspend fun summarize(text: String): String
}

/**
 * 一次作业的产出：**用了哪些块、缺哪些块、是否是部分结果**都说清楚；
 * 不静默截断，也不把"没算"说成"算过"。
 */
data class LongTextOutcome(
    val summary: String?,
    val usedBlocks: List<Int>,
    val missingBlocks: List<Int>,
    val partial: Boolean,
    val stoppedReason: String?,
)

/**
 * S4-D 骨架：逐块小结 → 落盘进度 → 汇总。重启后从 `LongTextJob.done` 接着跑。
 * 取消/异常都落盘并返回部分结果；汇总调用与逐块调用隔开，便于事后审计块覆盖。
 */
class LongTextJobRunner(
    private val store: LongTextJobStore?,
    private val client: LongTextClient,
) {

    suspend fun run(
        job: LongTextJob,
        blocks: List<TextBlock>,
        cancel: () -> Boolean = { false },
    ): LongTextOutcome {
        if (blocks.isEmpty()) {
            return LongTextOutcome(null, emptyList(), emptyList(), partial = false, stoppedReason = "没有可总结的文本")
        }
        require(blocks.size == job.totalBlocks) { "块数与作业不符：${blocks.size} != ${job.totalBlocks}" }
        var current = job
        for (block in blocks) {
            if (current.done.any { it.index == block.index }) continue
            if (cancel()) {
                current = current.copy(partial = true, lastError = "已停止")
                store?.save(current)
                return outcome(current)
            }
            val summary = try {
                client.summarize(block.text)
            } catch (e: Exception) {
                current = current.copy(partial = true, lastError = "第 ${block.index + 1} 块失败：${e.message ?: e.javaClass.simpleName}")
                store?.save(current)
                return outcome(current)
            }
            current = current.copy(done = (current.done + BlockSummary(block.index, summary)).sortedBy { it.index })
            store?.save(current)
        }
        if (cancel()) {
            current = current.copy(partial = true, lastError = "已停止（汇总前）")
            store?.save(current)
            return outcome(current)
        }
        val joined = current.done.sortedBy { it.index }.joinToString("\n") { it.text }
        val final = try {
            client.summarize(joined)
        } catch (e: Exception) {
            current = current.copy(partial = true, lastError = "汇总失败：${e.message ?: e.javaClass.simpleName}")
            store?.save(current)
            return outcome(current)
        }
        if (final.isBlank()) {
            current = current.copy(partial = true, lastError = "汇总为空")
            store?.save(current)
            return outcome(current)
        }
        current = current.copy(partial = false, lastError = null)
        store?.save(current)
        return LongTextOutcome(final, current.done.map { it.index }, emptyList(), partial = false, stoppedReason = null)
    }

    private fun outcome(job: LongTextJob): LongTextOutcome = LongTextOutcome(
        summary = null,
        usedBlocks = job.done.map { it.index },
        missingBlocks = job.missing(),
        partial = true,
        stoppedReason = job.lastError,
    )
}
