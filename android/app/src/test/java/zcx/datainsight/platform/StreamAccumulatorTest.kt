package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 流式累计器的判据（D5-T-206 / T-FLOW-1）。
 *
 * 这里钉的是**四种帧形态**：接上、重复、重叠冲突、跳号。真实网络里前两种很常见
 * （代理重试、同块重发），后两种才说明"屏幕上的字缺了"——把它们混成一种，
 * 要么把正常重试报成故障，要么把缺字洗成正常。
 */
class StreamAccumulatorTest {

    @Test
    fun `顺序帧拼出原文`() {
        val acc = StreamAccumulator()
        assertEquals("ab", acc.onChunk("ab", 0, null))
        assertEquals("abcd", acc.onChunk("cd", 2, null))
        assertEquals(4, acc.received)
        assertFalse(acc.damaged)
    }

    @Test
    fun `preview 优先于原文`() {
        val acc = StreamAccumulator()
        // 引擎对累计原文修过：未闭合的粗体被补上 `**`。
        assertEquals("**粗体**", acc.onChunk("**粗体", 0, "**粗体**"))
        assertEquals("**粗体**", acc.text)
        assertEquals(4, acc.received)
    }

    @Test
    fun `重复帧不算损伤`() {
        val acc = StreamAccumulator()
        acc.onChunk("abc", 0, null)
        // 同一块原样重发：offset 落在已收文本里、内容逐字相同 ⇒ 网络重试，不是丢字。
        assertEquals("abc", acc.onChunk("abc", 0, null))
        assertFalse(acc.damaged)
        assertEquals(3, acc.received)
    }

    @Test
    fun `重叠但内容不同必须留损伤标记`() {
        val acc = StreamAccumulator()
        acc.onChunk("abc", 0, null)
        // 同一位置来了不同的字：不能靠"再拼一遍"蒙混，也不能静默替换。
        acc.onChunk("xyz", 1, null)
        assertTrue(acc.damaged)
        assertEquals("abc", acc.text)
        assertEquals(3, acc.received)
    }

    @Test
    fun `跳号必须留损伤标记`() {
        val acc = StreamAccumulator()
        acc.onChunk("ab", 0, null)
        // offset=4 ⇒ 中间少了两个字符。接上这一段，但必须说"这条流缺过字"。
        acc.onChunk("ef", 4, null)
        assertTrue(acc.damaged)
        assertEquals("abef", acc.text)
    }

    @Test
    fun `空块不改变任何东西`() {
        val acc = StreamAccumulator()
        acc.onChunk("a", 0, null)
        acc.onChunk("", 1, null)
        assertEquals("a", acc.text)
        assertFalse(acc.damaged)
        assertEquals(1, acc.received)
    }

    @Test
    fun `没有 preview 时退回累计原文`() {
        val acc = StreamAccumulator()
        acc.onChunk("ab", 0, null)
        assertEquals("ab", acc.text)
        // 中途有了 preview ⇒ 从此以它为准（引擎修过的文本才是可渲染的那份）。
        acc.onChunk("cd", 2, "ab|cd")
        assertEquals("ab|cd", acc.text)
    }
}
