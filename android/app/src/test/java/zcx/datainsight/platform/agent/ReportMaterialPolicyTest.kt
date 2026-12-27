package zcx.datainsight.platform.agent

import com.stragent.core.csv.ColumnType
import com.stragent.core.dataset.Dataset
import com.stragent.core.dataset.TextContent
import com.stragent.core.dataset.TextSegment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportMaterialPolicyTest {
    private val table = Dataset(
        name = "table",
        importedAt = 1,
        columns = listOf("项目", "数值"),
        rows = listOf(listOf("甲", "12")),
        columnTypes = listOf(ColumnType.TEXT, ColumnType.NUMBER),
    )
    private val text = TextContent(listOf(TextSegment(1, "正文独有内容", TextSegment.Kind.PARAGRAPH)))

    @Test
    fun `纯表格保持所选 Agent 引擎`() {
        val overrides = mapOf(ReportMaterialPolicy.ENGINE_KEY to "report-deepdive")
        assertEquals(overrides, ReportMaterialPolicy.route(table, "report-deepdive", overrides))
        assertFalse(ReportMaterialPolicy.routed(table, "report-deepdive", overrides))
    }

    @Test
    fun `纯文本强制走正文综述分支`() {
        val overrides = mapOf(ReportMaterialPolicy.ENGINE_KEY to "report-deepdive")
        val routed = ReportMaterialPolicy.route(table.copy(rows = emptyList(), columns = emptyList(), columnTypes = emptyList(), text = text), "report-deepdive", overrides)
        assertEquals("classic", routed[ReportMaterialPolicy.ENGINE_KEY])
        assertTrue(ReportMaterialPolicy.routed(table.copy(rows = emptyList(), columns = emptyList(), columnTypes = emptyList(), text = text), "report-deepdive", overrides))
    }

    @Test
    fun `混合材料也强制走正文综述分支`() {
        val overrides = mapOf(ReportMaterialPolicy.ENGINE_KEY to "editorial-deepdive")
        val mixed = table.copy(text = text)
        val routed = ReportMaterialPolicy.route(mixed, "editorial-deepdive", overrides)
        assertEquals("classic", routed[ReportMaterialPolicy.ENGINE_KEY])
        assertTrue(ReportMaterialPolicy.routed(mixed, "editorial-deepdive", overrides))
    }

    @Test
    fun `已经选择 classic 时不重复标记回落`() {
        val overrides = mapOf(ReportMaterialPolicy.ENGINE_KEY to "classic")
        val mixed = table.copy(text = text)
        assertEquals(overrides, ReportMaterialPolicy.route(mixed, "classic", overrides))
        assertFalse(ReportMaterialPolicy.routed(mixed, "classic", overrides))
    }

    @Test
    fun `含正文材料只提供经典综述并把无效选择纠正为 classic`() {
        val declared = listOf("report-deepdive", "editorial-deepdive")
        assertEquals(listOf("classic"), ReportMaterialPolicy.available(true, declared))
        assertEquals("classic", ReportMaterialPolicy.effective(true, "editorial-deepdive", declared))
        assertTrue(ReportMaterialPolicy.note(true)!!.contains("多 Agent 引擎仅支持纯表格"))
    }

    @Test
    fun `纯表格保留声明引擎且非法选择回落首个`() {
        val declared = listOf("report-standard", "report-deepdive")
        assertEquals(declared, ReportMaterialPolicy.available(false, declared))
        assertEquals("report-deepdive", ReportMaterialPolicy.effective(false, "report-deepdive", declared))
        assertEquals("report-standard", ReportMaterialPolicy.effective(false, "missing", declared))
        assertEquals(null, ReportMaterialPolicy.note(false))
    }

    @Test
    fun `本地模型只提供经典引擎即使纯表格`() {
        val declared = listOf("report-deepdive", "editorial-deepdive")
        assertEquals(listOf("classic"), ReportMaterialPolicy.available(false, declared, localBrief = true))
        assertEquals("classic", ReportMaterialPolicy.effective(false, "report-deepdive", declared, localBrief = true))
        assertTrue(ReportMaterialPolicy.note(false, localBrief = true)!!.contains("本地模型"))
        assertTrue(ReportMaterialPolicy.note(true, localBrief = true)!!.contains("经典简略报告"))
    }
}
