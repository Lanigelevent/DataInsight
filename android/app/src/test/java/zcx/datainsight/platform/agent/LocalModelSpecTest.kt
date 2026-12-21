package zcx.datainsight.platform.agent

import java.io.File
import kotlin.io.path.createTempDirectory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalModelSpecTest {
    private val shaAbc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

    private fun spec(path: String = "a.txt", sha: String = shaAbc) = LocalModelSpec.parse(
        """{"id":"m","name":"M","repo":"r","baseUrl":"https://example.invalid/","files":[{"path":"$path","bytes":3,"sha256":"$sha"}]}""",
    )

    @Test
    fun `清单解析与总字节`() {
        val s = spec()
        assertEquals("m", s.id)
        assertEquals(3L, s.totalBytes)
        assertEquals(64, s.manifestDigest.length)
    }

    @Test
    fun `未下载 已下未校验 已就绪三态`() {
        val dir = createTempDirectory("model").toFile()
        val s = spec()
        assertEquals(LocalModelStatus.Absent, s.status(dir))
        File(dir, "a.txt").writeText("abc")
        assertTrue(s.status(dir) is LocalModelStatus.Partial)
        s.writeReadyMarker(dir)
        assertEquals(LocalModelStatus.Ready, s.status(dir))
        assertTrue(LocalModelStatus.InsufficientRam(6144, 4096).wording().contains("内存不足"))
    }

    @Test
    fun `全量核验抓出体量与 sha 不符`() {
        val dir = createTempDirectory("model").toFile()
        val s = spec()
        assertEquals(listOf("a.txt"), s.verifyAll(dir))
        File(dir, "a.txt").writeText("abc")
        assertEquals(emptyList<String>(), s.verifyAll(dir))
        File(dir, "a.txt").writeText("abd")
        assertEquals(listOf("a.txt"), s.verifyAll(dir))
    }

    @Test
    fun `路径穿越与坏 sha 拒绝`() {
        for (bad in listOf("../x", "/abs", "a/../../b")) {
            assertTrue(runCatching { spec(path = bad) }.isFailure)
        }
        assertTrue(runCatching { spec(sha = "xyz") }.isFailure)
    }

    @Test
    fun `随包清单可解析且总量与官方文件一致`() {
        val asset = File("src/main/assets/local-model/qwen3-1.7b.json")
        if (!asset.isFile) return
        val s = LocalModelSpec.parse(asset.readText(Charsets.UTF_8))
        assertEquals("qwen3-1.7b", s.id)
        assertEquals(11, s.files.size)
        assertEquals(1132785852L, s.totalBytes)
    }
}
