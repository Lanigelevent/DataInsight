package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * SSE 行解析的判据（D5-T-202）。
 *
 * 这些判据以前只能靠"真起一个服务端再收流"来间接覆盖；拆出 [SseParser] 之后，
 * 协议边界（空行、注释、缺省类型、末尾没收口）都能逐行钉死。
 */
class SseParserTest {

    @Test
    fun `事件类型与数据按空行切成一个事件`() {
        val parser = SseParser()
        assertNull(parser.feed("event: chunk"))
        assertNull(parser.feed("data: {\"content\":\"你好\"}"))
        val event = parser.feed("")
        assertEquals("chunk", event?.type)
        assertEquals("{\"content\":\"你好\"}", event?.data)
    }

    @Test
    fun `缺省类型是 message`() {
        val parser = SseParser()
        parser.feed("data: 42")
        assertEquals("message", parser.feed("")?.type)
    }

    @Test
    fun `下一条事件不继承上一条的类型`() {
        val parser = SseParser()
        parser.feed("event: done")
        parser.feed("data: {}")
        assertEquals("done", parser.feed("")?.type)
        parser.feed("data: {}")
        assertEquals("message", parser.feed("")?.type)
    }

    @Test
    fun `多行 data 直接相连（与改造前逐字一致）`() {
        val parser = SseParser()
        parser.feed("data: ab")
        parser.feed("data: cd")
        assertEquals("abcd", parser.feed("")?.data)
    }

    @Test
    fun `空行但没有数据不制造空事件`() {
        val parser = SseParser()
        assertNull(parser.feed(""))
        assertNull(parser.feed("event: chunk"))
        assertNull(parser.feed(""))
    }

    @Test
    fun `注释与其他字段被忽略`() {
        val parser = SseParser()
        assertNull(parser.feed(": keep-alive"))
        assertNull(parser.feed("id: 7"))
        assertNull(parser.feed("retry: 100"))
        parser.feed("data: x")
        assertEquals("x", parser.feed("")?.data)
    }

    @Test
    fun `流没有以空行收尾时 flush 交出最后一个事件`() {
        val parser = SseParser()
        parser.feed("event: chunk")
        parser.feed("data: tail")
        assertEquals("tail", parser.flush()?.data)
        assertEquals("chunk", SseParser().also { it.feed("event: chunk"); it.feed("data: t") }.flush()?.type)
        assertNull(parser.flush())
    }

    @Test
    fun `data 前后空白被去掉、内部空白保留`() {
        val parser = SseParser()
        parser.feed("data:   a b  ")
        assertEquals("a b", parser.feed("")?.data)
    }
}
