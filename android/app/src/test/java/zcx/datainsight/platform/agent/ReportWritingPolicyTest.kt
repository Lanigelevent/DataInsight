package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReportWritingPolicyTest {
    @Test
    fun `objective requirements are merged without dropping user requirements`() {
        val merged = ReportWritingPolicy.merge(mapOf("analysis.requirements" to "面向管理层"))
        assertTrue(merged.getValue("analysis.requirements").contains("面向管理层"))
        assertTrue(merged.getValue("analysis.requirements").contains("客观"))
        assertTrue(merged.getValue("analysis.requirements").contains("不输出思考过程"))
    }

    @Test
    fun `计算与严格输出口径覆盖真机失败族`() {
        val requirements = ReportWritingPolicy.REQUIREMENTS
        for (anchor in listOf("合计必须覆盖全部项目", "分组与排序必须使用同一口径", "小数加法先统一小数位", "去掉无意义的末尾零", "严格只输出该结构", "报告要点必须逐条回指原材料", "不得把两个事实合并成新的合计", "禁止 Markdown", "禁止引入材料外的数字", "销量或件数", "不得把数据摘要中的内部字段名")) {
            assertTrue("报告口径缺少：$anchor", requirements.contains(anchor))
        }
    }

    @Test
    fun `provider catalog exposes configurable defaults`() {
        val deepseek = ProviderCatalog.of("deepseek")
        assertEquals("深度求索（DeepSeek）", deepseek?.label)
        assertTrue(deepseek!!.baseUrl.startsWith("https://"))
        assertFalse(ProviderCatalog.of("ollama")!!.requiresKey)
    }
}
