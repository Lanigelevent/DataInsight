package zcx.datainsight.platform.text

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * T2：三档文本总结的定义。钉住：id 唯一、每档 hint 非空（界面上讲清这一档干什么）、
 * byId 只认登记过的 id（坏值不折成默认档冒充）。
 */
class TextReportKindTest {

    @Test
    fun `档位 id 唯一且标签非空`() {
        val ids = TextReportKind.entries.map { it.id }
        assertEquals("id 重复：$ids", ids.size, ids.toSet().size)
        for (kind in TextReportKind.entries) {
            assertTrue("${kind.id} 缺 label", kind.label.isNotBlank())
            assertTrue("${kind.id} 缺 hint（界面要讲清这一档干什么）", kind.hint.isNotBlank())
        }
    }

    @Test
    fun `四档参数各有区分点`() {
        assertEquals(800, TextReportKind.SUMMARY.maxWords())
        assertEquals(500, TextReportKind.KEY_POINTS.maxWords())
        assertEquals(1_200, TextReportKind.ARGUMENTS.maxWords())
        assertEquals(2_000, TextReportKind.CHAPTER_REVIEW.maxWords())
        assertNull("内容摘要不注入视角", TextReportKind.SUMMARY.focus())
        assertTrue("观点档必须交视角", !TextReportKind.ARGUMENTS.focus().isNullOrBlank())
        assertTrue("观点档必须交输出要求", !TextReportKind.ARGUMENTS.requirements().isNullOrBlank())
        assertTrue("章节综述走综述分支、不注入摘要视角", TextReportKind.CHAPTER_REVIEW.focus() == null)
    }

    @Test
    fun `byId 不认未登记的 id`() {
        assertEquals(TextReportKind.SUMMARY, TextReportKind.byId("summary"))
        assertEquals(TextReportKind.ARGUMENTS, TextReportKind.byId("arguments"))
        assertEquals(TextReportKind.CHAPTER_REVIEW, TextReportKind.byId("chapter-review"))
        assertNull("未登记 id 不折成默认档", TextReportKind.byId("auto-review"))
    }
}
