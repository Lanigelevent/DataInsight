package zcx.datainsight

import android.app.Application
import android.os.Looper
import androidx.lifecycle.viewModelScope
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import zcx.datainsight.platform.dataset.DatasetMetricsWording
import zcx.datainsight.platform.dataset.ImportResult

@RunWith(AndroidJUnit4::class)
@Config(sdk = [34])
class SampleImportFlowTest {
    @Test
    fun 空库一键样例先把完整清单快照写入状态再开分析() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        awaitState(vm) { it.agents.isNotEmpty() && it.sandboxDir.isNotBlank() }
        assertTrue(vm.state.value.datasets.isEmpty())
        vm.stateFlow.value = vm.stateFlow.value.copy(datasetQuery = "不会匹配样例")

        vm.importSampleAndAnalyze()
        val done = awaitState(vm) {
            it.agentReport != null || it.agentError != null || it.sampleImportError.isNotBlank()
        }

        assertNull("一键样例不该在清单刷新前开跑：${done.agentError}", done.agentError)
        assertFalse(done.sampleImportError.isNotBlank())
        assertNotNull("一键样例必须产出报告", done.agentReport)
        assertEquals(AppViewModel.SAMPLE_NAME, done.agentReport?.datasetName)
        assertTrue(done.agentReport?.highlights?.isNotEmpty() == true)
        assertEquals("", done.datasetQuery)
        assertTrue(done.datasets.any { it.datasetId == done.selectedDatasetId })
        val sample = done.datasets.first { it.name == AppViewModel.SAMPLE_NAME }
        assertEquals(1, sample.tableCount)
        assertEquals("csv", sample.format)
        assertEquals("表格 1 张", DatasetMetricsWording.shape(sample))
        assertEquals(1, DatasetMetricsWording.effectiveTableTotal(done.datasets))
    }

    @Test
    fun 粘贴表格的提示格式与卡片存储格式一致() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        awaitState(vm) { it.agents.isNotEmpty() && it.sandboxDir.isNotBlank() }
        vm.importDataset("粘贴样本", "门店,销售额\n东城,12800\n西城,9600\n")
        val done = awaitState(vm) {
            it.fileImportNotice.isNotBlank() && it.datasets.any { d -> d.name == "粘贴样本" } || it.runError != null
        }
        assertNull("粘贴导入不应失败：${done.runError}", done.runError)
        assertEquals("已导入《粘贴样本》：表格 1 张，格式 csv", done.fileImportNotice)
        val item = done.datasets.first { it.name == "粘贴样本" }
        assertEquals(1, item.tableCount)
        assertEquals("csv", item.format)
    }

    @Test
    fun 筛选态一键样例的完成帧保留完整清单() {
        val app = ApplicationProvider.getApplicationContext<Application>()
        val vm = AppViewModel(app)
        awaitState(vm) { it.agents.isNotEmpty() && it.sandboxDir.isNotBlank() }
        val hidden = vm.sandbox.import("隐藏数据集", "名称,数值\n甲,1\n", System.currentTimeMillis())
        assertTrue("测试夹具导入失败", hidden is ImportResult.Ok)
        vm.loadDatasets("不会匹配任何数据集")
        awaitState(vm) { it.datasetQuery == "不会匹配任何数据集" && it.datasets.isEmpty() }

        val firstComplete = mutableListOf<AppUiState>()
        val collector = vm.viewModelScope.launch {
            vm.state.collect { state ->
                if (state.sampleImportSucceeded && firstComplete.isEmpty()) firstComplete += state
            }
        }
        vm.importSampleAndAnalyze()
        val done = awaitState(vm) { it.agentReport != null || it.agentError != null }
        collector.cancel()

        assertNull("筛选态一键样例不该失败：${done.agentError}", done.agentError)
        val complete = firstComplete.firstOrNull()
        assertNotNull("没有捕获到样例完成帧", complete)
        assertTrue("完成帧丢了查询未命中的原数据集", complete!!.datasets.any { it.name == "隐藏数据集" })
        assertTrue("完成帧没有样例", complete.datasets.any { it.name == AppViewModel.SAMPLE_NAME })
        assertEquals("", complete.datasetQuery)
    }

    private fun awaitState(vm: AppViewModel, predicate: (AppUiState) -> Boolean): AppUiState {
        val deadline = System.nanoTime() + 30_000_000_000L
        while (System.nanoTime() < deadline) {
            Shadows.shadowOf(Looper.getMainLooper()).idle()
            val state = vm.state.value
            if (predicate(state)) return state
            Thread.sleep(25)
        }
        throw AssertionError("等待状态超时：${vm.state.value}")
    }
}
