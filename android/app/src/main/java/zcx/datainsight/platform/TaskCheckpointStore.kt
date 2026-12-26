package zcx.datainsight.platform

import android.content.Context
import java.io.File
import java.io.IOException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** 任务断点的文件存储：一条任务一个 JSON，原子替换写入，启动时把遗留 RUNNING 收成 INTERRUPTED。 */
@Suppress("TooManyFunctions")
internal class TaskCheckpointStore(
    val dir: File,
    private val maxRetained: Int = TaskCheckpointOps.DEFAULT_MAX_RETAINED,
) {
    private val lock = Any()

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
        val checkpoint = TaskCheckpointOps.begin(
            readFile(fileOf(taskId)), taskId, workflow, correlationId, title, stage, metadata, resumable, now,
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
        val next = TaskCheckpointOps.stage(readFile(fileOf(taskId)), stage, done, total, title, metadata, System.currentTimeMillis())
        if (next != null) write(next)
        next
    }

    fun complete(taskId: String, metadata: Map<String, String>?): TaskCheckpoint? = synchronized(lock) {
        val next = TaskCheckpointOps.complete(readFile(fileOf(taskId)), metadata, System.currentTimeMillis())
        if (next != null) {
            write(next)
            pruneLocked()
        }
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
        val current = readFile(fileOf(taskId))
        val next = TaskCheckpointOps.fail(current, code, retryable, message, stage, metadata, System.currentTimeMillis())
        if (next != null) {
            if (next !== current) write(next)
            if (next.status != current?.status) pruneLocked()
        }
        next
    }

    fun cancel(taskId: String, stage: String, reason: String): TaskCheckpoint? = synchronized(lock) {
        val current = readFile(fileOf(taskId))
        val next = TaskCheckpointOps.cancel(current, stage, reason, System.currentTimeMillis())
        if (next != null) {
            if (next !== current) write(next)
            if (next.status != current?.status) pruneLocked()
        }
        next
    }

    fun resume(taskId: String): TaskCheckpoint? = synchronized(lock) {
        val next = TaskCheckpointOps.resume(readFile(fileOf(taskId)), System.currentTimeMillis())
        if (next != null) write(next)
        next
    }

    fun findActive(workflow: String, correlationId: String?): TaskCheckpoint? = synchronized(lock) {
        TaskCheckpointOps.findActive(list(), workflow, correlationId)
    }

    fun recoverInterrupted(): List<TaskCheckpoint> = synchronized(lock) {
        val now = System.currentTimeMillis()
        val recovered = ArrayList<TaskCheckpoint>()
        for (file in files()) {
            val current = readFile(file) ?: continue
            if (current.status == TaskCheckpoint.STATUS_RUNNING) {
                val next = TaskCheckpointOps.interrupted(current, now)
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
 *
 * 生产运行期（[initialize]）使用内存快照 + 单线程 IO executor 异步落盘：调用点（主线程）只做
 * 内存状态变换与结构化日志，不在主线程碰文件。测试用 [installForTest] 保持同步直写以便现有
 * 断点生命周期断言不受异步调度影响。
 */
@Suppress("TooManyFunctions")
internal object TaskCheckpoints {
    private const val TAG = "task"
    private val lock = Any()
    @Volatile private var store: TaskCheckpointStore? = null
    @Volatile private var executor: ExecutorService? = null
    private val cache = LinkedHashMap<String, TaskCheckpoint>()
    private val dirty = HashSet<String>()

    fun initialize(context: Context) {
        val created = TaskCheckpointStore(File(context.filesDir, "task-checkpoints"))
        val exec = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "task-checkpoints-io").apply { isDaemon = true }
        }
        synchronized(lock) {
            executor?.shutdownNow()
            executor = null
            store = null
            cache.clear()
            dirty.clear()
            // 先把恢复/加载任务排进单线程队列，再发布新 store/executor：调用方一旦读到新 store，
            // 其磁盘写必排在加载之后，不会出现「写先跑、随后被启动扫描误标为中断」的顺序。
            exec.submit {
                val recovered = safe { created.recoverInterrupted() }.orEmpty()
                val all = safe { created.list() }.orEmpty()
                synchronized(lock) {
                    for (checkpoint in all) {
                        if (checkpoint.taskId !in dirty) cache[checkpoint.taskId] = checkpoint
                    }
                    // dirty 只用于防止启动扫描覆盖扫描期间的新状态；加载完成后不再需要，避免长期累积任务号。
                    dirty.clear()
                }
                AppRuntimeLog.log(
                    "task_recovery_scan",
                    tag = TAG,
                    fields = mapOf("interrupted" to recovered.size, "total" to all.size),
                )
                for (checkpoint in recovered) {
                    AppRuntimeLog.log("task_interrupted", level = "WARN", tag = TAG, fields = fieldsOf(checkpoint))
                }
            }
            executor = exec
            store = created
        }
    }

    internal fun installForTest(testStore: TaskCheckpointStore?) {
        synchronized(lock) {
            executor?.shutdownNow()
            executor = null
            store = testStore
            cache.clear()
            dirty.clear()
        }
    }

    /** 测试等待异步初始化/落盘队列清空。 */
    internal fun awaitIdleForTest() {
        val exec = executor ?: return
        runCatching { exec.submit {}.get() }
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
        val exec = executor
        if (exec == null) {
            val previous = current.load(taskId)
            val checkpoint = safe { current.begin(taskId, workflow, correlationId, title, stage, metadata) } ?: return null
            logStarted(checkpoint, previous)
            return checkpoint
        }
        val now = System.currentTimeMillis()
        val (previous, checkpoint) = synchronized(lock) {
            val prev = cache[taskId]
            val next = TaskCheckpointOps.begin(prev, taskId, workflow, correlationId, title, stage, metadata, true, now)
            cache[taskId] = next
            dirty.add(taskId)
            prev to next
        }
        logStarted(checkpoint, previous)
        exec.submit { safe { current.begin(taskId, workflow, correlationId, title, stage, metadata) } }
        return checkpoint
    }

    private fun logStarted(checkpoint: TaskCheckpoint, previous: TaskCheckpoint?) {
        AppRuntimeLog.log(
            "task_started",
            tag = TAG,
            fields = fieldsOf(checkpoint, mapOf("previousStatus" to previous?.status)),
        )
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
        val exec = executor
        if (exec == null) {
            val checkpoint = safe { current.stage(taskId, stage, done, total, title, metadata) } ?: return null
            AppRuntimeLog.log("task_stage", tag = TAG, fields = fieldsOf(checkpoint))
            return checkpoint
        }
        val now = System.currentTimeMillis()
        val checkpoint = synchronized(lock) {
            val next = TaskCheckpointOps.stage(cache[taskId], stage, done, total, title, metadata, now) ?: return null
            cache[taskId] = next
            dirty.add(taskId)
            next
        }
        AppRuntimeLog.log("task_stage", tag = TAG, fields = fieldsOf(checkpoint))
        exec.submit { safe { current.stage(taskId, stage, done, total, title, metadata) } }
        return checkpoint
    }

    fun complete(taskId: String, metadata: Map<String, String>? = null): TaskCheckpoint? {
        val current = store ?: return null
        val exec = executor
        if (exec == null) {
            val checkpoint = safe { current.complete(taskId, metadata) } ?: return null
            AppRuntimeLog.log("task_completed", tag = TAG, fields = fieldsOf(checkpoint))
            return checkpoint
        }
        val checkpoint = synchronized(lock) {
            val next = TaskCheckpointOps.complete(cache[taskId], metadata, System.currentTimeMillis()) ?: return null
            cache[taskId] = next
            dirty.add(taskId)
            pruneCacheLocked()
            next
        }
        AppRuntimeLog.log("task_completed", tag = TAG, fields = fieldsOf(checkpoint))
        exec.submit { safe { current.complete(taskId, metadata) } }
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
        val exec = executor
        if (exec == null) {
            val checkpoint = safe { current.fail(taskId, code, retryable, message, stage, metadata) } ?: return null
            AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(checkpoint))
            return checkpoint
        }
        val checkpoint = synchronized(lock) {
            val prev = cache[taskId]
            val next = TaskCheckpointOps.fail(prev, code, retryable, message, stage, metadata, System.currentTimeMillis())
            if (next == null) return null
            if (next !== prev) cache[taskId] = next
            dirty.add(taskId)
            if (next.status != prev?.status) pruneCacheLocked()
            next
        }
        AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(checkpoint))
        exec.submit { safe { current.fail(taskId, code, retryable, message, stage, metadata) } }
        return checkpoint
    }

    fun cancel(taskId: String, stage: String = "", reason: String = ""): TaskCheckpoint? {
        val current = store ?: return null
        val exec = executor
        if (exec == null) {
            val checkpoint = safe { current.cancel(taskId, stage, reason) } ?: return null
            AppRuntimeLog.log("task_cancelled", tag = TAG, fields = fieldsOf(checkpoint))
            return checkpoint
        }
        val checkpoint = synchronized(lock) {
            val prev = cache[taskId]
            val next = TaskCheckpointOps.cancel(prev, stage, reason, System.currentTimeMillis())
            if (next == null) return null
            if (next !== prev) cache[taskId] = next
            dirty.add(taskId)
            if (next.status != prev?.status) pruneCacheLocked()
            next
        }
        AppRuntimeLog.log("task_cancelled", tag = TAG, fields = fieldsOf(checkpoint))
        exec.submit { safe { current.cancel(taskId, stage, reason) } }
        return checkpoint
    }

    fun resume(taskId: String): TaskCheckpoint? {
        val current = store ?: return null
        val exec = executor
        if (exec == null) {
            val before = current.load(taskId)
            val checkpoint = safe { current.resume(taskId) }
            logResume(taskId, checkpoint, before)
            return checkpoint
        }
        val now = System.currentTimeMillis()
        val (before, checkpoint) = synchronized(lock) {
            val prev = cache[taskId]
            val next = TaskCheckpointOps.resume(prev, now)
            if (next != null) {
                cache[taskId] = next
                dirty.add(taskId)
            }
            prev to next
        }
        logResume(taskId, checkpoint, before)
        if (checkpoint != null) exec.submit { safe { current.resume(taskId) } }
        return checkpoint
    }

    private fun logResume(taskId: String, checkpoint: TaskCheckpoint?, before: TaskCheckpoint?) {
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
            return
        }
        AppRuntimeLog.log(
            "task_resumed",
            tag = TAG,
            fields = fieldsOf(checkpoint, mapOf("previousStatus" to before?.status)),
        )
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
        val active = activeTask(workflow, correlationId) ?: return null
        return fail(active.taskId, code, retryable, message, stage, null)
    }

    fun cancelActive(workflow: String, correlationId: String?, stage: String, reason: String): TaskCheckpoint? {
        val active = activeTask(workflow, correlationId) ?: return null
        return cancel(active.taskId, stage, reason)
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
        val meta = mapOf("replay" to "true", "failedStage" to stage)
        val exec = executor
        if (exec == null) {
            safe { current.begin(taskId, workflow, correlationId, "", stage, meta) } ?: return null
            val failed = safe { current.fail(taskId, code, retryable, message, stage, null) } ?: return null
            AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(failed, mapOf("synthetic" to true)))
            return failed
        }
        val failed = synchronized(lock) {
            val now = System.currentTimeMillis()
            val previous = cache[taskId]
            val started = TaskCheckpointOps.begin(
                previous, taskId, workflow, correlationId, "", stage, meta, true, now,
            )
            val next = TaskCheckpointOps.fail(started, code, retryable, message, stage, null, now) ?: return null
            cache[taskId] = next
            dirty.add(taskId)
            next
        }
        AppRuntimeLog.log("task_failed", level = "ERROR", tag = TAG, fields = fieldsOf(failed, mapOf("synthetic" to true)))
        exec.submit {
            safe {
                current.begin(taskId, workflow, correlationId, "", stage, meta)
                current.fail(taskId, code, retryable, message, stage, null)
            }
        }
        return failed
    }

    fun activeTaskId(workflow: String, correlationId: String?): String? =
        activeTask(workflow, correlationId)?.taskId

    private fun activeTask(workflow: String, correlationId: String?): TaskCheckpoint? {
        val current = store ?: return null
        if (executor == null) return current.findActive(workflow, correlationId)
        return synchronized(lock) { TaskCheckpointOps.findActive(cache.values.toList(), workflow, correlationId) }
    }

    fun find(taskId: String): TaskCheckpoint? {
        val current = store ?: return null
        if (executor == null) return current.load(taskId)
        return synchronized(lock) { cache[taskId] }
    }

    fun interrupted(workflow: String? = null): List<TaskCheckpoint> = list().filter {
        it.status == TaskCheckpoint.STATUS_INTERRUPTED && (workflow == null || it.workflow == workflow)
    }

    fun resumable(workflow: String? = null): List<TaskCheckpoint> =
        list().filter { it.canResume && (workflow == null || it.workflow == workflow) }

    fun list(): List<TaskCheckpoint> {
        val current = store ?: return emptyList()
        if (executor == null) return current.list()
        return synchronized(lock) { cache.values.sortedByDescending { it.updatedAt } }
    }

    private fun pruneCacheLocked() {
        val terminal = cache.values.filter {
            it.status == TaskCheckpoint.STATUS_COMPLETED ||
                it.status == TaskCheckpoint.STATUS_FAILED ||
                it.status == TaskCheckpoint.STATUS_CANCELLED
        }
        if (terminal.size <= TaskCheckpointOps.DEFAULT_MAX_RETAINED) return
        terminal.sortedByDescending { it.updatedAt }
            .drop(TaskCheckpointOps.DEFAULT_MAX_RETAINED)
            .forEach { cache.remove(it.taskId) }
    }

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
