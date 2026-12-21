package zcx.datainsight.platform.agent

import java.io.File
import kotlin.io.path.createTempDirectory
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 5.3 运行时选项：文件不在场回默认；文件在场按文件；读不出来也不回空串
 * （空串等于"不调 set_config"，那会把 low/4 线程这条基准口径一起丢掉）。
 */
class LocalRuntimeOptionsTest {
    private val filesDir = createTempDirectory("runtime-options").toFile()

    @Test
    fun `没有覆盖文件时回默认 且默认钉住 low 精度与 4 线程`() {
        val json = LocalRuntimeOptions.load(filesDir)
        assertEquals(LocalRuntimeOptions.DEFAULT_JSON, json)
        val parsed = JSONObject(json)
        assertEquals("low", parsed.getString("precision"))
        assertEquals("low", parsed.getString("memory"))
        assertEquals(4, parsed.getInt("thread_num"))
        assertFalse(parsed.getBoolean("use_mmap"))
        assertEquals("greedy", parsed.getString("sampler_type"))
        assertTrue("默认必须钉住 benchmark 口径", json.contains("\"precision\":\"low\""))
        assertTrue(json.contains("\"memory\":\"low\""))
        assertTrue(json.contains("\"thread_num\":4"))
        assertTrue(
            "默认关 mmap：2026-12-07 真机 A/B 里 mmap 让 ttft 慢约 20%、decode 无益（低内存机可用覆盖文件打开）",
            json.contains("\"use_mmap\":false"),
        )
    }

    @Test
    fun `覆盖文件在场时按文件内容走`() {
        val file = LocalRuntimeOptions.fileFor(filesDir)
        file.parentFile?.mkdirs()
        file.writeText("""{"thread_num":6}""", Charsets.UTF_8)
        assertEquals("""{"thread_num":6}""", LocalRuntimeOptions.load(filesDir))
    }

    @Test
    fun `覆盖文件为空或只有空白时回默认 不回空串`() {
        val file = LocalRuntimeOptions.fileFor(filesDir)
        file.parentFile?.mkdirs()
        file.writeText("   \n", Charsets.UTF_8)
        assertEquals(LocalRuntimeOptions.DEFAULT_JSON, LocalRuntimeOptions.load(filesDir))
    }
}