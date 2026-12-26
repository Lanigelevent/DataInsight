package zcx.datainsight.platform

import java.io.File
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TaskCheckpointLoggingTest {
    @After
    fun cleanup() {
        TaskCheckpoints.installForTest(null)
    }

    @Test
    fun `任务生命周期写结构化日志并含错误码与任务号`() {
        val app = RuntimeEnvironment.getApplication()
        File(app.filesDir, "logs").deleteRecursively()
        File(app.filesDir, "task-checkpoints").deleteRecursively()
        AppRuntimeLog.initialize(app)
        TaskCheckpoints.initialize(app)
        TaskCheckpoints.awaitIdleForTest()

        TaskCheckpoints.begin("LOG:1", "LOCAL_MODEL", correlationId = "m1", stage = "download", metadata = mapOf("modelId" to "m1"))
        TaskCheckpoints.stage("LOG:1", "download", done = 5, total = 10, title = "weights.bin")
        TaskCheckpoints.fail("LOG:1", "NETWORK", retryable = true, message = "断网", stage = "download")
        TaskCheckpoints.resume("LOG:1")
        TaskCheckpoints.complete("LOG:1")

        val log = AppRuntimeLog.tail(64 * 1024)
        for (event in listOf("task_started", "task_stage", "task_failed", "task_resumed", "task_completed")) {
            assertTrue("缺事件 $event", log.contains("\"event\":\"$event\""))
        }
        assertTrue(log.contains("\"errorCode\":\"NETWORK\""))
        assertTrue(log.contains("\"taskId\":\"LOG:1\""))
        assertTrue(log.contains("\"workflow\":\"LOCAL_MODEL\""))
        assertTrue(log.contains("\"resumeMode\":\"STAGE_RESUME\""))
        assertTrue(log.contains("\"done\":5"))

        TaskCheckpoints.begin("LOG:2", "OCR", correlationId = "src.png", stage = "recognize")
        WorkflowErrors.report(
            workflow = "OCR",
            stage = "recognize",
            cause = java.io.IOException("disk full"),
            userMessage = "识别失败",
            correlationId = "src.png",
        )
        val afterError = AppRuntimeLog.tail(64 * 1024)
        assertTrue(afterError.contains("\"event\":\"workflow_error\""))
        assertTrue(afterError.contains("\"taskId\":\"LOG:2\""))
        assertTrue(afterError.contains("\"code\":\"STORAGE\""))
        assertTrue(TaskCheckpoints.find("LOG:2")?.status == TaskCheckpoint.STATUS_FAILED)

        TaskCheckpoints.awaitIdleForTest()
        val onDisk = TaskCheckpointStore(File(app.filesDir, "task-checkpoints"))
        assertTrue("异步落盘后重读应为已完成", onDisk.load("LOG:1")?.status == TaskCheckpoint.STATUS_COMPLETED)
        assertTrue("失败分支同样落盘", onDisk.load("LOG:2")?.status == TaskCheckpoint.STATUS_FAILED)
    }

    @Test
    fun `启动恢复扫描把遗留运行中任务标为中断并落日志`() {
        val app = RuntimeEnvironment.getApplication()
        File(app.filesDir, "logs").deleteRecursively()
        val cpDir = File(app.filesDir, "task-checkpoints")
        cpDir.deleteRecursively()
        TaskCheckpointStore(cpDir).begin(
            taskId = "OCR:old.png",
            workflow = "OCR",
            correlationId = "old.png",
            title = "",
            stage = "recognize",
            metadata = mapOf("source" to "old.png", "chinese" to "true"),
        )
        AppRuntimeLog.initialize(app)
        TaskCheckpoints.initialize(app)
        TaskCheckpoints.awaitIdleForTest()

        val log = AppRuntimeLog.tail(64 * 1024)
        assertTrue(log.contains("\"event\":\"task_recovery_scan\""))
        assertTrue(log.contains("\"interrupted\":1"))
        assertTrue(log.contains("\"event\":\"task_interrupted\""))
        assertTrue(log.contains("\"taskId\":\"OCR:old.png\""))
        val interrupted = TaskCheckpoints.find("OCR:old.png")
        assertTrue(interrupted != null && interrupted.status == TaskCheckpoint.STATUS_INTERRUPTED)
        assertTrue(TaskCheckpoints.interrupted("OCR").size == 1)
    }
}
