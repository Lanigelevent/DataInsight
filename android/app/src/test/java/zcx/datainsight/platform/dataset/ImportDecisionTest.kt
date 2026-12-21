package zcx.datainsight.platform.dataset

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * S5 拆分后的行为钉：判定链（表格路优先 → 形状闸 → 正文路）与两种回执措辞。
 *
 * 这些读数原来只活在 ViewModel 里（只能上设备看）；抽到纯层后逐条离线可比，
 * 期望值取自设备实测原话与既有样本（批 T1b / S4-A）。
 */
class ImportDecisionTest {

    private fun bytes(name: String): ByteArray = File("src/test/resources/import-matrix/$name").readBytes()

    private fun decision(name: String, text: String): Result<ImportDecision> =
        ImportDecision.decide(name, text.toByteArray(Charsets.UTF_8))

    @Test
    fun `带分隔符的表仍走表格路`() {
        val r = decision("data.csv", "门店,金额\n东店,1200\n西店,5400\n")
        val table = (r.getOrThrow() as ImportDecision.Table).table
        assertEquals(listOf("门店", "金额"), table.columns)
        assertEquals(2, table.rows.size)
        assertEquals("csv", table.format)
    }

    @Test
    fun `txt 里装 CSV 的既有行为不被改坏`() {
        val r = decision("data.txt", "门店\t金额\n东店\t1200\n")
        assertTrue("txt 带分隔符应仍是表格：$r", r.getOrThrow() is ImportDecision.Table)
    }

    @Test
    fun `单列且首行无分隔符的散文改判为正文并带出理由`() {
        val r = decision("prose.txt", "这是一段文字。没有任何逗号。\n第二句也在这里。")
        val prose = r.getOrThrow() as ImportDecision.Prose
        assertTrue("这是按形状判据改判的（表格路其实读得出）", prose.reclassified)
        assertTrue("改判要带出按哪条判的：${prose.tableRefusal}", prose.tableRefusal.orEmpty().contains("首行无分隔符"))
        assertTrue(prose.prose.content.segments.isNotEmpty())
    }

    @Test
    fun `docx 表与正文并存时判为混合`() {
        val r = ImportDecision.decide("import-prose.docx", File("src/test/resources/import-prose.docx").readBytes()).getOrThrow()
        assertTrue("应判混合：$r", r is ImportDecision.Mixed)
        r as ImportDecision.Mixed
        assertEquals("表半：2 列", 2, r.table.columns.size)
        assertTrue("表半要有数据行", r.table.rows.isNotEmpty())
        assertTrue("正文半要有段落", r.prose.content.segments.isNotEmpty())
    }

    @Test
    fun `只有表格的 docx 保持表格路`() {
        val r = ImportDecision.decide("tableonly.docx", File("src/test/resources/import-prose-tableonly.docx").readBytes()).getOrThrow()
        assertTrue("纯表 docx 仍走表格（T3-b 只抢双内容那一格）：$r", r is ImportDecision.Table)
    }

    @Test
    fun `表格路真的拒绝时正文路顶上且回执来源不同`() {
        /* md 里没有管道表 ⇒ 表格路拒；首个非空行带分隔符 ⇒ 形状闸**不**改判，
         * 只由"表格路失败"这一支接住 ⇒ 回执必须说"表格路读不出"，不能写成"判为正文"。 */
        val r = decision("notes.md", "门店,金额（这行不是表）\n正文第二行。\n")
        val payload = r.getOrThrow()
        assertTrue("应落到正文路：$payload", payload is ImportDecision.Prose)
        payload as ImportDecision.Prose
        assertTrue("表格路读不出与改判必须分开：reclassified=${payload.reclassified}", !payload.reclassified)
        assertTrue("拒绝原因要带出去：${payload.tableRefusal}", !payload.tableRefusal.isNullOrBlank())
    }

    @Test
    fun `两条都拒绝时交回表格路的原因`() {
        val r = ImportDecision.decide("scan.pdf", "%PDF-1.7 假字节".toByteArray())
        assertTrue(r.isFailure)
        assertTrue("坏 PDF 必须拒且给出解析器原因：${r.exceptionOrNull()?.message}", !r.exceptionOrNull()?.message.isNullOrBlank())
    }

    @Test
    fun `缺部件的 xlsx 原因原样交回`() {
        val r = ImportDecision.decide("missing.xlsx", bytes("import-missing-part.xlsx"))
        assertTrue(r.isFailure)
        assertTrue(
            "坏件要报部件缺失而不是被折成别的形状：${r.exceptionOrNull()?.message}",
            r.exceptionOrNull()!!.message!!.contains("部件缺失"),
        )
    }

    @Test
    fun `表格回执与设备原话同形（含提示条数与原文）`() {
        val text = "门店,金额\n东店,1200\n西店,5400\n"
        val gbk = File("src/test/resources/import-matrix/import-gbk.csv").readBytes()
        val table = (ImportDecision.decide("import-gbk.csv", gbk).getOrThrow() as ImportDecision.Table).table
        assertEquals(
            "已导入《import-gbk.csv》：2 行 × 2 列，格式 csv；1 条提示：文件按 gb18030 解码（不是 UTF-8）",
            ImportWording.table("import-gbk.csv", table),
        )
        val plain = (ImportDecision.decide("data.csv", text.toByteArray()).getOrThrow() as ImportDecision.Table).table
        assertEquals("已导入《data.csv》：2 行 × 2 列，格式 csv", ImportWording.table("data.csv", plain))
    }

    @Test
    fun `正文回执两种来路各说各的话`() {
        val prose = LocalTextImport.parse("p.txt", "一段正文。另一句。".toByteArray())
        val text = prose.content.segments.joinToString("\n\n") { it.text }
        val reclassified = ImportWording.prose(
            "p.txt",
            ImportDecision.Prose(prose, "首行无分隔符", reclassified = true),
            text,
            1,
        )
        assertTrue("改判这句要与设备读数同形：$reclassified", reclassified.contains("（判为正文：首行无分隔符）"))
        val refused = ImportWording.prose(
            "p.txt",
            ImportDecision.Prose(prose, "表格没有数据行", reclassified = false),
            text,
            1,
        )
        assertTrue("拒绝那句不许说成改判：$refused", refused.contains("（表格路读不出：表格没有数据行）"))
        assertTrue(reclassified.contains("；确定性分析可看，未接模型"))
    }
}