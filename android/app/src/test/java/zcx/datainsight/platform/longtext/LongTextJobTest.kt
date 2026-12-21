package zcx.datainsight.platform.longtext

import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** S4-D：分块不丢字、断点续跑、取消给部分结果并说清缺哪些块。 */
class LongTextJobTest {

    private lateinit var dir: File

    @Before
    fun setUp() {
        dir = kotlin.io.path.createTempDirectory("di-longtext-").toFile()
    }

    @After
    fun tearDown() {
        dir.deleteRecursively()
    }

    private fun text(blocks: Int = 3): String = buildString {
        repeat(blocks) { i -> append("第${i}段。").append("内容".repeat(10)) }
    }

    @Test
    fun `分块拼接逐字等于原文`() {
        val src = text(5)
        val blocks = LongTextChunker.split(src, blockChars = 10)
        assertEquals(src, blocks.joinToString("") { it.text })
        assertTrue(blocks.zipWithNext().all { (a, b) -> a.end == b.start })
    }

    @Test
    fun `已完成块不再重复调用，续跑只补缺块`() = runBlocking {
        val src = text(2)
        val blocks = LongTextChunker.split(src, blockChars = src.length / 2 + 1)
        require(blocks.size == 2)
        val store = LongTextJobStore(dir)
        store.save(LongTextJob("job1", blocks.size, done = listOf(BlockSummary(0, "块0小结")), partial = true))
        val called = mutableListOf<String>()
        val fake = LongTextClient { t -> called += t; "小结:${t.take(4)}" }
        val outcome = LongTextJobRunner(store, fake).run(store.load("job1")!!, blocks)
        assertEquals(listOf(0, 1), outcome.usedBlocks)
        assertTrue(outcome.missingBlocks.isEmpty())
        assertTrue(called.none { it.startsWith(blocks[0].text.take(4)) })
        assertTrue(outcome.summary!!.contains("小结"))
    }

    @Test
    fun `中途取消返回部分结果与缺失块，并落盘原因`() = runBlocking {
        val src = text(3)
        val blocks = LongTextChunker.split(src, blockChars = src.length / 3 + 2)
        val store = LongTextJobStore(dir)
        var n = 0
        val fake = LongTextClient { t -> n += 1; "s$n:${t.take(2)}" }
        val outcome = LongTextJobRunner(store, fake).run(LongTextJob("job2", blocks.size), blocks, cancel = { n >= 1 })
        assertTrue(outcome.partial)
        assertNull(outcome.summary)
        assertEquals(listOf(0), outcome.usedBlocks)
        assertEquals((1 until blocks.size).toList(), outcome.missingBlocks)
        assertEquals("已停止", store.load("job2")!!.lastError)
    }

    @Test
    fun `空文本不假称总结过`() = runBlocking {
        val outcome = LongTextJobRunner(null, LongTextClient { "不该被调用" }).run(LongTextJob("j", 0), emptyList())
        assertNull(outcome.summary)
        assertTrue(outcome.stoppedReason == "没有可总结的文本")
    }
}