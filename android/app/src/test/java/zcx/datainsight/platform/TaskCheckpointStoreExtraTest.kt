package zcx.datainsight.platform

import java.io.File
import kotlin.io.path.createTempDirectory
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskCheckpointStoreExtraTest {
    private fun tempDir(): File = createTempDirectory("task-cp-extra").toFile()

    @Test
    fun `取消与失败状态保留边界且完成任务不覆盖`() {
        val store = TaskCheckpointStore(tempDir())
        store.begin("T:1", "ANALYSIS", "ds_1", "报告", "prepare", mapOf("k" to "v"))
        val cancelled = store.cancel("T:1", "run", "用户停止")
        assertEquals(TaskCheckpoint.STATUS_CANCELLED, cancelled?.status)
        assertEquals("CANCELLED", cancelled?.errorCode)
        assertTrue(cancelled?.canResume == true)
        val resumed = store.resume("T:1")
        assertEquals(TaskCheckpoint.STATUS_RUNNING, resumed?.status)
        assertEquals(2, resumed?.attempt)
        val completed = store.complete("T:1", mapOf("reportId" to "r1"))
        assertEquals(TaskCheckpoint.STATUS_COMPLETED, completed?.status)
        assertEquals("r1", completed?.metadata?.get("reportId"))

        assertEquals("完成任务后 fail 不再改写", completed, store.fail("T:1", "NET", true, "x", "run", null))
        assertEquals("完成任务后 cancel 不再改写", completed, store.cancel("T:1", "run", "x"))
        assertNull("完成任务后不可续跑", store.resume("T:1"))
        assertNull(store.cancel("missing", "run", "x"))
        assertNull(store.fail("missing", "NET", true, "x", "run", null))
        assertNull(store.resume("missing"))
        assertNull(store.stage("missing", "run", 1, 2, "t", null))
    }

    @Test
    fun `阶段推进与失败信息截断并保留元数据合并`() {
        val store = TaskCheckpointStore(tempDir())
        store.begin("T:2", "OCR", "src.png", "", "recognize", mapOf("source" to "src.png"))
        val staged = store.stage("T:2", "", 3, 10, "", mapOf("chinese" to "true"))
        assertEquals("recognize", staged?.stage)
        assertEquals(3L, staged?.done)
        assertEquals(10L, staged?.total)
        assertEquals("src.png", staged?.metadata?.get("source"))
        assertEquals("true", staged?.metadata?.get("chinese"))

        val failed = store.fail("T:2", "NETWORK", true, "错".repeat(500), "", mapOf("attemptTag" to "a"))
        assertEquals("NETWORK", failed?.errorCode)
        assertTrue(failed?.retryable == true)
        assertEquals(400, failed?.errorMessage?.length)
        assertEquals("recognize", failed?.stage)
        assertEquals("a", failed?.metadata?.get("attemptTag"))
        assertEquals("src.png", failed?.metadata?.get("source"))
    }

    @Test
    fun `查找活动任务按工作流与关联号匹配`() {
        val store = TaskCheckpointStore(tempDir())
        store.begin("A:1", "ANALYSIS", "ds_1", "一", "prepare", emptyMap())
        store.begin("A:2", "ANALYSIS", "ds_2", "二", "prepare", emptyMap())
        store.begin("B:1", "OCR", "ds_1", "三", "recognize", emptyMap())
        assertEquals("B:1", store.findActive("OCR", "ds_1")?.taskId)
        assertEquals("A:1", store.findActive("ANALYSIS", "ds_1")?.taskId)
        assertEquals("A:2", store.findActive("ANALYSIS", "ds_2")?.taskId)
        assertNull("同一工作流多条活动且未给关联号时不猜一条", store.findActive("ANALYSIS", null))
        assertNull(store.findActive("UNKNOWN", "ds_1"))
        store.complete("A:1", null)
        assertEquals("A:2", store.findActive("ANALYSIS", null)?.taskId)
    }

    @Test
    fun `保留上限裁剪只删终态最旧记录并处理损坏文件`() {
        val dir = tempDir()
        val store = TaskCheckpointStore(dir, maxRetained = 2)
        store.begin("T:1", "OCR", null, "一", "recognize", emptyMap())
        store.complete("T:1", null)
        Thread.sleep(2)
        store.begin("T:2", "OCR", null, "二", "recognize", emptyMap())
        store.complete("T:2", null)
        Thread.sleep(2)
        store.begin("T:3", "OCR", null, "三", "recognize", emptyMap())
        assertTrue("运行中任务不参与淘汰", store.load("T:1") != null || store.load("T:2") != null)
        store.begin("T:4", "OCR", null, "四", "recognize", emptyMap())
        store.complete("T:4", null)
        val remaining = store.list().map { it.taskId }.toSet()
        assertEquals(setOf("T:2", "T:3", "T:4"), remaining)
        assertEquals("最旧终态应被删", null, store.load("T:1"))

        File(dir, "broken.json").writeText("not-json", Charsets.UTF_8)
        File(dir, "ignored.txt").writeText("x", Charsets.UTF_8)
        assertNull(store.load("broken"))
        assertTrue(store.list().none { it.taskId == "broken" })
        assertEquals("损坏件不影响恢复扫描", 1, store.recoverInterrupted().size)
    }

    @Test
    fun `taskId 特殊字符与超长会被映射成安全文件名且仍可读回`() {
        val dir = tempDir()
        val store = TaskCheckpointStore(dir)
        val weird = "ANALYSIS:复杂/路径\\../" + "x".repeat(80)
        val created = store.begin(weird, "ANALYSIS", null, "", "", mapOf("k" to "v"))
        assertEquals(weird, created.taskId)
        assertEquals(created, store.load(weird))
        val files = dir.listFiles().orEmpty().filter { it.name.endsWith(".json") }
        assertEquals(1, files.size)
        assertTrue(files.single().name.none { it == ':' || it == '/' || it == '\\' })
        assertTrue(files.single().name.endsWith(".json"))
        assertEquals(1, dir.listFiles().orEmpty().count { it.name.endsWith(".json") })
    }

    @Test
    fun `未知工作流按幂等重放兜底且空标题阶段取目录默认值`() {
        val store = TaskCheckpointStore(tempDir())
        val created = store.begin("W:1", "UNKNOWN_WORKFLOW", null, "", "", emptyMap())
        assertEquals(TaskResumeMode.IDEMPOTENT_REPLAY.name, created.resumeMode)
        assertEquals("UNKNOWN_WORKFLOW", created.title)
        assertEquals("", created.stage)
        assertTrue(TaskCatalog.known("ANALYSIS"))
        assertFalse(TaskCatalog.known("UNKNOWN_WORKFLOW"))

        val known = store.begin("ANALYSIS:blank", "ANALYSIS", null, "", "", emptyMap())
        assertEquals("报告分析", known.title)
        assertEquals("prepare", known.stage)
        val notResumable = store.begin("LOCAL_MODEL:x", "LOCAL_MODEL", null, "t", "load_spec", emptyMap(), resumable = false)
        store.fail("LOCAL_MODEL:x", "NET", true, "e", "", null)
        assertTrue(store.resume("LOCAL_MODEL:x") == null)
        assertEquals(false, notResumable.resumable)
    }

    @Test
    fun `检查点编解码保留元数据并拒绝非对象内容`() {
        val cp = TaskCheckpoint(
            taskId = "T:codec",
            workflow = "ANALYSIS",
            correlationId = null,
            title = "标题",
            stage = "run",
            status = TaskCheckpoint.STATUS_RUNNING,
            resumable = true,
            resumeMode = TaskResumeMode.STAGE_RESUME.name,
            attempt = 2,
            done = 1,
            total = 3,
            errorCode = null,
            retryable = false,
            errorMessage = null,
            createdAt = 10,
            updatedAt = 20,
            metadata = mapOf("k" to "v".repeat(9000)),
        )
        val decoded = TaskCheckpointCodec.decode(TaskCheckpointCodec.encode(cp))
        assertNotNull(decoded)
        assertEquals("T:codec", decoded?.taskId)
        assertNull(decoded?.correlationId)
        assertEquals(8000, decoded?.metadata?.get("k")?.length)
        assertNull(TaskCheckpointCodec.decode("[]"))
        assertNull(TaskCheckpointCodec.decode("{"))
        assertNotNull(TaskCheckpointCodec.decode("""{"taskId":"t","workflow":"w","status":"RUNNING"}"""))
    }
}
