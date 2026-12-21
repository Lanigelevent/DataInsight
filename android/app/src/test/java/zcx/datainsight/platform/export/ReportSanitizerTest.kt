package zcx.datainsight.platform.export

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.ExportFileResult
import java.io.ByteArrayInputStream
import java.io.File
import java.util.zip.ZipInputStream

/**
 * MA-3.2 的对账尺子：脱敏 DTO 的形态、命中计数、幂等与"干净输入不被误杀"，以及
 * 导出件里**真的不再出现原文 PII**（md/html 直接搜字节，docx/xlsx 解包后搜 XML）。
 */
class ReportSanitizerTest {

    private val secrets = listOf("s3cr3t-token-value")

    private val dirty = """
        # 客户回访
        电话 13800138000，证件 110101199003071234，邮箱 a.b@example.com
        卡号 4111111111111111，金额 ¥1,200.50
        password=hunter2
        Bearer abc.def.ghi
        令牌 s3cr3t-token-value
    """.trimIndent()

    @Test
    fun `五类 PII 与凭据都按已知形态替换并计数`() {
        val doc = ReportSanitizer.sanitize("客户回访", dirty, secrets, source = SanitizedSource.REPORT)
        for (raw in listOf(
            "13800138000", "110101199003071234", "a.b@example.com",
            "4111111111111111", "¥1,200.50", "hunter2", "abc.def.ghi", "s3cr3t-token-value",
        )) {
            assertFalse("原文还在脱敏件里：$raw", doc.markdown.contains(raw))
        }
        assertTrue(doc.markdown.contains("[手机号]"))
        assertTrue(doc.markdown.contains("[身份证号]"))
        assertTrue(doc.markdown.contains("[邮箱]"))
        assertTrue(doc.markdown.contains("[银行卡]"))
        assertTrue(doc.markdown.contains("[金额]"))
        assertTrue(doc.markdown.contains("password=***"))
        assertTrue(doc.markdown.contains("Bearer ***"))

        val counts = doc.summary.counts
        assertEquals(3, doc.summary.credentialHits)
        assertEquals(5, doc.summary.piiHits)
        assertEquals(1, counts["手机号"])
        assertEquals(1, counts["身份证号"])
        assertEquals(1, counts["邮箱"])
        assertEquals(1, counts["银行卡"])
        assertEquals(1, counts["金额"])
        assertEquals(8, doc.summary.totalHits)
        assertEquals("已脱敏 8 处（凭据 3 / 手机号 1 / 身份证号 1 / 邮箱 1 / 银行卡 1 / 金额 1）", doc.summary.headline)
    }

    @Test
    fun `标题同样过尺子且计数与正文相加`() {
        val doc = ReportSanitizer.sanitize("回访 13800138000", "正文没有敏感形态", source = SanitizedSource.REPORT)
        assertEquals("回访 [手机号]", doc.title)
        assertEquals(1, doc.summary.totalHits)
        assertEquals(1, doc.summary.counts["手机号"])
    }

    @Test
    fun `干净输入零命中且字节不变`() {
        val clean = "东店 = 2710.0（2 行）\n行均 1355.0"
        val doc = ReportSanitizer.sanitize("真机回归样本", clean, secrets, source = SanitizedSource.REPORT)
        assertEquals(clean, doc.markdown)
        assertEquals("真机回归样本", doc.title)
        assertEquals(0, doc.summary.totalHits)
        assertEquals("未命中已知凭据或 PII 形态", doc.summary.headline)
    }

    @Test
    fun `脱敏幂等：第二次不再命中也不再改字`() {
        val once = ReportSanitizer.sanitize("客户回访", dirty, secrets, source = SanitizedSource.REPORT)
        val twice = ReportSanitizer.sanitize(once.title, once.markdown, secrets, source = SanitizedSource.REPORT)
        assertEquals(once.markdown, twice.markdown)
        assertEquals(0, twice.summary.totalHits)
    }

    @Test
    fun `自定义词单独计数且进分类明细`() {
        val doc = ReportSanitizer.sanitize(
            "清单",
            "华强北的门店与华强北的仓库",
            customTerms = listOf("华强北"),
            source = SanitizedSource.REPORT,
        )
        assertEquals(2, doc.summary.customTermHits)
        assertEquals(2, doc.summary.totalHits)
        assertEquals(0, doc.summary.piiHits)
        assertEquals(2, doc.summary.counts["自定义词"])
        assertEquals("已脱敏 2 处（自定义词 2）", doc.summary.headline)
    }

    @Test
    fun `边界句永不让位给匿名承诺`() {
        assertTrue(SanitizationSummary.Caveat.contains("不保证匿名"))
        assertTrue(SanitizationSummary.RawDataNote.contains("未做脱敏"))
        assertTrue(SanitizationSummary.RawDataNote.contains("不保证匿名"))
    }

    @Test
    fun `数据表只脱敏名字且回执不冒充报告脱敏`() {
        val doc = ReportSanitizer.dataTable("客户 13800138000")
        assertEquals("客户 [手机号]", doc.title)
        assertEquals("", doc.markdown)
        assertEquals(SanitizedSource.DATA_TABLE, doc.summary.source)
        assertEquals("", doc.preview)
    }

    @Test
    fun `分享链接不再过预览而报告文本要过`() {
        assertTrue(ShareTextPolicy.isPrebuiltLink("datainsight://share#v=1&d=x"))
        assertFalse(ShareTextPolicy.isPrebuiltLink("# 报告\n正文"))
    }

    @Test
    fun `回执安全行顺序固定且数据表单独声明`() {
        val doc = ReportSanitizer.sanitize("t", "邮箱 a.b@example.com", source = SanitizedSource.REPORT)
        val report = ExportFileResult("md", "di-t.md", "text/markdown", 1, File("x"), "t", sanitization = doc.summary)
        assertEquals(listOf(doc.summary.headline, doc.summary.caveat), report.safetyLines)
        val raw = ExportFileResult("csv", "di-t.csv", "text/csv", 1, File("x"), "t", rawData = true)
        assertEquals(listOf(SanitizationSummary.RawDataNote), raw.safetyLines)
        val xlsx = ExportFileResult("xlsx", "di-t.xlsx", "application/x", 1, File("x"), "t", sanitization = doc.summary, rawData = true)
        assertEquals(
            listOf("报告页：${doc.summary.headline}", SanitizationSummary.RawDataNote, doc.summary.caveat),
            xlsx.safetyLines,
        )
    }

    @Test
    fun `导出件里搜不到原文 PII（md html docx xlsx 逐种）`() {
        val doc = ReportSanitizer.sanitize("客户回访", dirty, secrets, source = SanitizedSource.REPORT)
        val dataset = ExportDataset(
            columns = listOf("门店", "销售额"),
            columnTypes = listOf("text", "number"),
            rows = listOf(listOf("东店", "2710"), listOf("西店", "1740")),
            delimiter = ",",
        )
        val needles = listOf("13800138000", "110101199003071234", "a.b@example.com", "s3cr3t-token-value")
        for (id in listOf("md", "html", "docx", "xlsx")) {
            val bytes = ReportExports.of(id, doc, dataset)
            val surface = if (id == "docx" || id == "xlsx") unzipText(bytes) else String(bytes, Charsets.UTF_8)
            for (needle in needles) {
                assertFalse("$id 的导出件里仍有原文：$needle", surface.contains(needle))
            }
        }
    }

    private fun unzipText(bytes: ByteArray): String {
        val out = StringBuilder()
        ZipInputStream(ByteArrayInputStream(bytes)).use { zip ->
            while (true) {
                val entry = zip.nextEntry ?: break
                out.append(String(zip.readBytes(), Charsets.UTF_8))
            }
        }
        return out.toString()
    }
}