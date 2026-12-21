package zcx.datainsight.platform

import java.io.IOException
import kotlinx.coroutines.CancellationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.action.ActionTargetBusyException
import zcx.datainsight.platform.action.DataActionTarget
import zcx.datainsight.platform.action.DataActionTargetType
import zcx.datainsight.platform.agent.LlmTransportException

class WorkflowErrorsTest {

    @Test
    fun `模型传输错误按原因分类且可重试`() {
        val server = WorkflowErrors.classify(LlmTransportException("模型通道返回 HTTP 503"))
        assertEquals("SERVER", server.code)
        assertTrue(server.retryable)
        assertTrue(server.nextStep.contains("稍后重试"))

        val auth = WorkflowErrors.classify(LlmTransportException("模型通道返回 HTTP 401"))
        assertEquals("AUTH", auth.code)
        assertFalse(auth.retryable)
        assertTrue(auth.nextStep.contains("Key"))

        val timeout = WorkflowErrors.classify(LlmTransportException("模型调用超时（超过 12 分钟未返回）"))
        assertEquals("TIMEOUT", timeout.code)
        assertTrue(timeout.retryable)

        val rate = WorkflowErrors.classify(LlmTransportException("模型通道返回 HTTP 429"))
        assertEquals("RATE_LIMIT", rate.code)
        assertTrue(rate.retryable)
    }

    @Test
    fun `取消不算错误而忙目标可重试`() {
        val cancelled = WorkflowErrors.classify(CancellationException("stop"))
        assertEquals("CANCELLED", cancelled.code)
        assertFalse(cancelled.retryable)

        val busy = WorkflowErrors.classify(ActionTargetBusyException(DataActionTarget(DataActionTargetType.DATASET, "id")))
        assertEquals("BUSY", busy.code)
        assertTrue(busy.retryable)
    }

    @Test
    fun `本地IO与解析错误分档且不冒充网络错误`() {
        assertEquals("STORAGE", WorkflowErrors.classify(IOException("disk full")).code)
        val parse = WorkflowErrors.classify(IllegalArgumentException("bad json"))
        assertEquals("PARSE", parse.code)
        assertFalse(parse.retryable)
        assertEquals("INTERNAL", WorkflowErrors.classify(IllegalStateException("boom")).code)
    }

    @Test
    fun `report 汇总成结构化失败并保留 correlationId`() {
        val failure = WorkflowErrors.report(
            workflow = "EXPORT_FILE",
            stage = "write",
            cause = IOException("disk full"),
            userMessage = "导出失败：存储空间或权限不足",
            correlationId = "report-42",
        )
        assertEquals("EXPORT_FILE", failure.workflow)
        assertEquals("write", failure.stage)
        assertEquals("STORAGE", failure.code)
        assertEquals("report-42", failure.correlationId)
        assertTrue(failure.userMessage.contains("存储空间"))
        assertEquals("IOException", failure.causeType)
    }
}
