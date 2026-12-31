package zcx.datainsight.presentation.localmodel

import zcx.datainsight.copy

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import zcx.datainsight.AppUiState

@RunWith(RobolectricTestRunner::class)
class LocalModelControllerTest {
    private fun setup(): Pair<LocalModelController, MutableStateFlow<AppUiState>> {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val state = MutableStateFlow(AppUiState())
        var refreshed = 0
        val controller = LocalModelController(
            state = state,
            scope = CoroutineScope(Dispatchers.Unconfined),
            app = app,
            onSourcesChanged = { refreshed++ },
        )
        return controller to state
    }

    @Test
    fun `select 不存在的模型给出可读错误`() = runBlocking {
        val (controller, state) = setup()
        controller.select("no-such-model-id")
        withTimeout(5000) { while (state.value.localModelError.isNullOrBlank()) delay(10) }
        assertTrue(state.value.localModelError.orEmpty().contains("模型不在本机目录中"))
    }

    @Test
    fun `正在选择时 select 直接忽略`() {
        val (controller, state) = setup()
        val before = state.value
        state.value = before.copy(localModelBusy = true, localModelError = "旧")
        controller.select("other")
        assertEquals("旧", state.value.localModelError)
    }

    @Test
    fun `选择当前已选模型直接忽略`() {
        val (controller, state) = setup()
        state.value = state.value.copy(selectedLocalModelId = "same", localModelError = "旧")
        controller.select("same")
        assertEquals("旧", state.value.localModelError)
    }

    @Test
    fun `正在下载时 download 直接忽略`() {
        val (controller, state) = setup()
        state.value = state.value.copy(localModelBusy = true, localModelError = "旧")
        controller.download()
        assertEquals("旧", state.value.localModelError)
    }
}
