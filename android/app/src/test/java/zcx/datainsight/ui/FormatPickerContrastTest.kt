package zcx.datainsight.ui

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 导出格式那张表的**对比度与形状**判据（批 BR / 走查清单 **A-1**，同根还有 **A-6**；
 * 缺陷现场是 `docs/archive/2026-11-13-restructure/UI-audit-2026-11-05.md` 第一节实测的四行：CSV **3.03** · TSV **2.93** ·
 * JSON **4.46** · Excel **4.03**，而它们自己的说明行「数据表，UTF-8 带 BOM」是 **5.79**）。
 *
 * 为什么这一格要住在 JVM：批 BF 修完 P0-① 之后 C2 的项数与上一枚包**逐字相同**，当时就点过名——
 * 「界面改了而 Kotlin 侧没有任何东西会因改回去而红」。这一类补的就是那种东西（同批 BG 的
 * `SectionCardShapeTest` 同一分工：JS 侧锁钉接线，这里钉声明形状，两边各有一支独立会红的构造）。
 *
 * **这把尺子量的是设计色对，不是渲染像素**（两处来源要在同一行说破）：走查那四个数是从截图量像素得到的，
 * 小字号抗锯齿会把实测对比拉低（启用行按色值算是 6.5 而量到 4.46）；本判据算的是色值对的 WCAG 对比，
 * 稳定、可在 CI 上跑，但量不到渲染后到底看得清多少 ⇒ **真机复拍那一格仍欠**，这里不冒领它。
 *
 * 期望值全部现取，且尺子自己先自证一次：`onSurfaceVariant` 暗色对走查当场量到的 `rgb(30,38,48)`
 * 算出 **5.81**，与记下的 **5.79** 差 0.02 ⇒ 解码与公式都对得上，后面的阈值才是读数而不是推的。
 */
class FormatPickerContrastTest {

    private fun luminance(rgb: IntArray): Double {
        val c = rgb.map { v ->
            val s = v / 255.0
            if (s <= 0.03928) s / 12.92 else Math.pow((s + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }

    private fun ratio(fg: IntArray, bg: IntArray): Double {
        val a = luminance(fg)
        val b = luminance(bg)
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }

    private fun fail(message: String): Nothing {
        // 统一出口：任何"读不到输入"都必须走到这里，不许 return 一个默认值把判据蒙绿。
        // 声明成 Nothing 而不是 Unit：`x ?: fail(...)` 之后还要取 x 的字段，类型必须收窄。
        assertTrue(message, false)
        throw IllegalStateException("unreachable")
    }

    /** 从当前目录逐级向上找仓库里的文件；找不到就失败（读不到输入＝判据不作数）。 */
    private fun repoFile(relative: String): File {
        val tried = mutableListOf<String>()
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val candidate = File(dir, relative)
            tried += candidate.path
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        fail("找不到 $relative，对比度判据不作数（找过：${tried.joinToString(" ｜ ")}）")
    }

    private fun parseHex(six: String): IntArray {
        val n = six.toLong(16)
        return intArrayOf(((n shr 16) and 0xFF).toInt(), ((n shr 8) and 0xFF).toInt(), (n and 0xFF).toInt())
    }

    /**
     * 现取某个方案里的某个键：三种写法都认——内联 `Color(0xFF…)`、`Color.White/Black`、
     * 引用文件上方那个 `private val X = Color(0xFF…)`；抠不出来一律失败，
     * 不许凭记忆把一个数填进测试（把引擎侧的数抄进测试那一族，D3-D-058 判据③同日刚还过一笔）。
     */
    private fun colorOf(theme: String, scheme: String, key: String): IntArray {
        val at = theme.indexOf("val $scheme =")
        if (at < 0) fail("Theme.kt 里找不到 `val $scheme =` 那块方案（改名了？判据要跟着改）")
        val rest = theme.substring(at)
        val end = rest.indexOf("\n)")
        val block = if (end > 0) rest.substring(0, end) else rest
        val entry = Regex("""[({,]\s*$key\s*=\s*([^,\n]+)""").find(block)
            ?: fail("$scheme 里抠不到 $key（写法变了就改判据，别抄一个数进来）")
        val token = entry.groupValues[1].trim()
        Regex("""Color\(0xFF([0-9A-Fa-f]{6})\)""").find(token)?.let { return parseHex(it.groupValues[1]) }
        if (token == "Color.White") return intArrayOf(255, 255, 255)
        if (token == "Color.Black") return intArrayOf(0, 0, 0)
        val named = Regex("""val $token = Color\(0xFF([0-9A-Fa-f]{6})\)""").find(theme)
            ?: fail("$scheme 的 $key 引用了 $token，但文件里找不到它的定义")
        return parseHex(named.groupValues[1])
    }

    private fun themeSource(): String =
        repoFile("android/app/src/main/java/zcx/datainsight/ui/Theme.kt").readText(Charsets.UTF_8)

    /** 弹层容器有两种候选（M3 各版本给 AlertDialog 的容器色不同），两种都要求过关。 */
    private fun containers(theme: String, scheme: String): List<Pair<String, IntArray>> =
        listOf("surface" to colorOf(theme, scheme, "surface"), "surfaceContainerHigh" to colorOf(theme, scheme, "surfaceContainerHigh"))

    /** ① 尺子自证：公式必须复现走查当场那个说明行数（5.79），差 0.10 以上说明本判据在量别的东西。 */
    @Test
    fun `公式先在走查那帧的底色上对一次数`() {
        val theme = themeSource()
        val computed = ratio(colorOf(theme, "DarkScheme", "onSurfaceVariant"), intArrayOf(30, 38, 48))
        assertTrue(
            "公式与走查当场的读数对不上：算得 ${String.format("%.2f", computed)}，期望 5.79 ± 0.10",
            Math.abs(computed - 5.79) <= 0.10,
        )
    }

    /** ② 可用行：标题（primary）在两套主题、两种容器上都 ≥4.5，且不低于它自己的说明行。 */
    @Test
    fun `可用格式行的标题对比不低于它自己的说明行`() {
        val theme = themeSource()
        for ((label, scheme) in listOf("暗色" to "DarkScheme", "浅色" to "LightScheme")) {
            val title = colorOf(theme, scheme, "primary")
            val note = colorOf(theme, scheme, "onSurfaceVariant")
            for ((which, bg) in containers(theme, scheme)) {
                val t = ratio(title, bg)
                val n = ratio(note, bg)
                assertTrue("$label/$which 标题只有 ${fmt(t)}:1（要求 ≥4.5）", t >= 4.5)
                assertTrue("$label/$which 主次倒挂：标题 ${fmt(t)} 比说明行 ${fmt(n)} 还低", t >= n)
            }
        }
    }

    /** ③ 不可选行：既读得清（≥4.5），也不再是「按钮但禁用」那一形。 */
    @Test
    fun `不可选格式行读得清且不是禁用按钮`() {
        val theme = themeSource()
        for ((label, scheme) in listOf("暗色" to "DarkScheme", "浅色" to "LightScheme")) {
            val title = colorOf(theme, scheme, "onSurfaceVariant")
            for ((which, bg) in containers(theme, scheme)) {
                val t = ratio(title, bg)
                assertTrue("$label/$which 不可选行标题只有 ${fmt(t)}:1（要求 ≥4.5）", t >= 4.5)
            }
        }
        val src = repoFile("android/app/src/main/java/zcx/datainsight/ui/ExportDialogs.kt").readText(Charsets.UTF_8)
        // 「TextButton + enabled=false」这一形就是 3.03 / 2.93 的来源：M3 给禁用内容色 onSurface 的 38% alpha，
        // 而它同时是 A-6 抱怨的形状——看着是一颗按钮，点下去没反应。
        assertTrue(
            "FormatPickerDialog 又回到「按钮但禁用」那一形（enabled = usable）：A-1 与 A-6 一起复发",
            !Regex("""enabled\s*=\s*usable""").containsMatchIn(src),
        )
        assertTrue("格式行不再按可用/不可用分两形（合回去就等于把这次的修复撤了）", src.contains("if (usable) {"))
        assertTrue("可用那一支的标题色没显式声明（按钮可见性靠 primary，不靠灰度猜）", src.contains("color = MaterialTheme.colorScheme.primary"))
        assertTrue("不可选那一支的标题色没显式声明（说明它又去吃禁用内容色了）", src.contains("color = MaterialTheme.colorScheme.onSurfaceVariant"))
    }

    private fun fmt(v: Double): String = String.format("%.2f", v)
}
