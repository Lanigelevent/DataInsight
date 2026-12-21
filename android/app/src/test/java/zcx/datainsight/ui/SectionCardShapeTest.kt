package zcx.datainsight.ui

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 卡片头部**可点区形状**的 JVM 侧对照（批 BG / D7 `T-UI-HITZONE-JVM-1`，缺陷现场是真机 UI 走查清单 B-3，
 * 立案 [D5-T-321] 那一族的取证与第二十轮 `D-151` 的 `clean` 读数同一批）。
 *
 * 为什么要这样验：批 BF 把 `SectionCard` 的展开/收起开关从"整行 clickable"改成"标题那一格 + 右侧
 * `IconButton`"两处，改掉之后**设置页那两枚动作按钮不再被行的可点框整框包住**（走查实测行
 * `[104,458][1096,614]` ⊃「重启引擎」`[424,458][672,614]`，一次"想展开"的落点真重启了引擎）。
 * 那个缺陷的载体是 **modifier 的组合方式**，在没有 Compose 运行时的 JVM 单测里无法"渲染出来再量框"；
 * 本仓当时的离线面只有 `ci-probe` 的 JS 静态锁（facet `touch-zones`）。而第二十轮的对照暴露了它的边界：
 * C2 的项数与上一枚包**逐字同数**（37 suite / 420 项）——也就是说 Kotlin 这边一条会因"把 clickable 挂回整行"
 * 而红的东西都没有。这个类补的就是那一格：**在这台机器上 `./gradlew testDebugUnitTest` 真会跑到的形状断言**。
 *
 * 与 JS 那把锁的分工要说清（两处权威会互相遮丑，所以这一条写进文档而不只写进代码）：
 * · JS 锁（`touch-zones`）钉的是"链上每一环都有接线"：界面形状 + 纯层判定 + 驱动调用点 + 台账登记四个位；
 * · 本类只钉**声明形状**这一位，且用与 JS 锁不同的取法（从磁盘读文件、按锚点计数），
 *   所以"改坏 JS 锁自己的正则"这一形不会连带把它一起弄哑——两边各有一支独立会红的构造。
 *
 * 失败面也钉住：**读不到源文件必须让测试失败**，不许静默跳过——
 * 一个"没找到输入就当通过"的形状测试，正是本仓反复立案的恒真尺子（**D5-T-306 / 规则 AD** 那一族）。
 */
class SectionCardShapeTest {

    private val relativePath = "src/main/java/zcx/datainsight/ui/Components.kt"

    /** gradle 跑单测时的工作目录可能是模块目录也可能是仓库根，所以逐个候选试，全部不中即失败。 */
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

    /** 只取 `SectionCard` 那一段函数体，别处的同名形状不算它（计数域必须等于判定域）。 */
    private fun sectionCardBody(text: String): String {
        val start = text.indexOf("fun SectionCard(")
        assertTrue("`SectionCard` 不在这个文件里（改名了？那本类要先跟着改）", start >= 0)
        val tail = text.substring(start)
        var depth = 0
        var seen = false
        for (i in tail.indices) {
            when (tail[i]) {
                '{' -> { depth += 1; seen = true }
                '}' -> { depth -= 1 }
            }
            if (seen && depth == 0) return tail.substring(0, i + 1)
        }
        assertTrue("`SectionCard` 的花括号没配平（读到 $depth）⇒ 抽取失败，不猜函数边界", false)
        throw IllegalStateException("unreachable")
    }

    private fun occurrences(hay: String, needle: String): Int = hay.split(needle).size - 1

    // ---------------------------------------------------------------- 头部行：不再整行可点

    @Test
    fun `卡片头部那条整宽的行自己不挂 clickable`() {
        val body = sectionCardBody(sourceText())
        assertEquals("头部行不许再挂整行 clickable（挂回来＝动作按钮又被行的可点框整框包住，走查 B-3 复活）",
            0, occurrences(body, "Modifier.fillMaxWidth().clickable"))
    }

    @Test
    fun `标题那一格是开关，并且把语义说成展开或收起`() {
        val body = sectionCardBody(sourceText())
        // 锚点里那些 `$title` 是被验代码里的 Kotlin 模板，不是本测试的插值 ⇒ 必须写 ${'$'} 转义，
        // 否则这一行会在编译期就找不到 `title` 这个变量（本仓记过：**写进注释/字符串的语言语义也是假设**）。
        val toggleAnchor = ".clickable(onClickLabel = if (open) \"收起${'$'}title\" else \"展开${'$'}title\") { open = !open }"
        assertEquals("标题那一格必须自己可点（行不可点之后，它是两个开关之一）",
            1, occurrences(body, toggleAnchor))
        assertTrue("标题那一格要占满剩余宽度（否则可点区缩成文字那么小）",
            occurrences(body, "Modifier.weight(1f)") >= 2)
    }

    @Test
    fun `展开图标是一枚 IconButton 而不是裸 Icon`() {
        val body = sectionCardBody(sourceText())
        assertEquals("展开图标必须是 IconButton：48dp 触摸下限由它自带，且它是行不可点之后的第二个开关",
            1, occurrences(body, "IconButton(onClick = { open = !open }) {"))
        assertEquals("图标要交出 contentDescription（读屏与设备回归都按它定位那颗开关）",
            1, occurrences(body, "contentDescription = if (open) \"收起${'$'}title\" else \"展开${'$'}title\""))
    }

    @Test
    fun `trailing 插槽在两个开关之间，不进任何可点框`() {
        val body = sectionCardBody(sourceText())
        val trailing = body.indexOf("trailing?.invoke()")
        val titleToggle = body.indexOf(".clickable(onClickLabel =")
        val iconToggle = body.indexOf("IconButton(onClick = { open = !open })")
        assertTrue("trailing 必须还在（动作按钮的插槽被拆掉的话，本类的对照就失去意义）", trailing >= 0)
        assertTrue("顺序要成立：标题开关 → trailing → 展开图标（trailing 夹在两个可点框中间才不会被包进去）",
            titleToggle in 0 until trailing && trailing < iconToggle)
    }

    /**
     * 一处实现、多处消费：`SectionCard` 是全仓卡片头的唯一原语。
     * 这一条钉的是"别有人绕过它自己写一条整行可点的头"——绕过原语就是给 B-3 开第二个入口。
     */
    @Test
    fun `界面层没有第二处整行可点的卡片头`() {
        val ui = File("src/main/java/zcx/datainsight/ui")
        val root = if (ui.isDirectory) ui else File("android/src/main/java/zcx/datainsight/ui")
        assertTrue("找不到 ui 目录 ⇒ 本条不作数（宁可失败也不静默通过）", root.isDirectory)
        val offenders = root.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .filter { file ->
                val t = file.readText(Charsets.UTF_8)
                Regex("""Modifier[\s\S]{0,40}\.clickable[^\n]*\n[^\n]*verticalAlignment = Alignment\.CenterVertically""").containsMatchIn(t)
            }
            .map { it.name }
            .toList()
        assertEquals("又有整行可点的头部行（trailing 里的按钮会被它整框包住）：${offenders.joinToString("、")}", 0, offenders.size)
    }
}
