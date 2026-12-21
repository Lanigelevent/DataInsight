package zcx.datainsight.platform.data

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import zcx.datainsight.platform.ModelVerifyReport
import zcx.datainsight.platform.agent.Channel
import zcx.datainsight.platform.agent.ModelOption
import zcx.datainsight.platform.domain.model.ExportFormat
import zcx.datainsight.platform.domain.model.ModelChannel
import zcx.datainsight.platform.domain.model.Report
import zcx.datainsight.platform.domain.repository.ExportArtifact

class DelegatingAdaptersTest {
    @Test
    fun `导出适配器只回文件名与大小`() {
        val repo = DelegatingExportRepository(
            reportRenderer = { report, format ->
                ExportArtifact("${report.id}.${format.extension}", "text/markdown", 12L, "预览")
            },
            datasetRenderer = { _, _ -> null },
        )
        val artifact = repo.renderReport(
            Report(id = "r1", datasetId = "ds_1", headline = "标题", body = "正文"),
            ExportFormat.MD,
        )
        assertEquals("r1.md", artifact?.fileName)
        assertEquals(12L, artifact?.bytes)
        assertEquals("预览", artifact?.preview)
        val dataset = zcx.datainsight.platform.domain.model.Dataset(
            id = "ds_1", name = "样例", rows = 1, columns = 1, importedAtMs = 1L,
        )
        assertNull(repo.renderDataset(dataset, ExportFormat.CSV))
    }

    @Test
    fun `模型通道适配器映射通道与自证摘要`() {
        val verify = ModelVerifyReport(
            channel = "local",
            listed = "live",
            listedReason = "",
            candidates = emptyList(),
            skipped = emptyList(),
            tried = 2,
            passed = 1,
            failed = 1,
            unverified = 0,
            maxCandidates = 3,
            note = "自证完成",
            blockedReason = "",
        )
        val repo = DelegatingModelChannelRepository(
            choiceSource = {
                listOf(
                    ModelOption("rule", "不使用 AI 模型", "本机", null, "", true, null),
                    ModelOption("p1", "主模型", "API Key", Channel.OPENAI, "", false, "没配 Key"),
                )
            },
            verifyAccess = { verify },
        )
        val choices = repo.choices()
        assertEquals(2, choices.size)
        assertNull(choices[0].channel)
        assertEquals(ModelChannel.OPENAI, choices[1].channel)
        assertEquals("没配 Key", choices[1].blockedReason)

        val summary = runBlocking { repo.verify("p1") }
        assertEquals(2, summary.tried)
        assertEquals(1, summary.passed)
        assertEquals(1, summary.failed)
        assertEquals("自证完成", summary.note)
    }

    @Test
    fun `分析适配器委托运行与追问`() {
        val repo = DelegatingAnalysisRepository(
            runAnalysis = { datasetId, goal, choices ->
                Report(
                    id = "r1",
                    datasetId = datasetId,
                    headline = goal,
                    body = "choices=${choices.size}",
                )
            },
            followupAnswer = { sessionId, question -> "$sessionId:$question" },
        )
        val report = runBlocking { repo.run("ds_1", "看清趋势", mapOf("role" to "date")) }
        assertEquals("ds_1", report.datasetId)
        assertEquals("看清趋势", report.headline)
        assertEquals("choices=1", report.body)
        assertEquals("s1:为什么", runBlocking { repo.followup("s1", "为什么") })
    }
}
