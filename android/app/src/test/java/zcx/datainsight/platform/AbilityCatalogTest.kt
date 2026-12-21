package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** 能力目录：客户端拿到的是引擎此刻能做什么，不是写死的清单。 */
class AbilityCatalogTest {
    private fun ability(method: String, description: String = "说明", keywords: List<String> = emptyList()) =
        AbilityDescriptor(
            method = method,
            description = description,
            keywords = keywords,
            params = emptyList(),
            timeoutSeconds = 15,
            execType = "LOCAL",
            confirmRequired = false,
        )

    @Test
    fun `按命名空间与方法名排序`() {
        val catalog = AbilityCatalog(
            listOf(
                ability("insight_list_rows"),
                ability("insight_import_table"),
                ability("stragent_import_table"),
            ),
        )
        assertEquals(
            listOf("insight_import_table", "insight_list_rows", "stragent_import_table"),
            catalog.all.map { it.method },
        )
    }

    @Test
    fun `按方法名取能力`() {
        val catalog = AbilityCatalog(listOf(ability("insight_list_rows")))
        assertNotNull(catalog.byMethod("insight_list_rows"))
        assertNull(catalog.byMethod("nope"))
    }

    @Test
    fun `过滤命中方法名与描述与关键词`() {
        val catalog = AbilityCatalog(
            listOf(
                ability("insight_list_rows", "分页返回原始数据行", listOf("溯源")),
                ability("insight_import_table", "导入一段表格", listOf("CSV")),
            ),
        )
        assertEquals(1, catalog.filter("溯源").size)
        assertEquals(1, catalog.filter("list_rows").size)
        assertEquals(1, catalog.filter("csv").size)
        assertEquals(0, catalog.filter("不存在的词").size)
        assertEquals(2, catalog.filter("").size)
    }

    @Test
    fun `按命名空间分组`() {
        val catalog = AbilityCatalog(
            listOf(
                ability("insight_list_rows"),
                ability("insight_import_table"),
                ability("stragent_import_table"),
            ),
        )
        val groups = catalog.groups()
        assertEquals(2, groups.size)
        assertEquals("insight", groups[0].namespace)
        assertEquals(2, groups[0].abilities.size)
        assertEquals("stragent", groups[1].namespace)
    }

    @Test
    fun `描述的第一句作为卡片摘要`() {
        val descriptor = ability("insight_list_rows", "分页返回数据集的原始数据行。用于核对统计结论。还有更多。")
        assertEquals("分页返回数据集的原始数据行。", descriptor.summary)
    }
}
