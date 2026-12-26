package zcx.datainsight.ui

import java.io.File
import kotlin.math.abs
import kotlin.math.pow
import kotlin.math.sqrt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 图特色板无障碍审计（VD-03 / VD-09）：读 Theme.kt 的明暗两套 8 色分类色板，
 * 校验对比度、CIELAB 正常视觉与三类色盲模拟（Machado 2009 severity 1.0）下的最小色差。
 * 阈值不是凭感觉：浅色 min CVD ΔE ≥ 8、暗色 ≥ 15、正常 ≥ 20；对比度按图形对象 WCAG AA ≥ 3:1。
 */
class ChartPaletteAccessibilityTest {
    private val machado = mapOf(
        "protan" to arrayOf(
            doubleArrayOf(0.152286, 1.052583, -0.204868),
            doubleArrayOf(0.114503, 0.786281, 0.099216),
            doubleArrayOf(-0.003882, -0.048116, 1.051998),
        ),
        "deutan" to arrayOf(
            doubleArrayOf(0.367322, 0.860646, -0.227968),
            doubleArrayOf(0.280085, 0.672501, 0.047413),
            doubleArrayOf(-0.011820, 0.042940, 0.968881),
        ),
        "tritan" to arrayOf(
            doubleArrayOf(1.255528, -0.076749, -0.178779),
            doubleArrayOf(-0.078411, 0.930809, 0.147602),
            doubleArrayOf(0.004733, 0.691367, 0.303900),
        ),
    )

    private fun repoFile(relative: String): File {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val candidate = File(dir, relative)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        assertTrue("找不到 $relative，色板审计不作数", false)
        throw IllegalStateException("unreachable")
    }

    private fun themeSource(): String = repoFile("android/app/src/main/java/zcx/datainsight/ui/Theme.kt").readText(Charsets.UTF_8)

    private fun schemeBlock(theme: String, scheme: String): String {
        val at = theme.indexOf("val $scheme =")
        assertTrue("Theme.kt 找不到 $scheme", at >= 0)
        val rest = theme.substring(at)
        val end = rest.indexOf("\n)")
        return if (end > 0) rest.substring(0, end) else rest
    }

    private fun rgbOf(hex: String): IntArray {
        val n = hex.removePrefix("#").removePrefix("0x").removePrefix("FF").toLong(16)
        return intArrayOf(((n shr 16) and 0xFF).toInt(), ((n shr 8) and 0xFF).toInt(), (n and 0xFF).toInt())
    }

    private fun schemeColor(theme: String, scheme: String, key: String): IntArray {
        val block = schemeBlock(theme, scheme)
        val entry = Regex("""[({,]\s*$key\s*=\s*([^,\n]+)""").find(block)
        assertTrue("$scheme 缺少 $key", entry != null)
        val token = entry!!.groupValues[1].trim()
        Regex("""Color\(0xFF([0-9A-Fa-f]{6})\)""").find(token)?.let { return rgbOf(it.groupValues[1]) }
        if (token == "Color.White") return intArrayOf(255, 255, 255)
        if (token == "Color.Black") return intArrayOf(0, 0, 0)
        val named = Regex("""val $token = Color\(0xFF([0-9A-Fa-f]{6})\)""").find(theme)
        assertTrue("$scheme.$key 引用的 $token 找不到定义", named != null)
        return rgbOf(named!!.groupValues[1])
    }

    private fun palette(theme: String, name: String): List<IntArray> {
        val start = theme.indexOf("val $name = AppChartPalette(")
        assertTrue("Theme.kt 找不到色板 $name", start >= 0)
        val block = theme.substring(start, theme.indexOf("\n)", start))
        return Regex("""Color\(0xFF([0-9A-Fa-f]{6})\)""").findAll(block).map {
            val n = it.groupValues[1].toLong(16)
            intArrayOf(((n shr 16) and 0xFF).toInt(), ((n shr 8) and 0xFF).toInt(), (n and 0xFF).toInt())
        }.toList()
    }

    private fun linear(v: Int): Double {
        val s = v / 255.0
        return if (s <= 0.03928) s / 12.92 else ((s + 0.055) / 1.055).pow(2.4)
    }

    private fun luminance(rgb: IntArray): Double =
        0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])

    private fun contrast(a: IntArray, b: IntArray): Double {
        val la = luminance(a)
        val lb = luminance(b)
        return (maxOf(la, lb) + 0.05) / (minOf(la, lb) + 0.05)
    }

    private fun simulate(rgb: IntArray, kind: String?): DoubleArray {
        val lin = doubleArrayOf(linear(rgb[0]), linear(rgb[1]), linear(rgb[2]))
        val v = if (kind == null) lin else {
            val m = machado.getValue(kind)
            DoubleArray(3) { i -> (m[i][0] * lin[0] + m[i][1] * lin[1] + m[i][2] * lin[2]).coerceIn(0.0, 1.0) }
        }
        return v
    }

    private fun lab(rgb: IntArray, kind: String? = null): DoubleArray {
        val v = simulate(rgb, kind)
        val x = 0.4124 * v[0] + 0.3576 * v[1] + 0.1805 * v[2]
        val y = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
        val z = 0.0193 * v[0] + 0.1192 * v[1] + 0.9505 * v[2]
        fun f(t: Double): Double = if (t > 0.008856) t.pow(1.0 / 3.0) else 7.787 * t + 16.0 / 116.0
        val fx = f(x / 0.95047)
        val fy = f(y)
        val fz = f(z / 1.08883)
        return doubleArrayOf(116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))
    }

    private fun deltaE(a: IntArray, b: IntArray, kind: String? = null): Double {
        val la = lab(a, kind)
        val lb = lab(b, kind)
        return sqrt((la[0] - lb[0]).pow(2) + (la[1] - lb[1]).pow(2) + (la[2] - lb[2]).pow(2))
    }

    private fun minDeltaE(colors: List<IntArray>, kind: String? = null): Double {
        var min = Double.MAX_VALUE
        for (i in colors.indices) for (j in i + 1 until colors.size) {
            min = minOf(min, deltaE(colors[i], colors[j], kind))
        }
        return min
    }

    private fun audit(name: String, scheme: String, minCvd: Double) {
        val theme = themeSource()
        val colors = palette(theme, name)
        assertEquals("$name 必须仍是 8 色分类色板", 8, colors.size)
        val surface = schemeColor(theme, scheme, "surface")
        val container = schemeColor(theme, scheme, "surfaceContainerLow")
        for ((index, color) in colors.withIndex()) {
            assertTrue("$name[$index] 对 surface 对比度 ${"%.2f".format(contrast(color, surface))}:1 < 3.0", contrast(color, surface) >= 3.0)
            assertTrue("$name[$index] 对 surfaceContainerLow 对比度 ${"%.2f".format(contrast(color, container))}:1 < 3.0", contrast(color, container) >= 3.0)
        }
        assertTrue("$name 正常视觉最小 ΔE ${"%.1f".format(minDeltaE(colors))} < 20", minDeltaE(colors) >= 20.0)
        for (kind in listOf("protan", "deutan", "tritan")) {
            val d = minDeltaE(colors, kind)
            assertTrue("$name 在 $kind 模拟下最小 ΔE ${"%.1f".format(d)} < $minCvd", d >= minCvd)
        }
        val lStar = colors.map { lab(it)[0] }
        assertTrue("$name 明度层次过窄（L* 极差 ${"%.1f".format(lStar.max() - lStar.min())}）", lStar.max() - lStar.min() >= 18.0)
        // 自证：灰度公式在纯白/纯黑上必须给出 21:1，避免尺子把别的东西当对比度。
        assertTrue(abs(contrast(intArrayOf(255, 255, 255), intArrayOf(0, 0, 0)) - 21.0) < 0.01)
    }

    @Test
    fun `浅色分类色板通过对比度与色盲模拟`() = audit("LightChartPalette", "LightScheme", minCvd = 8.0)

    @Test
    fun `暗色分类色板通过对比度与色盲模拟`() = audit("DarkChartPalette", "DarkScheme", minCvd = 15.0)
}
