package zcx.datainsight.platform.export

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExportFormulaInjectionTest {
    private fun ds() = ExportDataset(
        columns = listOf("名称", "数值"),
        columnTypes = listOf("text", "number"),
        rows = listOf(
            listOf("=1+1", "-42"),
            listOf("+SUM(A1)", "-5"),
            listOf("-2+3", "-99"),
            listOf("@cmd", "-1"),
        ),
    )

    private fun export(format: String): String = String(
        ReportExports.of(format, ReportSanitizer.sanitize("标题", "正文", source = SanitizedSource.REPORT), ds()),
        Charsets.UTF_8,
    )

    @Test
    fun `CSV与TSV导出中和公式前缀且数值负数保持原样`() {
        for (format in listOf("csv", "tsv")) {
            val sep = if (format == "csv") "," else "\t"
            val text = export(format)
            assertTrue("$format 未中和 =：$text", text.contains("'=1+1"))
            assertTrue("$format 未中和 +：$text", text.contains("'+SUM(A1)"))
            assertTrue("$format 未中和 -：$text", text.contains("'-2+3"))
            assertTrue("$format 未中和 @：$text", text.contains("'@cmd"))
            assertTrue("$format 误伤数值负数：$text", text.contains("${sep}-42"))
            assertFalse("$format 不该有裸公式行：$text", text.contains("\n=1+1"))
        }
    }

    @Test
    fun `JSON导出不受表格公式中和影响`() {
        val json = export("json")
        assertTrue(json.contains("\"=1+1\""))
        assertTrue(json.contains("-42"))
    }
}
