package zcx.datainsight.platform.dataset

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** S4（T-IMPORT-UNCOVERED-1 ①）：多工作表不再静默只读第一张；单表不得长提示。 */
class LocalTableImportMultiSheetTest {

    private fun bytes(name: String): ByteArray = File("src/test/resources/$name").readBytes()

    @Test
    fun `多工作表导入第一张并如实给出一条提示`() {
        val table = LocalTableImport.parse("multi.xlsx", bytes("import-multisheet.xlsx"), sheetNotes = true)
        assertEquals("xlsx", table.format)
        assertEquals(listOf("store", "sales"), table.columns)
        assertTrue(table.rows.any { it.firstOrNull() == "east" })
        assertTrue(table.notes.any { it.contains("2 张工作表") && it.contains("其余未导入") })
    }

    @Test
    fun `单工作表不产生多表提示`() {
        val table = LocalTableImport.parse("single.xlsx", bytes("import-single.xlsx"), sheetNotes = true)
        assertEquals("xlsx", table.format)
        assertTrue(table.notes.none { it.contains("张工作表") })
        assertEquals(listOf("store", "sales"), table.columns)
    }
}