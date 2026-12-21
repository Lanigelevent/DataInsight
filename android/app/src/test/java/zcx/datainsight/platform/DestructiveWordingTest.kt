package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 破坏性动作那句"代价预告"的判据（D7 `T-UI-DESTRUCTIVE-1`，走查报告 B-2 / P0-②）。
 *
 * 走查那天是**人眼**在 XML 帧里看出"清空与关闭并排同权重、确认框按下去才出现"，
 * 而这类形状一旦没有单测，改措辞的下一批就会把它悄悄改回去。这里钉四件事：
 * ① 份数 / 名字必须在按下之前就在句子里；② 读不到要说"读不到"，不许折成 `0` 或空名（**C-079**）；
 * ③ 每一档各有各的话（共用一句＝两种事实说成一件）；④ 任何一档都不许把 Kotlin 的 `null` 印出来。
 */
class DestructiveWordingTest {

    @Test
    fun `清空按钮把份数写在按钮上而不是只写在确认框里`() {
        val label = DestructiveWording.clearReportsButton(14)
        assertTrue("按钮上要看得见代价：$label", label.contains("14 份"))
        assertTrue(label.contains("清空历史"))
        val unknown = DestructiveWording.clearReportsButton(null)
        assertTrue("读不到要说读不到：$unknown", unknown.contains(DestructiveWording.UnknownCount))
        assertFalse("没数过不许说成 0 份：$unknown", unknown.contains("0 份"))
    }

    @Test
    fun `确认句必须同时给出范围时刻与可逆性`() {
        val line = DestructiveWording.clearReports(14, "11-05 21:14")
        assertTrue("范围：$line", line.contains("14 份"))
        assertTrue("最近一份：$line", line.contains("11-05 21:14"))
        assertTrue("可逆性：$line", line.contains("不可恢复"))
    }

    @Test
    fun `三种空法各有各的一句且不冒充对方`() {
        val unknown = DestructiveWording.clearReports(null, "11-05 21:14")
        val empty = DestructiveWording.clearReports(0, null)
        val full = DestructiveWording.clearReports(3, "11-05 21:14")
        val noTime = DestructiveWording.clearReports(3, null)
        assertEquals("四档必须是四句话", 4, listOf(unknown, empty, full, noTime).toSet().size)
        assertTrue("零份要说清这一步不删东西：$empty", empty.contains("不会删除任何东西"))
        assertFalse("零份不许写成确认清空全部：$empty", empty.contains("清空全部"))
        assertTrue("时刻没读到要明说：$noTime", noTime.contains(DestructiveWording.UnknownTime))
        assertTrue("份数没读到要明说：$unknown", unknown.contains(DestructiveWording.UnknownCount))
    }

    @Test
    fun `会话删除必须点名且标题为空时按 id 认`() {
        val named = DestructiveWording.deleteSession("零售周报", "abc12345-9999")
        assertTrue("要点名：$named", named.contains("零售周报"))
        assertTrue(named.contains("不可恢复"))
        val blankTitle = DestructiveWording.deleteSession("", "abc12345-9999")
        assertTrue("标题为空要按 id 认：$blankTitle", blankTitle.contains("abc12345"))
        assertTrue(blankTitle.contains("标题为空"))
        val nothing = DestructiveWording.deleteSession(null, null)
        assertTrue("两个都没读到也要说：$nothing", nothing.contains("都没读到"))
        assertEquals("三档三句话", 3, listOf(named, blankTitle, nothing).toSet().size)
        assertNotEquals("旧句「确认删除？删除后不可恢复。」不许回来", "确认删除？删除后不可恢复。", named)
    }

    @Test
    fun `数据集删除保留那两句关键后果且补齐读不到的档`() {
        val both = DestructiveWording.deleteDataset("销售表", "ds-7")
        assertTrue("同步后果：$both", both.contains("删除是同步动作"))
        assertTrue("唯一恢复途径：$both", both.contains("唯一恢复途径是重新导入同一份数据"))
        assertTrue(both.contains("销售表（ds-7）"))
        val noId = DestructiveWording.deleteDataset("销售表", "")
        assertTrue("只缺 id 要说：$noId", noId.contains("id 没读到"))
        val noName = DestructiveWording.deleteDataset(null, "ds-7")
        assertTrue("只缺名字要说：$noName", noName.contains("名字没读到"))
        val neither = DestructiveWording.deleteDataset(null, null)
        assertTrue("两个都没有要说：$neither", neither.contains("都没读到"))
        for (line in listOf(both, noId, noName, neither)) {
            assertFalse("任何一档都不许把 null 印给用户：$line", line.contains("null"))
        }
    }

    @Test
    fun `清除识别原图也走同一套确认且张数不折零`() {
        val three = DestructiveWording.clearImages(3)
        assertTrue("要带张数：$three", three.contains("3 张"))
        assertTrue("要说不恢复：$three", three.contains("不能恢复"))
        assertTrue("要说清只清我们自己那一份：$three", three.contains("files/ocr/"))
        val unknown = DestructiveWording.clearImages(null)
        assertTrue("数不出来要说：$unknown", unknown.contains("张数没读到"))
        assertFalse("不许把「还没数过」讲成 0 张：$unknown", unknown.contains("0 张"))
        val empty = DestructiveWording.clearImages(0)
        assertTrue("0 张另有自己的一句：$empty", empty.contains("不会删除任何东西"))
        assertNotEquals("0 张与数不出来是两件事", empty, unknown)
        assertNotEquals("三张与零张是两件事", three, empty)
    }

    @Test
    fun `逐行删除必须点明是哪一份且时刻读不到时不折空`() {
        val both = DestructiveWording.deleteReport("数据分析师 · 零售周报", "11-05 21:14")
        assertTrue("要点名：$both", both.contains("数据分析师 · 零售周报"))
        assertTrue("要带保存时刻：$both", both.contains("11-05 21:14"))
        assertTrue("要说不可恢复：$both", both.contains("不可恢复"))
        val noTime = DestructiveWording.deleteReport("数据分析师 · 零售周报", null)
        assertTrue("时刻没读到要说：$noTime", noTime.contains("保存时刻没读到"))
        assertFalse("不许把没读到折成空括号：$noTime", noTime.contains("（）"))
        val noTitle = DestructiveWording.deleteReport("", "11-05 21:14")
        assertTrue("标题为空就按时刻认那一份：$noTitle", noTitle.contains("保存于 11-05 21:14 的那一份"))
        assertTrue(noTitle.contains("标题没读到"))
        val neither = DestructiveWording.deleteReport(null, null)
        assertTrue("两个都没读到也要说：$neither", neither.contains("都没读到"))
        assertEquals("四档必须是四句话", 4, listOf(both, noTime, noTitle, neither).toSet().size)
        for (line in listOf(both, noTime, noTitle, neither)) {
            assertFalse("任何一档都不许把 null 印给用户：$line", line.contains("null"))
        }
    }

    @Test
    fun `任何一档都不许输出裸的破折号或空括号`() {
        val all = listOf(
            DestructiveWording.clearReportsButton(14),
            DestructiveWording.clearReportsButton(null),
            DestructiveWording.clearReports(14, "11-05 21:14"),
            DestructiveWording.clearReports(null, null),
            DestructiveWording.deleteSession(null, null),
            DestructiveWording.deleteDataset(null, null),
            DestructiveWording.clearImages(null),
            DestructiveWording.clearImages(0),
            DestructiveWording.deleteReport("零售周报", "11-05 21:14"),
            DestructiveWording.deleteReport(null, null),
        )
        for (line in all) {
            assertTrue("句子不能是空：$line", line.isNotBlank())
            assertFalse("不许只留一个破折号：$line", line.trim() == "—")
            assertFalse("不许留空括号：$line", line.contains("（）"))
        }
    }
}
