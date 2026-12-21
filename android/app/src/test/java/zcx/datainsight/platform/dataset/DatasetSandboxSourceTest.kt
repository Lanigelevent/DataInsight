package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * T1c：导入的原件随记录留存，重导用**原件字节**按用户指定的形状重判。
 * 保留期到用户删这份记录为止（删除记录 = 原件一起删，不留孤儿）。
 */
class DatasetSandboxSourceTest {

    @get:Rule
    val temporary = TemporaryFolder()

    private val csv = "门店,销售额\n东店,1200\n西店,900"
    private val sourceName = "销售.txt"

    private fun bytes() = csv.toByteArray()

    @Test
    fun `原件随记录留存，删除记录级联删掉原件`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val ok = sb.import(sourceName, csv, 1000L) as ImportResult.Ok
        assertTrue(sb.attachSource(ok.entry.id, sourceName, bytes()))
        assertTrue("有原件才允许重导", sb.hasSource(ok.entry.id))
        assertTrue("原件字节必须逐字留存", bytes().contentEquals(sb.store.readSource(ok.entry.id)))
        assertEquals(sourceName, sb.store.readSourceName(ok.entry.id))

        assertTrue(sb.remove(ok.entry.id))
        assertFalse(sb.hasSource(ok.entry.id))
        assertFalse("删除后不许留下原件孤儿（会堵死后续导入）", sb.hasAnyFile(ok.entry.id))
    }

    @Test
    fun `按正文与按表格重导都读原件字节，编号与导入时刻不变`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val decided = ImportDecision.decide(sourceName, bytes()).getOrThrow()
        val csvText = (decided as ImportDecision.Table).let { StrictDatasetCsv.encode(it.table.columns, it.table.rows) }
        val ok = sb.import(sourceName, csvText, 1000L) as ImportResult.Ok
        assertTrue(sb.attachSource(ok.entry.id, sourceName, bytes()))

        val asProse = sb.reimport(ok.entry.id, ReimportShape.PROSE) as ImportResult.Ok
        assertEquals("重导后编号不变", ok.entry.id, asProse.entry.id)
        assertEquals("重导后导入时刻不变", 1000L, asProse.entry.importedAt)
        assertTrue("按正文重导后应成为正文记录", asProse.entry.proseChars > 0)
        assertEquals(0, asProse.entry.rows)

        val asTable = sb.reimport(ok.entry.id, ReimportShape.TABLE) as ImportResult.Ok
        assertEquals(ok.entry.id, asTable.entry.id)
        assertEquals(1000L, asTable.entry.importedAt)
        assertEquals("按表格重导后应回到表格记录", 0, asTable.entry.proseChars)
        assertEquals(2, asTable.entry.rows)
        assertTrue("重导不覆盖原件", bytes().contentEquals(sb.store.readSource(ok.entry.id)))
    }

    @Test
    fun `没有保留原件的旧记录拒绝重导且旧内容不动`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val ok = sb.import(sourceName, csv, 1000L) as ImportResult.Ok
        val rejected = sb.reimport(ok.entry.id, ReimportShape.PROSE)
        assertTrue(rejected is ImportResult.Rejected)
        assertTrue((rejected as ImportResult.Rejected).reason.contains("没有保留原件"))
        assertEquals("旧记录内容不动", 2, sb.load(ok.entry.id)?.rows?.size)
    }

    @Test
    fun `表格文件按正文重导被正文路的格式策略拒绝时如实报错`() {
        val sb = DatasetSandbox(temporary.newFolder())
        val ok = sb.import("销售.csv", csv, 1000L) as ImportResult.Ok
        assertTrue(sb.attachSource(ok.entry.id, "销售.csv", bytes()))
        val rejected = sb.reimport(ok.entry.id, ReimportShape.PROSE)
        assertTrue(rejected is ImportResult.Rejected)
        assertTrue((rejected as ImportResult.Rejected).reason.contains("文本导入支持"))
        assertEquals("拒绝时旧记录不动", 2, sb.load(ok.entry.id)?.rows?.size)
    }
}