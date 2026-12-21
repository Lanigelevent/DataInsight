package zcx.datainsight.platform

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.StudioSlots

/**
 * 模型后端那一页的**格身份**对照（用户报的缺陷：点「发送验证码」之后手机号栏自己空了）。
 *
 * 为什么这样验：缺陷的载体是 `LazyColumn` 的 `item` 有没有挂常量 key，以及输入框用的是
 * `rememberSaveable` 还是 `remember`。这两件在没有 Compose 运行时的 JVM 单测里渲染不出来，
 * 但它们是**声明形状**，从磁盘读源码逐格数就能钉住——与 `SectionCardShapeTest` 同一套取法。
 *
 * 失败面也钉住：读不到源文件必须让测试失败，不许静默跳过（恒真尺子那一族）。
 */
class StudioSlotsTest {

    private val relativePath = "src/main/java/zcx/datainsight/ui/screens/StudioScreen.kt"

    private fun sourceText(): String {
        val tried = mutableListOf<String>()
        for (base in listOf(File(""), File("android"), File("..").canonicalFile)) {
            val candidate = base.resolve(relativePath)
            tried += candidate.path
            if (candidate.isFile) return candidate.readText(Charsets.UTF_8)
        }
        assertTrue("找不到被验源文件，形状测试不作数（找过：${tried.joinToString(" ｜ ")}）", false)
        throw IllegalStateException("unreachable")
    }

    @Test
    fun `每一格的身份互不相同`() {
        assertEquals("身份撞了就会互相顶掉寄存的状态", StudioSlots.ALL.size, StudioSlots.ALL.toSet().size)
        assertTrue("身份清单不许为空（空清单会让下面每一条都变成空转）", StudioSlots.ALL.isNotEmpty())
    }

    @Test
    fun `页里每一格都真挂了常量身份，没有裸 item`() {
        val src = sourceText()
        /* 名字从权威自己反射出来，不在测试里另抄一张名单：抄一份就会与 StudioSlots 漂移，
         * 而漂移的那一天这把尺子会安静地对着不存在的常量名判绿。 */
        val names = StudioSlots::class.java.fields
            .filter { it.type == String::class.java }
            .map { it.name }
        assertTrue("反射取不到常量名（取法失效，本格不作数）", names.isNotEmpty())
        assertEquals("常量名个数要与身份清单一致", StudioSlots.ALL.size, names.size)
        for (name in names) {
            assertTrue(
                "「$name」这一格没挂 key：条件横幅一插格，它的寄存状态就会被丢掉",
                src.contains("item(key = StudioSlots.$name)"),
            )
        }
        /* 反向那一半：不许再长出不带 key 的 item。只数"挂了几个"会漏掉"另外还有一格裸的"。 */
        val bare = Regex("""item\s*\{""").findAll(src).count()
        assertEquals("还有 $bare 处裸 item（没挂身份）：位置一漂移，那一格的输入就丢", 0, bare)
    }

    @Test
    fun `手机号与验证码都按可寄存状态保存`() {
        val src = sourceText()
        assertTrue(
            "手机号必须是 rememberSaveable：这一格会被列表回收，remember 滚回来就空了",
            src.contains("var phone by rememberSaveable { mutableStateOf(\"\") }"),
        )
        assertTrue(
            "验证码同一口径：否则滚出视口再回来，用户得重新收一条短信",
            src.contains("var code by rememberSaveable { mutableStateOf(\"\") }"),
        )
    }

    @Test
    fun `发码之后界面告诉用户手机号不会丢`() {
        val src = sourceText()
        assertTrue(
            "发码成功后要就地说明「手机号会一直留着」：缺陷修好了也要让用户看得见，否则他仍会预防性重填",
            src.contains("上面的手机号会一直留着"),
        )
    }
}
