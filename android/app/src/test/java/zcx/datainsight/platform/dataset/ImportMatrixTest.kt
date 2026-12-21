package zcx.datainsight.platform.dataset

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * S4-A 夹具矩阵（T-IMPORT-UNCOVERED-1）：缺部件 / 首表为空 / ragged 行 / 数值文本 / GBK。
 * 夹具由 `android/build/s4-fixtures-1.py` 外部构造（不是自写自读）。
 *
 * 期望按路线口径写：**坏文件不冒充空表**、**原件文本不被改形**、**部分处理范围要如实**。
 */
class ImportMatrixTest {

    private fun bytes(name: String): ByteArray = File("src/test/resources/import-matrix/$name").readBytes()

    @Test
    fun `缺部件的 xlsx 给可读错误而不是空表`() {
        val result = runCatching { LocalTableImport.parse("missing.xlsx", bytes("import-missing-part.xlsx")) }
        val error = result.exceptionOrNull()
        assertTrue("缺件必须抛错（不能交回一张空表）：$result", error is IllegalArgumentException)
        val msg = error?.message.orEmpty()
        assertTrue("错误要说明缺什么，现读：$msg", msg.contains("工作表") && msg.contains("部件缺失"))
    }

    @Test
    fun `首表为空时读到后面有数据的表并如实说明`() {
        // 引擎对同一份字节的读数（android/build/s4a-engine-read-2.log）：cols=store|sales，行 east/1200，
        // note「工作表「Empty」是空的，改读「Data」」——下面按这条冻结的引擎读数对齐。
        val table = LocalTableImport.parse("empty-first.xlsx", bytes("import-empty-first.xlsx"), sheetNotes = true)
        assertEquals(listOf("store", "sales"), table.columns)
        assertEquals(listOf(listOf("east", "1200")), table.rows)
        assertTrue(
            "跳过空表那句要与引擎一致，现读：${table.notes}",
            table.notes.contains("工作表「Empty」是空的，改读「Data」"),
        )
        assertTrue("多表提示仍要在，现读：${table.notes}", table.notes.any { it.contains("2 张工作表") && it.contains("其余未导入") })
    }

    @Test
    fun `ragged 行不崩且行宽与表头一致`() {
        // 引擎读数（同一份 s4a-engine-read-2.log）：表体 2 行、行宽都等于表头 3 列——
        // 短行补空、超出的列截掉，而不是整行丢掉。夹具只有表头 + 两行数据，"三行"是把表头数进去的口误。
        val table = LocalTableImport.parse("ragged.csv", bytes("import-ragged.csv"))
        assertEquals(listOf("门店", "金额", "数量"), table.columns)
        assertEquals("两行数据都在（不静默丢行）", 2, table.rows.size)
        assertEquals("短行补空到表头宽度", listOf("东店", "1200", ""), table.rows[0])
        assertEquals("超宽行按表头截断（不丢整行）", listOf("西店", "5400", "3"), table.rows[1])
        assertTrue("所有行都补齐到表头宽度", table.rows.all { it.size == table.columns.size })
    }

    @Test
    fun `数值文本原样保留不改形`() {
        val table = LocalTableImport.parse("num.csv", bytes("import-numtext.csv"))
        assertEquals(listOf("金额", "编号", "比率"), table.columns)
        val row0 = table.rows[0]
        assertEquals("千分位引号里的原文不动", "1,200", row0[0])
        assertEquals("前导零保留（编号 007 不是 7）", "007", row0[1])
        assertEquals("百分号原样", "12.5%", row0[2])
        assertEquals("科学计数法不被展开", "1.5e3", table.rows[1][0])
    }

    @Test
    fun `GBK 文件如实报解码名`() {
        val table = LocalTableImport.parse("gbk.csv", bytes("import-gbk.csv"))
        assertEquals(listOf("门店", "金额"), table.columns)
        assertEquals("gb18030", table.encoding)
        assertTrue(table.rows.any { it.firstOrNull() == "东店" })
    }
}