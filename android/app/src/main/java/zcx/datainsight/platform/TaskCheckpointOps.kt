package zcx.datainsight.platform

/** 检查点状态变换的纯逻辑：盘上同步 store 与内存 cache 共用，避免两套口径分叉。 */
internal object TaskCheckpointOps {
    const val DEFAULT_MAX_RETAINED = 200

    @Suppress("LongParameterList")
    fun begin(
        previous: TaskCheckpoint?,
        taskId: String,
        workflow: String,
        correlationId: String?,
        title: String,
        stage: String,
        metadata: Map<String, String>,
        resumable: Boolean,
        now: Long,
    ): TaskCheckpoint {
        val spec = TaskCatalog.spec(workflow)
        return TaskCheckpoint(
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
    }

    @Suppress("LongParameterList")
    fun stage(
        current: TaskCheckpoint?,
        stage: String,
        done: Long,
        total: Long,
        title: String,
        metadata: Map<String, String>?,
        now: Long,
    ): TaskCheckpoint? = current?.copy(
        stage = stage.ifBlank { current.stage },
        done = done,
        total = total,
        title = title.ifBlank { current.title },
        updatedAt = now,
        metadata = if (metadata == null) current.metadata else current.metadata + metadata,
    )

    fun complete(current: TaskCheckpoint?, metadata: Map<String, String>?, now: Long): TaskCheckpoint? = current?.copy(
        status = TaskCheckpoint.STATUS_COMPLETED,
        errorCode = null,
        retryable = false,
        errorMessage = null,
        updatedAt = now,
        metadata = if (metadata == null) current.metadata else current.metadata + metadata,
    )

    @Suppress("LongParameterList")
    fun fail(
        current: TaskCheckpoint?,
        code: String,
        retryable: Boolean,
        message: String,
        stage: String,
        metadata: Map<String, String>?,
        now: Long,
    ): TaskCheckpoint? {
        if (current == null || current.status == TaskCheckpoint.STATUS_COMPLETED) return current
        return current.copy(
            status = TaskCheckpoint.STATUS_FAILED,
            stage = stage.ifBlank { current.stage },
            errorCode = code,
            retryable = retryable,
            errorMessage = message.take(400),
            updatedAt = now,
            metadata = if (metadata == null) current.metadata else current.metadata + metadata,
        )
    }

    fun cancel(current: TaskCheckpoint?, stage: String, reason: String, now: Long): TaskCheckpoint? {
        if (current == null || current.status == TaskCheckpoint.STATUS_COMPLETED) return current
        return current.copy(
            status = TaskCheckpoint.STATUS_CANCELLED,
            stage = stage.ifBlank { current.stage },
            errorCode = "CANCELLED",
            retryable = false,
            errorMessage = reason.take(400),
            updatedAt = now,
        )
    }

    fun resume(current: TaskCheckpoint?, now: Long): TaskCheckpoint? {
        if (current == null || !current.canResume) return null
        return current.copy(
            status = TaskCheckpoint.STATUS_RUNNING,
            attempt = current.attempt + 1,
            errorCode = null,
            retryable = false,
            errorMessage = null,
            updatedAt = now,
        )
    }

    fun interrupted(current: TaskCheckpoint, now: Long): TaskCheckpoint = current.copy(
        status = TaskCheckpoint.STATUS_INTERRUPTED,
        errorCode = "INTERRUPTED",
        retryable = true,
        errorMessage = "进程在任务完成前退出，可从断点续跑",
        updatedAt = now,
    )

    fun findActive(all: List<TaskCheckpoint>, workflow: String, correlationId: String?): TaskCheckpoint? {
        val running = all.filter {
            it.status == TaskCheckpoint.STATUS_RUNNING &&
                it.workflow == workflow &&
                (correlationId == null || it.correlationId == correlationId)
        }
        return if (correlationId == null) running.singleOrNull() else running.firstOrNull()
    }
}
