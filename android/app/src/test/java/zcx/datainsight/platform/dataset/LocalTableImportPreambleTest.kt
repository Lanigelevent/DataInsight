package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalTableImportPreambleTest {
    @Test
    fun `WDI 前导元数据行被跳过且宽表头完整保留`() {
        val csv = listOf(
            "\uFEFF\"Data Source\",\"World Development Indicators\",",
            " ",
            "\"Last Updated Date\",\"2026-12-16\",",
            " ",
            "\"Country Name\",\"Country Code\",\"Indicator Name\",\"Indicator Code\",\"1960\",\"1961\",\"2025\"",
            "\"Aruba\",\"ABW\",\"GDP (current US$)\",\"NY.GDP.MKTP.CD\",\"\",\"123\",\"456\"",
            "\"Afghanistan\",\"AFG\",\"GDP (current US$)\",\"NY.GDP.MKTP.CD\",\"789\",\"\",\"1011\"",
        ).joinToString("\n")
        val table = LocalTableImport.parse("wb-indicator-gdp.csv", csv.toByteArray(Charsets.UTF_8))
        assertEquals(
            listOf("Country Name", "Country Code", "Indicator Name", "Indicator Code", "1960", "1961", "2025"),
            table.columns,
        )
        assertEquals(2, table.rows.size)
        assertEquals(listOf("Aruba", "ABW", "GDP (current US$)", "NY.GDP.MKTP.CD", "", "123", "456"), table.rows[0])
        assertTrue(table.notes.any { it.contains("已跳过 2 行前导说明") })
    }

    @Test
    fun `普通 CSV 与窄表不误跳表头`() {
        val normal = LocalTableImport.parse("data.csv", "门店,金额\n东店,1200\n西店,800\n".toByteArray(Charsets.UTF_8))
        assertEquals(listOf("门店", "金额"), normal.columns)
        assertEquals(2, normal.rows.size)
        assertTrue(normal.notes.isEmpty())

        val ragged = LocalTableImport.parse("ragged.csv", "a,b,c\n1,2\n3,4,5\n".toByteArray(Charsets.UTF_8))
        assertEquals(listOf("a", "b", "c"), ragged.columns)
        assertTrue(ragged.notes.isEmpty())
    }
}
