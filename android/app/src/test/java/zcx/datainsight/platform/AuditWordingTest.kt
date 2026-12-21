package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 写作审计话术的判据（D12 EX-11 第 8 步）。
 *
 * 一句话的分量：用户看到"通过"就会停止自己核数，看到"状态未知"会以为引擎坏了。
 * 所以这里钉的是**每一档说各自的话**，而不是"有没有字"：
 * - 没有循环（不使用 AI 模型）与有循环但没状态，都是"未跑"，但必须是两句不同的话；
 * - 只有真 passed 那一档能出现"通过"；
 * - 认不出的状态原样带出来，绝不并成"通过"，也绝不替引擎解释。
 */
class AuditWordingTest {

    @Test
    fun `不使用 AI 模型没有循环时说未跑而不是状态未知`() {
        val line = AuditWording.line(null)
        assertTrue("要明说未跑：$line", line.contains("未跑"))
        assertTrue("要说清为什么未跑：$line", line.contains("不使用 AI 模型"))
        assertFalse("正常一条规则报告不能被说成引擎出了怪值", line.contains("未知"))
    }

    @Test
    fun `没给状态也是未跑且与没有循环各说各的话`() {
        val noStatus = AuditWording.line("")
        val noLoop = AuditWording.line(null)
        assertTrue(noStatus.contains("未跑"))
        assertFalse(noStatus.contains("未知"))
        // 两种"未跑"是两件不同的事实：一个是根本没走循环，一个是循环回来了但没标状态
        assertNotEquals(noLoop, noStatus)
    }

    @Test
    fun `三种引擎状态各有各的话且只有一档说通过`() {
        assertEquals(AuditWording.Passed, AuditWording.line("passed"))
        val others = listOf(null, "", "failed", "skipped", "brand-new-state")
        for (state in others) {
            assertNotEquals("「$state」不许说成通过", AuditWording.Passed, AuditWording.line(state))
        }
        // 三档各有各的句子，共用一句就等于把两种事实说成同一件
        val lines = listOf("passed", "failed", "skipped").map { AuditWording.line(it) } + AuditWording.line("")
        assertEquals("每一档必须是不同的一句话", lines.size, lines.toSet().size)
        assertTrue(AuditWording.line("failed").startsWith("写作审计：未通过"))
        assertTrue("skipped 要说清是没引用编号，不是引擎坏了", AuditWording.line("skipped").contains("引用编号"))
    }

    @Test
    fun `每一档都不再指认已退役的引擎`() {
        val lines = listOf(null, "", "passed", "failed", "skipped", "audit-weird").map { AuditWording.line(it) }
        for (l in lines) assertFalse("界面话术不许再指认引擎：$l", l.contains("引擎"))
    }

    @Test
    fun `认不出的状态原样带出来且不替引擎解释`() {
        val line = AuditWording.line("audit-weird")
        assertTrue("原值必须露出来：$line", line.contains("audit-weird"))
        assertTrue(line.contains("状态未知"))
        assertFalse("没跑过的事不能靠默认值蒙成通过", line.contains("通过"))
        assertFalse(line.contains("未通过"))
    }
}
