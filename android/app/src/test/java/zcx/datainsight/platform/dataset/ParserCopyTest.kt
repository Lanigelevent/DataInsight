package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.vendor.stragent.parseXlsx
import zcx.datainsight.vendor.stragent.rowsToTable
import java.io.ByteArrayInputStream

/** 暂抄件（XlsxParser/OdfDocxParser/ZipBudget）冒烟：证明抄走后在本仓编译可达、纯函数行为不变。 */
class ParserCopyTest {
    @Test
    fun `rowsToTable把原始行转成表`() {
        val t = rowsToTable(listOf(listOf("a", "b"), listOf("1", "2")))
        assertEquals(listOf("a", "b"), t.columns)
        assertEquals(listOf(listOf("1", "2")), t.rows)
    }

    @Test
    fun `parseXlsx对非zip流抛错不静默返回空表`() {
        val r = runCatching { parseXlsx(ByteArrayInputStream("not a zip".toByteArray())) }
        assertTrue(r.isFailure)
    }
}