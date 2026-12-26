package zcx.datainsight.ui

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

/** V1 主题角色/排版审计：M3 角色齐全、明暗成对前景/背景对比度 ≥4.5:1，数字样式启用 tnum。 */
class ThemeRoleContrastTest {
    private fun repoFile(relative: String): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val c = File(dir, relative)
            if (c.isFile) return c
            dir = dir.parentFile
        }
        assertTrue("找不到 $relative", false)
        throw IllegalStateException("unreachable")
    }

    private fun themeSource(): String =
        repoFile("android/app/src/main/java/zcx/datainsight/ui/Theme.kt").readText(Charsets.UTF_8)

    private fun schemeBlock(theme: String, name: String): String {
        val at = theme.indexOf("val $name =")
        assertTrue("找不到 $name", at >= 0)
        val rest = theme.substring(at)
        val end = rest.indexOf("\n)")
        return if (end > 0) rest.substring(0, end) else rest
    }

    private fun colorIn(theme: String, block: String, key: String): IntArray {
        val m = Regex("""[({,]\s*${Regex.escape(key)}\s*=\s*([^,\n]+)""").find(block)
        assertTrue("角色 $key 缺失", m != null)
        val token = m!!.groupValues[1].trim()
        Regex("""Color\(0xFF([0-9A-Fa-f]{6})\)""").find(token)?.let { return rgb(it.groupValues[1]) }
        if (token == "Color.White") return intArrayOf(255, 255, 255)
        if (token == "Color.Black") return intArrayOf(0, 0, 0)
        val named = Regex("""val ${Regex.escape(token)} = Color\(0xFF([0-9A-Fa-f]{6})\)""").find(theme)
        assertTrue("角色 $key 引用 $token 未定义", named != null)
        return rgb(named!!.groupValues[1])
    }

    private fun rgb(hex: String): IntArray {
        val n = hex.toLong(16)
        return intArrayOf(((n shr 16) and 0xFF).toInt(), ((n shr 8) and 0xFF).toInt(), (n and 0xFF).toInt())
    }

    private fun linear(v: Int): Double {
        val s = v / 255.0
        return if (s <= 0.03928) s / 12.92 else Math.pow((s + 0.055) / 1.055, 2.4)
    }

    private fun contrast(a: IntArray, b: IntArray): Double {
        val la = 0.2126 * linear(a[0]) + 0.7152 * linear(a[1]) + 0.0722 * linear(a[2])
        val lb = 0.2126 * linear(b[0]) + 0.7152 * linear(b[1]) + 0.0722 * linear(b[2])
        return (maxOf(la, lb) + 0.05) / (minOf(la, lb) + 0.05)
    }

    private val requiredRoles = listOf(
        "primary", "onPrimary", "primaryContainer", "onPrimaryContainer",
        "secondary", "onSecondary", "secondaryContainer", "onSecondaryContainer",
        "tertiary", "onTertiary", "tertiaryContainer", "onTertiaryContainer",
        "background", "onBackground", "surface", "onSurface", "surfaceVariant", "onSurfaceVariant",
        "surfaceContainerLowest", "surfaceContainerLow", "surfaceContainer", "surfaceContainerHigh",
        "surfaceContainerHighest", "outline", "outlineVariant", "error", "onError", "errorContainer",
        "onErrorContainer", "inverseSurface", "inverseOnSurface", "inversePrimary", "surfaceTint",
        "scrim", "surfaceBright", "surfaceDim",
        "primaryFixed", "primaryFixedDim", "onPrimaryFixed", "onPrimaryFixedVariant",
        "secondaryFixed", "secondaryFixedDim", "onSecondaryFixed", "onSecondaryFixedVariant",
        "tertiaryFixed", "tertiaryFixedDim", "onTertiaryFixed", "onTertiaryFixedVariant",
    )

    private val contrastPairs = listOf(
        "primary" to "onPrimary", "primaryContainer" to "onPrimaryContainer",
        "secondary" to "onSecondary", "secondaryContainer" to "onSecondaryContainer",
        "tertiary" to "onTertiary", "tertiaryContainer" to "onTertiaryContainer",
        "background" to "onBackground", "surface" to "onSurface",
        "surfaceVariant" to "onSurfaceVariant", "error" to "onError",
        "errorContainer" to "onErrorContainer", "inverseSurface" to "inverseOnSurface",
        "inverseSurface" to "inversePrimary", "surfaceContainerHigh" to "onSurfaceVariant",
        "surface" to "primary", "surface" to "onSurfaceVariant",
    )

    @Test
    fun `明暗两套方案包含完整 M3 颜色角色并满足 AA 对比度`() {
        val theme = themeSource()
        for (scheme in listOf("LightScheme", "DarkScheme")) {
            val block = schemeBlock(theme, scheme)
            for (role in requiredRoles) colorIn(theme, block, role)
            for ((bg, fg) in contrastPairs) {
                val ratio = contrast(colorIn(theme, block, bg), colorIn(theme, block, fg))
                assertTrue("$scheme $fg/$bg 对比度 ${"%.2f".format(ratio)}:1 < 4.5", ratio >= 4.5)
            }
        }
    }

    @Test
    fun `数字与 KPI 相关排版包含等宽数字设置且主题启用 Expressive 动效`() {
        val theme = themeSource()
        val typography = theme.substring(theme.indexOf("private val AppTypography"), theme.indexOf("private val AppShapes"))
        assertTrue("AppTypography 必须有 tnum（现读 ${typography.split("tnum").size - 1} 处）", typography.split("tnum").size - 1 >= 10)
        assertTrue("DataInsightTheme 必须走 MaterialExpressiveTheme", theme.contains("MaterialExpressiveTheme("))
        assertTrue("减少动效方案必须提供 snap 降级", theme.contains("ReducedMotionScheme"))
        assertTrue("窗口信息必须由主题提供", theme.contains("LocalAppWindowSize provides windowSize"))
    }
}
