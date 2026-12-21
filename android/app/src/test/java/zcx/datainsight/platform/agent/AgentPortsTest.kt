package zcx.datainsight.platform.agent

import com.stragent.core.verify.VerificationResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class AgentPortsTest {

    private fun tempDir(): File = Files.createTempDirectory("agent-ports").toFile()

    @Test
    fun `键里的斜杠与点点不改变落盘目录`() {
        val dir = tempDir()
        val store = FileDatasetStore(dir)
        store.put("../escape/a b", "v1")
        store.put("中文键", "v2")
        assertEquals("v1", store.get("../escape/a b"))
        assertEquals(listOf("../escape/a b", "中文键").sorted(), store.keys())
        assertTrue(dir.listFiles()!!.all { it.parentFile == dir })
        store.remove("../escape/a b")
        assertNull(store.get("../escape/a b"))
    }

    @Test
    fun `偏好读不到时回落默认值、写后可读、可清除`() {
        val prefs = FilePrefsStore(tempDir())
        assertEquals("fallback", prefs.get("analysis.reportType", "fallback"))
        prefs.set("analysis.reportType", "weekly")
        assertEquals("weekly", prefs.get("analysis.reportType", "fallback"))
        prefs.remove("analysis.reportType")
        assertEquals("fallback", prefs.get("analysis.reportType", "fallback"))
    }

    @Test
    fun `不认识的文件名不冒充键`() {
        val dir = tempDir()
        File(dir, "zz.kv").writeText("x")
        File(dir, "abc.kv").writeText("x")
        assertTrue(FileDatasetStore(dir).keys().isEmpty())
    }

    @Test
    fun `模型回执三种坏形状都如实失败`() {
        for (bad in listOf("not json", "{}", "{\"choices\":[{\"message\":{}}]}")) {
            val err = runCatching { OpenAiCompatLlmClient.parseChatResult(bad) }.exceptionOrNull()
            assertTrue("应失败：$bad", err is LlmTransportException)
        }
        val ok = OpenAiCompatLlmClient.parseChatResult(
            "{\"choices\":[{\"message\":{\"content\":\"hi\"},\"finish_reason\":\"length\"}],\"usage\":{\"total_tokens\":7}}",
        )
        assertEquals("hi", ok.text)
        assertEquals(7, ok.totalTokens)
        assertTrue(ok.truncated)
    }

    @Test
    fun `凭据不进 toString、请求体不带凭据`() {
        val ep = ModelEndpoint("https://example.invalid/v1", "m1", "sk-secret-value")
        assertTrue(!ep.toString().contains("sk-secret-value"))
        val body = OpenAiCompatLlmClient.requestBody("m1", listOf("user" to "hi"), 0.2, 64)
        assertTrue(!body.contains("sk-secret-value"))
        assertTrue(body.contains("\"stream\":false"))
    }

    @Test
    fun `存储替换失败保留目标且清理本轮临时件`() {
        val dir = tempDir()
        val store = FileDatasetStore(dir)
        val target = keyFile(dir, "busy")
        target.mkdirs()
        java.io.File(target, "keep").writeText("原内容")
        assertTrue(runCatching { store.put("busy", "新内容") }.isFailure)
        assertEquals("原内容", java.io.File(target, "keep").readText())
        assertTrue(dir.listFiles()!!.none { it.name.endsWith(".tmp") })
    }

    @Test
    fun `目录读不到不能冒充空库且可正常覆盖原键`() {
        val dir = tempDir()
        val store = FileDatasetStore(dir)
        store.put("a", "old")
        store.put("a", "new")
        assertEquals("new", store.get("a"))
        store.remove("a")
        dir.delete()
        assertTrue(runCatching { store.keys() }.isFailure)
    }

    @Test
    fun `宿主断点目录固定在本轮私有根下`() {
        val root = tempDir()
        val host = AgentHost(root, UnprovisionedLlmClient())
        assertEquals(File(root, "checkpoints"), host.checkpointDir)
        assertTrue(host.checkpointDir.isDirectory)
        host.close()
    }

    @Test
    fun `阶段进度把 phase 与章节读数合成可读句`() {
        assertEquals(
            "正在分析 · 第 1/2 章：初稿",
            AgentProgress("analyzing", done = 1, total = 2, title = "初稿").wording(),
        )
        assertEquals("工具调用", AgentProgress("tool").wording())
    }

    @Test
    fun `溯源三档：零可核对数判 skipped`() {
        val empty = VerificationResult(0, emptyList(), emptyList(), emptyList(), emptyList(), emptyList(), 0)
        assertEquals(ProvenanceVerdict.SKIPPED, provenanceVerdict(empty))
        val clean = empty.copy(checked = 3)
        assertEquals(ProvenanceVerdict.PASSED, provenanceVerdict(clean))
    }
}
