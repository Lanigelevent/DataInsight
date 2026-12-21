package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RoleMemoryMaintenanceTest {

    private fun col(name: String) = ColumnChoice(name, "text", null, 0)

    @Test
    fun `增改删拒与留痕`() {
        val empty = emptyMap<String, Map<String, String>>()
        val (m1, d1) = RoleMemoryMaintenance.decideAndApply(empty, "ds1", "metric", "sales", listOf(col("sales")))
        assertEquals(MemoryChange.ADD, d1.change)
        assertEquals("sales", m1["ds1"]!!["metric"])

        val (m2, d2) = RoleMemoryMaintenance.decideAndApply(m1, "ds1", "dimension", "store", listOf(col("store")))
        assertEquals(MemoryChange.ADD, d2.change)
        assertEquals("store", m2["ds1"]!!["dimension"])

        val (m3, d3) = RoleMemoryMaintenance.decideAndApply(m2, "ds1", "metric", "profit", listOf(col("profit")))
        assertEquals(MemoryChange.UPDATE, d3.change)
        assertEquals("profit", m3["ds1"]!!["metric"])

        val (m4, d4) = RoleMemoryMaintenance.decideAndApply(m3, "ds1", "metric", "")
        assertEquals(MemoryChange.REMOVE, d4.change)
        assertFalse(m4["ds1"]!!.containsKey("metric"))

        val (_, d5) = RoleMemoryMaintenance.decideAndApply(m4, "ds1", "metric", "ghost", listOf(col("sales")))
        assertEquals(MemoryChange.REJECT, d5.change)

        val (_, d6) = RoleMemoryMaintenance.decideAndApply(m4, "ds1", "dimension", "store", listOf(col("store")))
        assertEquals(MemoryChange.KEEP, d6.change)
    }

    @Test
    fun `检索只留画像里存在的列并按角色顺序拼行`() {
        val memory = mapOf(
            "ds1" to linkedMapOf("dimension" to "store", "metric" to "sales", "dateColumn" to "old"),
        )
        val line = RoleMemoryMaintenance.promptLine(memory, "ds1", listOf(col("sales"), col("store")))
        assertTrue(line.startsWith("列角色记忆（建议，非权威）："))
        assertTrue(line.contains("指标=sales"))
        assertTrue(line.contains("维度=store"))
        assertFalse(line.contains("old"))
    }

    @Test
    fun `提示行过 2_4 脱敏`() {
        val memory = mapOf("ds1" to mapOf("metric" to "13812345678"))
        val line = RoleMemoryMaintenance.promptLine(memory, "ds1", listOf(col("13812345678")))
        assertFalse(line.contains("13812345678"))
        assertTrue(line.contains("[手机号]"))
    }
}