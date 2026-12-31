package zcx.datainsight.presentation.ocr

import zcx.datainsight.copy

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.OcrImages
import zcx.datainsight.platform.OcrPreview
import zcx.datainsight.platform.OcrRetention

/** 1.2.30 M2-2：OCR 预览编辑、三模式确认导入、取消清理与提示清除分支。 */
@RunWith(RobolectricTestRunner::class)
class OcrControllerMoreTest {
    private fun preview(
        uncertain: List<List<Boolean>> = listOf(listOf(true, false)),
        source: String = "${OcrRetention.Prefix}table.png",
    ) = OcrPreview(
        header = listOf("名称", "金额"),
        rows = listOf(listOf("A", "10")),
        uncertain = uncertain,
        source = source,
        notes = emptyList(),
        rawText = "原始识别文字",
    )

    private fun controller(
        state: MutableStateFlow<AppUiState>,
        onImport: (String, String) -> Unit = { _, _ -> },
        onImportProse: suspend (String, String) -> Unit = { _, _ -> },
        onImportMixed: suspend (String, String, String) -> Unit = { _, _, _ -> },
    ) = OcrController(
        stateFlow = state,
        scope = CoroutineScope(Dispatchers.Unconfined),
        app = ApplicationProvider.getApplicationContext<Application>(),
        onImport = onImport,
        onImportProse = onImportProse,
        onImportMixed = onImportMixed,
    )

    private suspend fun waitUntil(tag: String, cond: () -> Boolean) {
        withTimeout(5000) { while (!cond()) delay(10) }
    }

    @Test
    fun `三种确认导入分别调用回调并给出对应回执`() = runBlocking {
        val state = MutableStateFlow(AppUiState(ocrPreview = preview()))
        var table: Pair<String, String>? = null
        var prose: Pair<String, String>? = null
        var mixed: Triple<String, String, String>? = null
        val c = controller(
            state,
            onImport = { n, csv -> table = n to csv },
            onImportProse = { n, text -> prose = n to text },
            onImportMixed = { n, csv, text -> mixed = Triple(n, csv, text) },
        )
        c.confirmOcrImport()
        waitUntil("table notice") { state.value.ocrNotice.isNotBlank() }
        assertTrue(table!!.first.startsWith("图片表格 "))
        assertTrue(table!!.second.contains("名称"))
        assertTrue(state.value.ocrNotice.contains("已按预览表格导入：1 行 × 2 列"))
        assertTrue(state.value.ocrNotice.contains("1 格仍是未确认状态"))
        assertNull(state.value.ocrPreview)

        state.value = AppUiState(ocrPreview = preview())
        c.confirmOcrProseImport()
        waitUntil("prose notice") { state.value.ocrNotice.startsWith("已按预览文字导入") }
        assertTrue(prose!!.first.startsWith("图片文字 "))
        assertEquals("原始识别文字", prose!!.second)
        assertFalse(state.value.ocrNotice.contains("未确认"))
        assertNull(state.value.ocrPreview)

        state.value = AppUiState(ocrPreview = preview())
        c.confirmOcrMixedImport()
        waitUntil("mixed notice") { state.value.ocrNotice.startsWith("已按混合材料导入") }
        assertTrue(mixed!!.first.startsWith("图片混合材料 "))
        assertTrue(mixed!!.second.contains("名称"))
        assertEquals("原始识别文字", mixed!!.third)
        assertTrue(state.value.ocrNotice.contains("1 格仍是未确认状态"))
        assertNull(state.value.ocrPreview)
    }

    @Test
    fun `确认导入回调抛错时给出可见错误`() = runBlocking {
        val state = MutableStateFlow(AppUiState(ocrPreview = preview(uncertain = listOf(listOf(false, false)))))
        val c = controller(state, onImport = { _, _ -> error("boom") })
        c.confirmOcrImport()
        waitUntil("import error") { state.value.ocrError != null }
        assertTrue(state.value.ocrError.orEmpty().contains("预览导入失败"))
        assertNull(state.value.ocrPreview)
    }

    @Test
    fun `编辑单元格 表头 原始文字 增删行都更新预览 空预览时安全`() = runBlocking {
        val state = MutableStateFlow(AppUiState(ocrPreview = preview()))
        val c = controller(state)
        c.editOcrCell(0, 0, "B")
        assertEquals("B", state.value.ocrPreview!!.cell(0, 0))
        assertFalse(state.value.ocrPreview!!.uncertain[0][0])
        c.editOcrHeader(0, "品名")
        assertEquals("品名", state.value.ocrPreview!!.header[0])
        c.editOcrRawText("新文字")
        assertEquals("新文字", state.value.ocrPreview!!.rawText)
        c.addOcrRow()
        assertEquals(2, state.value.ocrPreview!!.rows.size)
        assertEquals(listOf("", ""), state.value.ocrPreview!!.rows[1])
        c.removeOcrRow(0)
        assertEquals(1, state.value.ocrPreview!!.rows.size)
        val before = state.value.ocrPreview
        c.removeOcrRow(99)
        c.editOcrCell(99, 0, "x")
        c.editOcrHeader(99, "x")
        assertEquals(before, state.value.ocrPreview)

        state.value = AppUiState(ocrPreview = null)
        c.editOcrCell(0, 0, "x")
        c.editOcrHeader(0, "x")
        c.editOcrRawText("x")
        c.addOcrRow()
        c.removeOcrRow(0)
        c.cancelOcr()
        c.confirmOcrImport()
        c.confirmOcrProseImport()
        c.confirmOcrMixedImport()
        assertNull(state.value.ocrPreview)
    }

    @Test
    fun `取消预览清掉状态并删掉本机副本 提示可清除`() = runBlocking {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = OcrImages.dir(app).apply { mkdirs() }
        val source = "${OcrRetention.Prefix}cancel.png"
        val file = File(dir, source).apply { writeBytes(byteArrayOf(1, 2, 3)) }
        val state = MutableStateFlow(AppUiState(ocrPreview = preview(source = source), ocrError = "旧错"))
        val c = controller(state)
        c.cancelOcr()
        assertNull(state.value.ocrPreview)
        assertNull(state.value.ocrError)
        waitUntil("pruned") { !file.exists() }

        state.value = AppUiState(ocrNotice = "提示", ocrError = "错")
        c.dismissOcrNotice()
        assertEquals("", state.value.ocrNotice)
        assertNull(state.value.ocrError)
    }

    @Test
    fun `清除留存原图区分空目录与有图`() = runBlocking {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val dir = OcrImages.dir(app).apply { mkdirs() }
        dir.listFiles()?.forEach { it.delete() }
        val state = MutableStateFlow(AppUiState())
        val c = controller(state)
        c.clearOcrImages()
        waitUntil("empty clear") { state.value.ocrNotice.isNotBlank() }
        assertEquals("本机没有留存的识别原图", state.value.ocrNotice)

        val ours = File(dir, "${OcrRetention.Prefix}keep.png").apply { writeBytes(byteArrayOf(1)) }
        val foreign = File(dir, "keep-other.png").apply { writeBytes(byteArrayOf(1)) }
        state.value = AppUiState()
        c.clearOcrImages()
        waitUntil("cleared") { state.value.ocrNotice.startsWith("已清除") }
        assertTrue(state.value.ocrNotice.contains("1 张"))
        assertFalse(ours.exists())
        assertTrue(foreign.exists())
        foreign.delete()
        Unit
    }

    @Test
    fun `resumeOcr 在忙或找不到检查点时直接返回`() {
        val state = MutableStateFlow(AppUiState(ocrBusy = true, ocrError = "旧错"))
        val c = controller(state)
        c.resumeOcr("OCR:none")
        assertEquals("旧错", state.value.ocrError)
        state.value = state.value.copy(ocrBusy = false)
        c.resumeOcr("OCR:none")
        assertNull(state.value.ocrPreview)
        assertNotNull(state.value)
    }
}
