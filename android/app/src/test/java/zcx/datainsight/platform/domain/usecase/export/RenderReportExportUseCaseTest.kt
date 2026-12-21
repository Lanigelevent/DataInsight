package zcx.datainsight.platform.domain.usecase.export

import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.export.SanitizationSummary
import zcx.datainsight.platform.export.SanitizedReportDocument
import zcx.datainsight.platform.export.SanitizedSource

class RenderReportExportUseCaseTest {
    private fun document() = SanitizedReportDocument(
        title = "标题",
        markdown = "正文",
        summary = SanitizationSummary(0, 0, 0, emptyMap(), SanitizedSource.REPORT),
    )

    @Test
    fun `Markdown 导出带标题与正文`() {
        val text = String(
            RenderReportExportUseCase().render("md", document(), null),
            Charsets.UTF_8,
        )
        assertTrue(text.contains("# 标题"))
        assertTrue(text.contains("正文"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun `未知格式被拒`() {
        RenderReportExportUseCase().render("no-such-format", document(), null)
    }
}
