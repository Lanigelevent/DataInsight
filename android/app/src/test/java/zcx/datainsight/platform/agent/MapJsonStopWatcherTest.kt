package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MapJsonStopWatcherTest {
    @Test
    fun `跨块拼出完整 map JSON 后停止`() {
        val watcher = MapJsonStopWatcher()
        val full = """{"points":[{"text":"a}b","quote":"x","segment":1}],"keyNumbers":["1"],"summary":"s"}"""
        val cut = full.indexOf("""],"keyNumbers"""")
        assertFalse(watcher.feed("```json\n" + full.substring(0, cut)))
        assertNull(watcher.output)
        assertTrue(watcher.feed(full.substring(cut) + "\n```<|endoftext|>后面说明"))
        assertEquals("json", watcher.stopReason)
        assertEquals(full, watcher.output)
        assertEquals(full.length, watcher.output!!.length)
    }

    @Test
    fun `字符串内的括号不误判闭合`() {
        val watcher = MapJsonStopWatcher()
        assertFalse(watcher.feed("{\"points\":[],\"keyNumbers\":[],\"summary\":\"有 } 括号"))
        assertNull(watcher.output)
        assertTrue(watcher.feed("和 \\\" 转义\"}"))
        assertTrue(watcher.output!!.endsWith("\"}"))
    }

    @Test
    fun `跳过不含所需字段的对象并找到后续有效对象`() {
        val watcher = MapJsonStopWatcher()
        assertTrue(watcher.feed("{\"note\":\"x\"} 然后 {\"points\":[],\"keyNumbers\":[]}"))
        assertEquals("{\"points\":[],\"keyNumbers\":[]}", watcher.output)
    }

    @Test
    fun `精简 map 标记与紧凑上限常量在场`() {
        assertEquals("最多 4 条要点", MapJsonStopWatcher.COMPACT_MARKER)
        assertTrue(MapJsonStopWatcher.COMPACT_MAX_CHARS < MapJsonStopWatcher.DEFAULT_MAX_CHARS)
    }

    @Test
    fun `长时间无闭合 JSON 到字符上限提前收口并保留片段`() {
        val watcher = MapJsonStopWatcher(maxChars = 30)
        assertFalse(watcher.feed("{\"points\":[{\"text\":\"只写不完"))
        assertTrue(watcher.feed("的片段继续写继续写继续写继续写继续写"))
        assertEquals("char_cap", watcher.stopReason)
        assertTrue(watcher.output!!.startsWith("{\"points\":["))
        assertTrue(watcher.output!!.length >= 30)
    }
}
