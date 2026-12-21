package zcx.datainsight.platform.agent

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class RunTraceTest {

    @Before
    fun setUp() {
        RunTraceStore.resetForTest()
    }

    @After
    fun tearDown() {
        RunTraceStore.resetForTest()
    }

    @Test
    fun `阶段调用与推理按同一份轨迹汇总`() {
        RunTraceStore.begin("run-1")
        RunTraceStore.stage("要点提取", 1, 4, "第 1 块")
        RunTraceStore.stage("撰写", 2, 5, "概述")
        val id = RunTraceStore.callStarted("hy4-flash", 1200, 32768, 2)
        RunTraceStore.callReasoning(id, "先核对数字，")
        RunTraceStore.callReasoning(id, "再写结论。")
        RunTraceStore.callFinished(id, tokens = 321, elapsedMs = 1500, ok = true, attempts = 2)
        val trace = RunTraceStore.snapshot()
        assertEquals("run-1", trace.runId)
        assertEquals("撰写", trace.stage)
        assertEquals(2, trace.done)
        assertEquals(5, trace.total)
        assertEquals(1, trace.calls.size)
        assertEquals(321, trace.totalTokens)
        assertEquals(1, trace.retryCount)
        assertEquals("先核对数字，再写结论。", trace.reasoning)
        assertEquals("撰写", trace.calls.single().stage)
        assertTrue(trace.summaryLine().contains("撰写"))
        assertTrue(trace.summaryLine().contains("1 次调用"))
        assertTrue(trace.summaryLine().contains("思考摘录："))
        assertTrue(trace.reasoningText().startsWith("推理过程：捕获 1 次调用"))
        assertTrue(trace.reasoningText().contains("先核对数字，再写结论。"))
    }

    @Test
    fun `当前阶段供日志与调用轨迹共同读取且结束后清空`() {
        RunTraceStore.begin("run-stage")
        RunTraceStore.stage("门禁修订", 1, 2, "修订")
        assertEquals("门禁修订", RunTraceStore.currentStage())
        RunTraceStore.end()
        assertEquals("", RunTraceStore.currentStage())
    }

    @Test
    fun `未返回推理时明确占位且不编造`() {
        RunTraceStore.begin("run-2")
        val id = RunTraceStore.callStarted("m", 10, 100)
        RunTraceStore.callFinished(id, tokens = null, elapsedMs = 5, ok = false, code = "NETWORK")
        val trace = RunTraceStore.snapshot()
        assertEquals("", trace.reasoning)
        assertTrue(trace.reasoningText().contains("该通道未返回推理内容"))
        assertEquals("NETWORK", trace.calls.single().code)
        assertFalse(trace.calls.single().ok)
    }

    @Test
    fun `end 后模型调用不再污染旧轨迹`() {
        RunTraceStore.begin("run-3")
        val id = RunTraceStore.callStarted("m", 10, 100)
        RunTraceStore.end()
        assertEquals(0, RunTraceStore.callStarted("m", 10, 100))
        RunTraceStore.callReasoning(id, "不应写入")
        assertEquals("", RunTraceStore.snapshot().reasoning)
    }
}
