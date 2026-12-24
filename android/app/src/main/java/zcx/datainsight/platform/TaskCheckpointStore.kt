package zcx.datainsight.platform

import android.content.Context
import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest

/** 任务断点的文件存储：一条任务一个 JSON，原子替换写入，启动时把遗留 RUNNING 收成 INTERRUPTED。 */
@Suppress("TooManyFunctions")
internal class TaskCheckpointStore(
    val dir: File,
    private val maxRetained: Int = 200,
) {
    private val lock = Any()

    init {
        dir.mkdirs()
    }

    fun load(taskId: String): TaskCheckpoint? = synchronized(lock) { readFile(fileOf(taskId)) }

    fun list(): List<TaskCheckpoint> = synchronized(lock) {
        files().mapNotNull(::readFile).sortedByDescending { it.updatedAt }
    }

    @Suppress("LongParameterList")
    fun begin(
        taskId: String,
        workflow: String,
        correlationId: String?,
        title: String,
        stage: String,
        metadata: Map<String, String>,
        resumable: Boolean = true,
    ): TaskCheckpoint = synchronized(lock) {
        val now = System.currentTimeMillis()
        val spec = TaskCatalog.spec(workflow)
        val previous = readFile(fileOf(taskId))
        val checkpoint = TaskCheckpoint(
            taskId = taskId,
            workflow = workflow,
            correlationId = correlationId,
            title = title.ifBlank { spec.title },
            stage = stage.ifBlank { spec.stages.firstOrNull().orEmpty() },
            status = TaskCheckpoint.STATUS_RUNNING,
            resumable = resumable,
            resumeMode = spec.resumeMode.name,
            attempt = (previous?.attempt ?: 0) + 1,
            done = 0,
            total = 0,
            errorCode = null,
            retryable = false,
            errorMessage = null,
            createdAt = previous?.createdAt ?: now,
            updatedAt = now,
            metadata = metadata,
        )
        write(checkpoint)
        checkpoint
    }

    @Suppress("LongParameterList")
    fun stage(
        taskId: String,
        stage: String,
        done: Long,
        total: Long,
        title: String,
        metadata: Map<String, String>?,
    ): TaskCheckpoint? = synchronized(lock) {
        val current = readFile(fileOf(taskId)) ?: return null
        val next = current.copy(
            stage = stage.ifBlank { current.stage },
            done = done,
            total = total,
            title = title.ifBlank { current.title },
            updatedAt = System.currentTimeMillis(),
            metadata = if (metadata == null) current.metadata else current.metadata + metadata,
        )
        write(next)
        next
    }

    fun complete(taskId: String, metadata: Map<String, String>?): TaskCheckpoint? = synchronized(lock) {
        val current = readFile(fileOf(taskId)) ?: return null
        val next = current.copy(
            status = TaskCheckpoint.STATUS_COMPLETED,
            errorCode = null,
            retryable = false,
            errorMessage = null,
            updatedAt = System.currentTimeMillis(),
            metadata = if (metadata == null) current.metadata else current.metadata + metadata,
        )
        write(next)
        pruneLocked()
        next
    }

    @Suppress("LongParameterList")
    fun fail(
        taskId: String,
        code: String,
        retryable: Boolean,
        message: String,
        stage: String,
        metadata: Map<String, String>?,
    ): TaskCheckpoint? = synchronized(lock) {
        val current = readFile(fileOf(taskId)) ?: return null
        if (current.status == TaskCheckpoint.STATUS_COMPLETED) return current
        val next = current.copy(
            status = TaskCheckpoint.STATUS_FAILED,
            stage = stage.ifBlank { current.stage },
            errorCode = code,
            retryable = retryable,
            errorMessage = message.take(400),
            updatedAt = System.currentTimeMillis(),
            metadata = if (metadata == null) current.metadata else current.metadata + metadata,
        )
        write(next)
        pruneLocked()
        next
    }

    fun cancel(taskId: String, stage: String, reason: String): TaskCheckpoint? = synchronized(lock) {
        val current = readFile(fileOf(taskId)) ?: return null
        if (current.status == TaskCheckpoint.STATUS_COMPLETED) return current
        val next = current.copy(
            status = TaskCheckpoint.STATUS_CANCELLED,
            stage = stage.ifBlank { current.stage },
            errorCode = "CANCELLED",
            retryable = false,
            errorMessage = reason.take(400),
            updatedAt = System.currentTimeMillis(),
        )
        write(next)
        pruneLocked()
        next
    }

    fun resume(taskId: String): TaskCheckpoint? = synchronized(lock) {
        val current = readFile(fileOf(taskId)) ?: return null
        if (!current.canResume) return null
        val next = current.copy(
            status = TaskCheckpoint.STATUS_RUNNING,
            attempt = current.attempt + 1,
            errorCode = null,
            retryable = false,
            errorMessage = null,
            updatedAt = System.currentTimeMillis(),
        )
        write(next)
        next
    }

    fun findActive(workflow: String, correlationId: String?): TaskCheckpoint? = synchronized(lock) {
        val running = list().filter {
            it.status == TaskCheckpoint.STATUS_RUNNING &&
                it.workflow == workflow &&
                (correlationId == null || it.correlationId == correlationId)
        }
        if (correlationId == null) running.singleOrNull() else running.firstOrNull()
    }

    fun recoverInterrupted(): List<TaskCheckpoint> = synchronized(lock) {
        val now = System.currentTimeMillis()
        val recovered = ArrayList<TaskCheckpoint>()
        for (file in files()) {
            val current = readFile(file) ?: continue
            if (current.status == TaskCheckpoint.STATUS_RUNNING) {
                val next = current.copy(
                    status = TaskCheckpoint.STATUS_INTERRUPTED,
                    errorCode = "INTERRUPTED",
                    retryable = true,
                    errorMessage = "进程在任务完成前退出，可从断点续跑",
                    updatedAt = now,
                )
                write(next)
                recovered.add(next)
            }
        }
        recovered.sortedByDescending { it.updatedAt }
    }

    private fun pruneLocked() {
        if (maxRetained <= 0) return
        val terminal = list().filter {
            it.status == TaskCheckpoint.STATUS_COMPLETED ||
                it.status == TaskCheckpoint.STATUS_FAILED ||
                it.status == TaskCheckpoint.STATUS_CANCELLED
        }
        if (terminal.size <= maxRetained) return
        terminal.sortedByDescending { it.updatedAt }.drop(maxRetained).forEach { fileOf(it.taskId).delete() }
    }

    private fun files(): List<File> =
        dir.listFiles { file -> file.isFile && file.name.endsWith(".json") }?.toList().orEmpty()

    @Suppress("SwallowedException") // 读不了的单个检查点按缺席处理，其余任务照常恢复。
    private fun readFile(file: File): TaskCheckpoint? {
        if (!file.isFile) return null
        val text = try {
            file.readText(Charsets.UTF_8)
        } catch (e: IOException) {
            return null
        } catch (e: SecurityException) {
            return null
        }
        return TaskCheckpointCodec.decode(text)
    }

    @Suppress("SwallowedException") // 文件系统不支持原子移动时回退普通替换，异常本身不影响结果。
    private fun write(checkpoint: TaskCheckpoint) {
        if (!dir.exists()) dir.mkdirs()
        val target = fileOf(checkpoint.taskId)
        val temp = File(dir, target.name + ".tmp")
        temp.writeText(TaskCheckpointCodec.encode(checkpoint), Charsets.UTF_8)
        try {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } catch (e: AtomicMoveNotSupportedException) {
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    private fun fileOf(taskId: String): File {
        val safe = taskId.replace(Regex("[^A-Za-z0-9._-]"), "_").take(64).ifBlank { "task" }
        val digest = MessageDigest.getInstance("SHA-256").digest(taskId.toByteArray(Charsets.UTF_8))
        val suffix = digest.take(8).joinToString("") { byte ->
            byte.toInt().and(0xff).toString(16).padStart(2, '0')
        }
        return File(dir, "$safe-$suffix.json")
    }
}

/**
 * 应用级任务生命周期入口：所有工作流的断点落盘、阶段日志、失败码与续跑都走这里。
 * 运行日志只写元数据（taskId/workflow/stage/errorCode/attempt），不写正文与凭据；
 * 恢复所需的输入/问题等私有元数据只留在应用私有检查点文件里。
 */
@Suppress("TooManyFunctions")
internal object TaskCheckpoints {
    private const val TAG = "task"
    @Volatile private var store: TaskCheckpointStore? = null

    fun initialize(context: Context) {
        val created = TaskCheckpointStore(File(context.filesDir, "task-checkpoints"))
        store = created
        val recovered = safe { created.recoverInterrupted() }.orEmpty()
        AppRuntimeLog.log(
            "task_recovery_scan",
            tag = TAG,
            fields = mapOf("interrupted" to recovered.size, "total" to created.list().size),
        )
        for (checkpoint in recovered) {
            AppRuntimeLog.log("task_interrupted", level = "WARN", tag = TAG, fields = fieldsOf(checkpoint))
        }
    }

    internal fun installForTest(testStore: TaskCheckpointStore?) {
        store = testStore
    }

    @Suppress("LongParameterList")
    fun begin(
        taskId: String,
        workflow: String,
        correlationId: String? = null,
        stage: String = "",
        metadata: Map<String, String> = emptyMap(),
        title: String = "",
    ): TaskCheckpoint? {
        val current = store ?: return null
        val previous = current.load(taskId)
        val checkpoint = safe {
            current.begin(taskId, workflow, correlationId, title, stage, metadata)
        } ?: return null
        AppRuntimeLog.log(
            "task_started",
            tag = TAG,
            fields = fieldsOf(checkpoint, mapOf("previousStatus" to previous?.status)),
        )
        return checkpoint
    }

    @Suppress("LongParameterList")
    fun stage(
        taskId: String,
        stage: String,
        done: Long = 0,
        total: Long = 0,
        title: String = "",
        metadata: Map<String, String>? = null,
    ): TaskCheckpoint? {
        val current = store ?: return null
        val checkpoint = safe { current.stage(taskId, stage, done, total, title, metadata) } ?: return null
        AppRuntimeLog.log("task_stage", tag = TAG, fields = fieldsOf(checkpoint))
        return checkpoint
    }

    fun complete(taskId: String, metadata: Map<String, String>? = null): TaskCheckpoint? {
        val current = store ?: return null
        val checkpoint = safe { current.complete(taskId, metadata) } ?: return null
        AppRuntimeLog.log("task_completed", tag = TAG, fields = fieldsOf(checkpoint))
        return checkpoint
    }

    @Suppress("LongParameterList")
    fun fail(
        taskId: String,
        code: String,
        retryable: Boolean,
        message: String,
        stage: String = "",
        metadata: Map<String, String>? = null,
    ): TaskCheckpoint? {
        val current = store ?: return null
        val checkpoint = safe { current.fail(taskId, code, retryable, message, stage, metadata) } ?: return null
        AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(checkpoint))
        return checkpoint
    }

    fun cancel(taskId: String, stage: String = "", reason: String = ""): TaskCheckpoint? {
        val current = store ?: return null
        val checkpoint = safe { current.cancel(taskId, stage, reason) } ?: return null
        AppRuntimeLog.log("task_cancelled", tag = TAG, fields = fieldsOf(checkpoint))
        return checkpoint
    }

    fun resume(taskId: String): TaskCheckpoint? {
        val current = store ?: return null
        val before = current.load(taskId)
        val checkpoint = safe { current.resume(taskId) }
        if (checkpoint == null) {
            AppRuntimeLog.log(
                "task_resume_rejected",
                level = "WARN",
                tag = TAG,
                fields = mapOf(
                    "taskId" to taskId,
                    "workflow" to before?.workflow,
                    "status" to before?.status,
                    "errorCode" to before?.errorCode,
                    "resumable" to before?.canResume,
                ),
            )
            return null
        }
        AppRuntimeLog.log(
            "task_resumed",
            tag = TAG,
            fields = fieldsOf(checkpoint, mapOf("previousStatus" to before?.status)),
        )
        return checkpoint
    }

    @Suppress("LongParameterList")
    fun failActive(
        workflow: String,
        correlationId: String?,
        code: String,
        retryable: Boolean,
        message: String,
        stage: String,
    ): TaskCheckpoint? {
        val current = store ?: return null
        val active = current.findActive(workflow, correlationId) ?: return null
        val checkpoint = safe { current.fail(active.taskId, code, retryable, message, stage, null) } ?: return null
        AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(checkpoint))
        return checkpoint
    }

    fun cancelActive(workflow: String, correlationId: String?, stage: String, reason: String): TaskCheckpoint? {
        val current = store ?: return null
        val active = current.findActive(workflow, correlationId) ?: return null
        val checkpoint = safe { current.cancel(active.taskId, stage, reason) } ?: return null
        AppRuntimeLog.log("task_cancelled", tag = TAG, fields = fieldsOf(checkpoint))
        return checkpoint
    }

    /** 没有显式 begin 的短任务失败时补一条幂等重放检查点，保证所有失败任务都能被续跑入口找到。 */
    @Suppress("LongParameterList")
    fun recordFailure(
        workflow: String,
        correlationId: String?,
        stage: String,
        code: String,
        retryable: Boolean,
        message: String,
    ): TaskCheckpoint? {
        val current = store ?: return null
        if (TaskCatalog.spec(workflow).resumeMode != TaskResumeMode.IDEMPOTENT_REPLAY) return null
        val taskId = "$workflow:${correlationId ?: "general"}:replay"
        safe {
            current.begin(
                taskId,
                workflow,
                correlationId,
                "",
                stage,
                mapOf("replay" to "true", "failedStage" to stage),
            )
        } ?: return null
        val failed = safe { current.fail(taskId, code, retryable, message, stage, null) } ?: return null
        AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(failed, mapOf("synthetic" to true)))
        return failed
    }

    fun activeTaskId(workflow: String, correlationId: String?): String? =
        store?.findActive(workflow, correlationId)?.taskId

    fun find(taskId: String): TaskCheckpoint? = store?.load(taskId)

    fun interrupted(workflow: String? = null): List<TaskCheckpoint> =
        store?.list().orEmpty().filter {
            it.status == TaskCheckpoint.STATUS_INTERRUPTED && (workflow == null || it.workflow == workflow)
        }

    fun resumable(workflow: String? = null): List<TaskCheckpoint> =
        store?.list().orEmpty().filter { it.canResume && (workflow == null || it.workflow == workflow) }

    fun list(): List<TaskCheckpoint> = store?.list().orEmpty()

    private fun fieldsOf(checkpoint: TaskCheckpoint, extra: Map<String, Any?> = emptyMap()): Map<String, Any?> =
        linkedMapOf<String, Any?>(
            "taskId" to checkpoint.taskId,
            "workflow" to checkpoint.workflow,
            "stage" to checkpoint.stage,
            "status" to checkpoint.status,
            "attempt" to checkpoint.attempt,
            "resumeMode" to checkpoint.resumeMode,
            "errorCode" to checkpoint.errorCode,
            "retryable" to checkpoint.retryable,
            "done" to checkpoint.done,
            "total" to checkpoint.total,
            "correlationId" to checkpoint.correlationId,
        ).apply { putAll(extra) }

    private fun <T> safe(block: () -> T): T? = try {
        block()
    } catch (e: IOException) {
        AppRuntimeLog.log("task_checkpoint_failed", level = "ERROR", tag = TAG, error = e)
        null
    } catch (e: SecurityException) {
        AppRuntimeLog.log("task_checkpoint_failed", level = "ERROR", tag = TAG, error = e)
        null
    }
}
