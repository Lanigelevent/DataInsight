package zcx.datainsight.presentation.ocr


import zcx.datainsight.copy
import android.app.Application
import android.net.Uri
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.AppRuntimeLog
import zcx.datainsight.platform.Inbox
import zcx.datainsight.platform.OcrCsv
import zcx.datainsight.platform.OcrImages
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.OcrRecognize
import zcx.datainsight.platform.OcrRetention
import zcx.datainsight.platform.OcrTable
import zcx.datainsight.platform.TaskCheckpoints
import zcx.datainsight.platform.WorkflowErrors

internal class OcrController(
    private val stateFlow: MutableStateFlow<AppUiState>,
    private val scope: CoroutineScope,
    private val app: Application,
    private val onImport: (String, String) -> Unit,
    private val onImportProse: suspend (String, String) -> Unit,
    private val onImportMixed: suspend (String, String, String) -> Unit,
) {
    fun recognizeImage(uri: Uri, chinese: Boolean) {
        if (stateFlow.value.ocrBusy) return
        scope.launch {
            AppRuntimeLog.log("ocr_started", fields = mapOf("chinese" to chinese))
            stateFlow.update { it.copy(ocrBusy = true, ocrError = null, ocrNotice = "", ocrPreview = null) }
            var stored: String? = null
            var taskId: String? = null
            var failure: String? = null
            try {
                /* I-7（2026-12-29）：显示名/体积查询走 IO（Provider 可能跨进程）。 */
                val (title, size) = withContext(Dispatchers.IO) {
                    Inbox.displayName(app, uri) to imageSize(uri)
                }
                stored = withContext(Dispatchers.IO) {
                    val input = app.contentResolver.openInputStream(uri)
                        ?: error("这个图片来源打不开（没有可读的输入流），请换一个文件管理器再试")
                    input.use { OcrImages.store(app, it, OcrImages.suggestedName(title), size) }
                }
                taskId = "OCR:$stored"
                TaskCheckpoints.begin(
                    taskId = taskId,
                    workflow = "OCR",
                    correlationId = stored,
                    stage = "recognize",
                    metadata = mapOf("source" to stored!!, "chinese" to chinese.toString()),
                )
                failure = recognizeStored(stored!!, chinese, taskId)
            } catch (e: CancellationException) {
                AppRuntimeLog.log("ocr_cancelled", fields = mapOf("chinese" to chinese), error = e)
                WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "recognize",
                    cause = e,
                    userMessage = "图片识别已取消",
                    correlationId = stored,
                )
                throw e
            } catch (e: Exception) {
                if (taskId == null) {
                    stored?.let { name ->
                        withContext(Dispatchers.IO) { OcrImages.pruneNames(OcrImages.dir(app), listOf(name)) }
                    }
                }
                val reported = WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "recognize",
                    cause = e,
                    userMessage = e.message ?: "识别失败",
                    correlationId = stored,
                    fields = mapOf("chinese" to chinese),
                )
                failure = reported.userMessage
                AppRuntimeLog.log("ocr_failed", level = "ERROR", fields = mapOf("chinese" to chinese), error = e)
            }
            stateFlow.update { it.copy(ocrBusy = false, ocrError = failure) }
        }
    }

    private suspend fun recognizeStored(stored: String, chinese: Boolean, taskId: String): String? {
        return try {
            val (grid, rawText) = withContext(Dispatchers.IO) {
                val recognized = OcrRecognize.recognize(app, File(OcrImages.dir(app), stored), chinese)
                if (recognized.blocks.isEmpty()) error(OcrRecognize.EMPTY_NOTE)
                OcrTable.build(recognized.blocks) to recognized.fullText.trim()
            }
            stateFlow.update { it.copy(ocrPreview = OcrPreview.of(grid, stored!!, rawText)) }
            TaskCheckpoints.stage(taskId, "preview", title = "识别完成")
            TaskCheckpoints.complete(taskId, metadata = mapOf("rows" to grid.rows.size.toString(), "columns" to grid.columns.toString()))
            AppRuntimeLog.log(
                "ocr_finished",
                fields = mapOf("chinese" to chinese, "rows" to grid.rows.size, "columns" to grid.columns, "ok" to true),
            )
            null
        } catch (e: CancellationException) {
            throw e
        } catch (e: OutOfMemoryError) {
            AppRuntimeLog.log("ocr_failed", level = "ERROR", fields = mapOf("chinese" to chinese), error = e)
            WorkflowErrors.report(
                workflow = "OCR",
                stage = "recognize",
                cause = null,
                userMessage = "图片过大，识别时内存不足：请先裁剪或缩小后再试",
                correlationId = stored,
                retryable = true,
                fields = mapOf("chinese" to chinese),
            ).userMessage
        } catch (e: Exception) {
            AppRuntimeLog.log("ocr_failed", level = "ERROR", fields = mapOf("chinese" to chinese), error = e)
            WorkflowErrors.report(
                workflow = "OCR",
                stage = "recognize",
                cause = e,
                userMessage = e.message ?: "识别失败",
                correlationId = stored,
                retryable = true,
                fields = mapOf("chinese" to chinese),
            ).userMessage
        }
    }

    /** 从失败/中断的检查点续跑 OCR：识别源图已留在私有留存目录，不需要用户重新选图。 */
    fun resumeOcr(taskId: String) {
        if (stateFlow.value.ocrBusy) return
        val checkpoint = TaskCheckpoints.find(taskId) ?: return
        if (checkpoint.workflow != "OCR") return
        val source = checkpoint.metadata["source"] ?: return
        val chinese = checkpoint.metadata["chinese"]?.toBooleanStrictOrNull() ?: true
        TaskCheckpoints.resume(taskId) ?: return
        scope.launch {
            stateFlow.update { it.copy(ocrBusy = true, ocrError = null, ocrNotice = "", ocrPreview = null) }
            AppRuntimeLog.log("ocr_resumed", fields = mapOf("taskId" to taskId, "chinese" to chinese))
            var failure: String? = null
            try {
                failure = recognizeStored(source, chinese, taskId)
            } catch (e: CancellationException) {
                AppRuntimeLog.log("ocr_cancelled", fields = mapOf("chinese" to chinese), error = e)
                WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "recognize",
                    cause = e,
                    userMessage = "图片识别已取消",
                    correlationId = source,
                )
                throw e
            } catch (e: Exception) {
                val reported = WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "recognize",
                    cause = e,
                    userMessage = e.message ?: "识别失败",
                    correlationId = source,
                    fields = mapOf("chinese" to chinese),
                )
                failure = reported.userMessage
                AppRuntimeLog.log("ocr_failed", level = "ERROR", fields = mapOf("chinese" to chinese), error = e)
            }
            stateFlow.update { it.copy(ocrBusy = false, ocrError = failure) }
        }
    }

    /** 查图片字节数；查不到给 0（体积上限由复制过程自己把守，不靠这一格）。 */
    private fun imageSize(uri: Uri): Long = runCatching {
        app.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            val index = cursor.getColumnIndex(android.provider.OpenableColumns.SIZE)
            if (index >= 0 && cursor.moveToFirst()) cursor.getLong(index) else 0L
        } ?: 0L
    }.getOrDefault(0L)

    fun editOcrCell(row: Int, col: Int, text: String) {
        stateFlow.update { it.copy(ocrPreview = it.ocrPreview?.withCell(row, col, text)) }
    }

    fun editOcrHeader(col: Int, text: String) {
        stateFlow.update { it.copy(ocrPreview = it.ocrPreview?.withHeader(col, text)) }
    }

    fun editOcrRawText(text: String) {
        stateFlow.update { it.copy(ocrPreview = it.ocrPreview?.withRawText(text)) }
    }

    fun addOcrRow() {
        stateFlow.update { it.copy(ocrPreview = it.ocrPreview?.withRowAdded()) }
    }

    fun removeOcrRow(row: Int) {
        stateFlow.update { it.copy(ocrPreview = it.ocrPreview?.withRowRemoved(row)) }
    }

    /** 放弃这一轮：预览清掉，副本删掉（没读出来的图没有留下的理由）。 */
    fun cancelOcr() {
        val preview = stateFlow.value.ocrPreview ?: return
        stateFlow.update { it.copy(ocrPreview = null, ocrError = null) }
        scope.launch(Dispatchers.IO) {
            try {
                OcrImages.pruneNames(OcrImages.dir(app), listOf(preview.source))
            } catch (e: Exception) {
                WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "cancel_prune",
                    cause = e,
                    userMessage = "清理识别副本失败",
                    correlationId = preview.source,
                )
            }
        }
    }

    private enum class OcrImportMode { TABLE, PROSE, MIXED }

    /** 确认导入表格；未确认格在回执里点名，不悄悄当成已核对。 */
    fun confirmOcrImport() = confirm(OcrImportMode.TABLE)

    /** 确认导入 OCR 原始文字，进入正文分析链。 */
    fun confirmOcrProseImport() = confirm(OcrImportMode.PROSE)

    /** 确认导入表格与文字的混合材料，两类内容都保留。 */
    fun confirmOcrMixedImport() = confirm(OcrImportMode.MIXED)

    private fun confirm(mode: OcrImportMode) {
        val preview = stateFlow.value.ocrPreview ?: return
        val left = preview.unconfirmed()
        val csv = OcrCsv.render(preview.header, preview.rows)
        AppRuntimeLog.log(
            "ocr_import_confirmed",
            fields = mapOf(
                "mode" to mode.name.lowercase(),
                "rows" to preview.rows.size,
                "columns" to preview.columns,
                "chars" to preview.rawText.length,
                "unconfirmed" to left,
            ),
        )
        stateFlow.update { it.copy(ocrPreview = null) }
        scope.launch {
            try {
                withContext(Dispatchers.IO) { OcrImages.pruneNames(OcrImages.dir(app), listOf(preview.source)) }
                val name = ocrDatasetName(preview.source, mode)
                when (mode) {
                    OcrImportMode.TABLE -> onImport(name, csv)
                    OcrImportMode.PROSE -> onImportProse(name, preview.rawText)
                    OcrImportMode.MIXED -> onImportMixed(name, csv, preview.rawText)
                }
                val notice = when (mode) {
                    OcrImportMode.TABLE -> "已按预览表格导入：${preview.rows.size} 行 × ${preview.columns} 列"
                    OcrImportMode.PROSE -> "已按预览文字导入：${preview.rawText.length} 字"
                    OcrImportMode.MIXED -> "已按混合材料导入：${preview.rows.size} 行 × ${preview.columns} 列 ＋ ${preview.rawText.length} 字"
                } + if (left > 0 && mode != OcrImportMode.PROSE) "；其中 $left 格仍是未确认状态，建议核对后再拿去分析" else ""
                stateFlow.update { it.copy(ocrNotice = notice) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "import",
                    cause = e,
                    userMessage = "预览导入失败：${e.message ?: e.javaClass.simpleName}",
                    correlationId = preview.source,
                    fields = mapOf("mode" to mode.name.lowercase()),
                )
                stateFlow.update { it.copy(ocrError = failure.userMessage) }
            }
        }
    }

    /** 数据集名：带上时间戳尾巴，同一张图重跑两次不会撞名。 */
    private fun ocrDatasetName(source: String, mode: OcrImportMode): String =
        when (mode) {
            OcrImportMode.TABLE -> "图片表格 "
            OcrImportMode.PROSE -> "图片文字 "
            OcrImportMode.MIXED -> "图片混合材料 "
        } + source.removePrefix(OcrRetention.Prefix).substringBeforeLast('.')

    fun dismissOcrNotice() {
        stateFlow.update { it.copy(ocrNotice = "", ocrError = null) }
    }

    /** 设置页那个「清除已存图片」：只清我们自己那一份，返回删掉几张。 */
    fun clearOcrImages() {
        scope.launch(Dispatchers.IO) {
            try {
                val removed = OcrImages.clearAll(OcrImages.dir(app))
                stateFlow.update { it.copy(ocrNotice = if (removed > 0) "已清除 $removed 张留存的原图" else "本机没有留存的识别原图") }
            } catch (e: Exception) {
                val failure = WorkflowErrors.report(
                    workflow = "OCR",
                    stage = "clear_images",
                    cause = e,
                    userMessage = "清除留存原图失败：${e.message ?: e.javaClass.simpleName}",
                )
                stateFlow.update { it.copy(ocrError = failure.userMessage) }
            }
        }
    }
}
