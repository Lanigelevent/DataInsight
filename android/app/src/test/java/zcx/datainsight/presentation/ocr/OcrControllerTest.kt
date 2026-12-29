package zcx.datainsight.presentation.ocr

import android.app.Application
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState

/** I-5（2026-12-29）：OcrController 失败路径直测（来源打不开 / 运行中重入被忽略）。 */
@RunWith(RobolectricTestRunner::class)
class OcrControllerTest {
    private fun controller(state: MutableStateFlow<AppUiState>): OcrController {
        val app = ApplicationProvider.getApplicationContext<Application>()
        return OcrController(
            stateFlow = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            onImport = { _, _ -> },
            onImportProse = { _, _ -> },
            onImportMixed = { _, _, _ -> },
        )
    }

    @Test
    fun `来源打不开时给出可读失败并复位忙位 不产生预览`() = runBlocking {
        val state = MutableStateFlow(AppUiState())
        val controller = controller(state)
        controller.recognizeImage(Uri.parse("content://zcx.datainsight.no-such/1"), true)
        withTimeout(5000) {
            while (state.value.ocrBusy || state.value.ocrError == null) delay(10)
        }
        assertFalse(state.value.ocrBusy)
        assertTrue(state.value.ocrError.orEmpty().isNotBlank())
        assertNull(state.value.ocrPreview)
    }

    @Test
    fun `识别进行中再次触发被忽略 不改状态`() = runBlocking {
        val initial = AppUiState(ocrBusy = true)
        val state = MutableStateFlow(initial)
        val controller = controller(state)
        controller.recognizeImage(Uri.parse("content://anything/1"), true)
        delay(100)
        assertSame(initial, state.value)
        assertNull(state.value.ocrError)
    }
}
