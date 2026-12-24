package zcx.datainsight.platform

import java.io.File
import java.io.IOException
import kotlin.io.path.createTempDirectory
import kotlinx.coroutines.CancellationException
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TaskCheckpointTest {
    @After
    fun cleanup() {
        TaskCheckpoints.installForTest(null)
    }

    @Test
    fun `任务目录覆盖全部工作流并为每个入口定义续跑策略`() {
        val expected = setOf(
            "ACTION", "ANALYSIS", "ARCHIVE", "CATALOG", "DATASET", "DATASET_IMPORT", "DIAGNOSTICS",
            "EXPORT_FILE", "EXPORT_SAVE", "FOLLOWUP", "IMPORT_PASTE", "LOCAL_MODEL", "MODEL_ACCESS",
            "MODEL_VERIFY", "OCR", "REPORT_PUBLISH", "ROLE", "SESSION", "SHARE", "SHARE_LINK", "STUDIO",
            "TEXT_FOLLOWUP", "TEXT_RECORD", "TEXT_REVIEW", "TEXT_SUMMARY",
        )
        assertEquals(expected, TaskCatalog.workflows)
        for (workflow in expected) {
            val spec = TaskCatalog.spec(workflow)
            assertTrue("$workflow 缺阶段定义", spec.stages.isNotEmpty())
            assertTrue("$workflow 缺续跑策略", spec.resumeMode == TaskResumeMode.STAGE_RESUME || spec.resumeMode == TaskResumeMode.IDEMPOTENT_REPLAY)
        }
        assertTrue(TaskCatalog.spec("ANALYSIS").resumeMode == TaskResumeMode.STAGE_RESUME)
        assertTrue(TaskCatalog.spec("LOCAL_MODEL").resumeMode == TaskResumeMode.STAGE_RESUME)
        assertTrue(TaskCatalog.spec("OCR").resumeMode == TaskResumeMode.STAGE_RESUME)
        assertTrue(TaskCatalog.spec("EXPORT_FILE").resumeMode == TaskResumeMode.IDEMPOTENT_REPLAY)
    }

    @Test
    fun `检查点生命周期保留尝试次数与元数据且失败后可续跑`() {
        val dir = createTempDirectory("task-cp").toFile()
        val store = TaskCheckpointStore(dir)
        val started = store.begin(
            taskId = "ANALYSIS:42",
            workflow = "ANALYSIS",
            correlationId = "ds_1",
            title = "报告分析",
            stage = "prepare",
            metadata = mapOf("datasetId" to "ds_1", "question" to "为什么下降？"),
        )
        assertEquals(TaskCheckpoint.STATUS_RUNNING, started.status)
        assertEquals(1, started.attempt)
        assertEquals(TaskResumeMode.STAGE_RESUME.name, started.resumeMode)
        assertTrue(started.createdAt > 0)

        val staged = store.stage("ANALYSIS:42", "run", done = 3, total = 10, title = "第三章", metadata = mapOf("chapter" to "3"))
        assertNotNull(staged)
        assertEquals("run", staged!!.stage)
        assertEquals(3L, staged.done)
        assertEquals("3", staged.metadata["chapter"])
        assertEquals("为什么下降？", staged.metadata["question"])

        val failed = store.fail("ANALYSIS:42", "TIMEOUT", retryable = true, message = "模型超时", stage = "run", metadata = null)
        assertNotNull(failed)
        assertEquals(TaskCheckpoint.STATUS_FAILED, failed!!.status)
        assertEquals("TIMEOUT", failed.errorCode)
        assertTrue(failed.retryable)
        assertTrue(failed.canResume)

        val resumed = store.resume("ANALYSIS:42")
        assertNotNull(resumed)
        assertEquals(TaskCheckpoint.STATUS_RUNNING, resumed!!.status)
        assertEquals(2, resumed.attempt)
        assertNull(resumed.errorCode)
        assertFalse(resumed.retryable)
        assertEquals(started.createdAt, resumed.createdAt)

        val completed = store.complete("ANALYSIS:42", metadata = mapOf("reportId" to "r1"))
        assertNotNull(completed)
        assertEquals(TaskCheckpoint.STATUS_COMPLETED, completed!!.status)
        assertFalse(completed.canResume)
        assertNull(store.resume("ANALYSIS:42"))

        val again = store.begin("ANALYSIS:42", "ANALYSIS", "ds_1", "", "prepare", emptyMap())
        assertEquals(3, again.attempt)
        assertEquals(started.createdAt, again.createdAt)
    }

    @Test
    fun `启动恢复把遗留运行中任务收成中断且可再次续跑`() {
        val dir = createTempDirectory("task-recover").toFile()
        val first = TaskCheckpointStore(dir)
        first.begin("OCR:img.png", "OCR", "img.png", "", "recognize", mapOf("source" to "img.png", "chinese" to "true"))
        val second = TaskCheckpointStore(dir)
        val recovered = second.recoverInterrupted()
        assertEquals(1, recovered.size)
        assertEquals(TaskCheckpoint.STATUS_INTERRUPTED, recovered.single().status)
        assertEquals("INTERRUPTED", recovered.single().errorCode)
        assertTrue(recovered.single().canResume)
        assertEquals(0, second.recoverInterrupted().size)

        val resumed = second.resume("OCR:img.png")
        assertNotNull(resumed)
        assertEquals(TaskCheckpoint.STATUS_RUNNING, resumed!!.status)
        assertEquals(2, resumed.attempt)
        assertEquals("img.png", resumed.metadata["source"])
    }

    @Test
    fun `结构化错误自动把同工作流活动检查点标为失败或取消`() {
        val dir = createTempDirectory("task-errors").toFile()
        TaskCheckpoints.installForTest(TaskCheckpointStore(dir))
        TaskCheckpoints.begin("OCR:src.png", "OCR", correlationId = "src.png", stage = "recognize", metadata = mapOf("source" to "src.png"))

        val failure = WorkflowErrors.report(
            workflow = "OCR",
            stage = "recognize",
            cause = IOException("disk full"),
            userMessage = "识别失败",
            correlationId = "src.png",
        )
        assertEquals("STORAGE", failure.code)
        val failed = TaskCheckpoints.find("OCR:src.png")
        assertNotNull(failed)
        assertEquals(TaskCheckpoint.STATUS_FAILED, failed!!.status)
        assertEquals("STORAGE", failed.errorCode)
        assertEquals("recognize", failed.stage)

        TaskCheckpoints.begin("OCR:src2.png", "OCR", correlationId = "src2.png", stage = "recognize")
        WorkflowErrors.report(
            workflow = "OCR",
            stage = "recognize",
            cause = CancellationException("stop"),
            userMessage = "已取消",
            correlationId = "src2.png",
        )
        val cancelled = TaskCheckpoints.find("OCR:src2.png")
        assertNotNull(cancelled)
        assertEquals(TaskCheckpoint.STATUS_CANCELLED, cancelled!!.status)
        assertEquals("CANCELLED", cancelled.errorCode)

        val exportFailure = WorkflowErrors.report(
            workflow = "EXPORT_FILE",
            stage = "write",
            cause = IOException("disk full"),
            userMessage = "导出失败",
            correlationId = "report-7",
        )
        assertEquals("STORAGE", exportFailure.code)
        val replay = TaskCheckpoints.resumable("EXPORT_FILE")
        assertEquals(1, replay.size)
        assertEquals("EXPORT_FILE:report-7:replay", replay.single().taskId)
        assertEquals("STORAGE", replay.single().errorCode)
        assertEquals("true", replay.single().metadata["replay"])
    }

    @Test
    fun `检查点对象暴露失败与中断任务供续跑入口消费`() {
        val dir = createTempDirectory("task-resume-list").toFile()
        val store = TaskCheckpointStore(dir)
        TaskCheckpoints.installForTest(store)
        TaskCheckpoints.begin("TEXT_SUMMARY:ds:summary", "TEXT_SUMMARY", correlationId = "ds", stage = "run")
        TaskCheckpoints.fail("TEXT_SUMMARY:ds:summary", "NETWORK", retryable = true, message = "断网", stage = "run")
        TaskCheckpoints.begin("EXPORT_FILE:1", "EXPORT_FILE", correlationId = "r1", stage = "render")
        TaskCheckpoints.complete("EXPORT_FILE:1")

        val resumable = TaskCheckpoints.resumable("TEXT_SUMMARY")
        assertEquals(1, resumable.size)
        assertEquals("TEXT_SUMMARY:ds:summary", resumable.single().taskId)
        assertTrue(TaskCheckpoints.resumable("EXPORT_FILE").isEmpty())

        val resumed = TaskCheckpoints.resume("TEXT_SUMMARY:ds:summary")
        assertNotNull(resumed)
        assertEquals(TaskCheckpoint.STATUS_RUNNING, resumed!!.status)
        assertEquals(2, resumed.attempt)
    }
}
