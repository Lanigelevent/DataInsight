package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 列角色记忆（P1-2）的判据：**按数据集各记各的、空串恢复自动、消失的列会失效**。
 *
 * 记忆只是建议：过滤掉已不存在的列是"旧选择不该把新数据卡死"，
 * 真正的类型校验仍在引擎侧（validateRoleOverride）。
 */
class RoleStoreTest {

    @Test
    fun `记一条选择并按数据集分开`() {
        var memory = emptyMap<String, Map<String, String>>()
        memory = RoleStore.remember(memory, "ds-1", "metric", "销售额")
        memory = RoleStore.remember(memory, "ds-2", "metric", "订单数")
        assertEquals("销售额", memory.getValue("ds-1").getValue("metric"))
        assertEquals("订单数", memory.getValue("ds-2").getValue("metric"))
    }

    @Test
    fun `同一角色再选一次是覆盖`() {
        var memory = RoleStore.remember(emptyMap(), "ds-1", "dimension", "门店")
        memory = RoleStore.remember(memory, "ds-1", "dimension", "品类")
        assertEquals("品类", memory.getValue("ds-1").getValue("dimension"))
        assertEquals(1, memory.getValue("ds-1").size)
    }

    @Test
    fun `空列名恢复自动并清掉空的数据集`() {
        var memory = RoleStore.remember(emptyMap(), "ds-1", "metric", "销售额")
        memory = RoleStore.remember(memory, "ds-1", "metric", "")
        assertFalse(memory.containsKey("ds-1"))
    }

    @Test
    fun `未知角色与空数据集都不落账`() {
        val memory = RoleStore.remember(emptyMap(), "ds-1", "secondDimension", "品类")
        assertTrue(memory.isEmpty())
        assertTrue(RoleStore.remember(emptyMap(), "", "metric", "销售额").isEmpty())
    }

    @Test
    fun `过滤掉画像里已经消失的列`() {
        val memory = mapOf(
            "ds-1" to mapOf("metric" to "销售额", "dimension" to "老维度"),
        )
        val columns = listOf(ColumnChoice("销售额", "number", 10, 0), ColumnChoice("门店", "text", 3, 0))
        val filtered = RoleStore.filter(memory, "ds-1", columns)
        assertEquals(mapOf("metric" to "销售额"), filtered)
    }

    @Test
    fun `编码解码原样往返（列名带制表与换行）`() {
        val memory = mapOf(
            "ds-1" to mapOf("metric" to "销售额\t本月", "dimension" to "门\n店"),
            "ds-2" to mapOf("dateColumn" to "月份"),
        )
        assertEquals(memory, RoleStore.decode(RoleStore.encode(memory)))
    }

    @Test
    fun `认不出的版本标记整份丢弃`() {
        assertTrue(RoleStore.decode("DIR9\nds\tmetric").isEmpty())
        assertTrue(RoleStore.decode("").isEmpty())
    }

    @Test
    fun `坏行跳过而不半解析`() {
        val text = RoleStore.encode(mapOf("ds-1" to mapOf("metric" to "销售额"))) + "\n只一列"
        val decoded = RoleStore.decode(text)
        assertEquals(1, decoded.size)
        assertEquals("销售额", decoded.getValue("ds-1").getValue("metric"))
    }
}
