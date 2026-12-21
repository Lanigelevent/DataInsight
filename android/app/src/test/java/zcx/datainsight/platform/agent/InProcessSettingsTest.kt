package zcx.datainsight.platform.agent

import com.stragent.core.report.ReportLib
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

/**
 * 进程内那路的设定闭环（决策 N1 / D-17）：值取自上游 `ReportLib`，落 `FilePrefsStore`，
 * 键名逐字对齐契约 §3——键名错一个字母不会报错，只会表现为"设定留住了但带不回引擎"。
 */
class InProcessSettingsTest {
    private fun store(): FilePrefsStore = FilePrefsStore(Files.createTempDirectory("inproc-settings").toFile())

    @Test
    fun 交出去的键与契约三点写的字面量逐字相同() {
        // 契约 §3 的六个键名（文档里怎么写，这里就怎么写）与生产侧取的上游常量对账：
        // 上游若改名，这一格会红——那说明本仓发的键跟着变了、而文档还在说旧名，正是需要知道的时刻。
        val expected = setOf(
            "analysis.industry",
            "analysis.reportType",
            "analysis.style",
            "analysis.depth",
            "analysis.audience",
            "analysis.requirements",
        )
        val keys = InProcessSettings.overrides(store()).keys.toSet()
        keys.forEach { assertTrue("出现不在契约 §3 的键：$it", expected.contains(it)) }
        for (axis in listOf("industry", "reportType", "style", "depth")) {
            assertTrue("四个必发的轴缺了 analysis.$axis", keys.contains("analysis.$axis"))
        }
    }

    @Test
    fun 空的自由文本不发出去() {
        val overrides = InProcessSettings.overrides(store())
        assertFalse("没写受众就该不带这个键：发空串与不说是两件事", overrides.containsKey("analysis.audience"))
        assertFalse(overrides.containsKey("analysis.requirements"))
    }

    @Test
    fun 写进去的值换个实例也读得回() {
        val dir = Files.createTempDirectory("inproc-prefs").toFile()
        ReportLib.setIndustry(FilePrefsStore(dir), "ecommerce")
        // 上游只给 depth 开了读口（`getDepth` 带非法值回退），写就是写这个键——照契约 §3 的键名写。
        FilePrefsStore(dir).set(ReportLib.DEPTH_PREF_KEY, "deep")
        val reopened = InProcessSettings.overrides(FilePrefsStore(dir))
        assertEquals("ecommerce", reopened["analysis.industry"])
        assertEquals("deep", reopened["analysis.depth"])
    }

    @Test
    fun 交出去的值一定在上游的取值集合里() {
        val overrides = InProcessSettings.overrides(store())
        assertTrue(ReportLib.industries.map { it.id }.contains(overrides["analysis.industry"]))
        assertTrue(ReportLib.reportTypes.map { it.id }.contains(overrides["analysis.reportType"]))
        assertTrue(ReportLib.reportStyles.map { it.id }.contains(overrides["analysis.style"]))
        assertTrue(listOf("brief", "standard", "deep").contains(overrides["analysis.depth"]))
    }

    @Test
    fun 给人看的那行用中文名不用内部标识() {
        val dir = Files.createTempDirectory("inproc-label").toFile()
        val prefs = FilePrefsStore(dir)
        ReportLib.setIndustry(prefs, "ecommerce")
        val summary = InProcessSettings.summary(prefs)
        val label = ReportLib.getIndustry(prefs).label
        assertTrue("摘要要出现 label「$label」，实际「$summary」", summary.contains(label))
        assertFalse("摘要里不许出现要发给引擎的 id（那是另一件事）", summary.contains("ecommerce"))
    }

    @Test
    fun 详尽程度三档有人话认不出就原样退回() {
        assertEquals("简要", InProcessSettings.depthLabel("brief"))
        assertEquals("标准", InProcessSettings.depthLabel("standard"))
        assertEquals("详尽", InProcessSettings.depthLabel("deep"))
        assertEquals("认不出的值不猜，原样交出去让人看得见", "turbo", InProcessSettings.depthLabel("turbo"))
    }
}
