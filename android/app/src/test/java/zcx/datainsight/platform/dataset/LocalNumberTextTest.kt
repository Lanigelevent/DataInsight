package zcx.datainsight.platform.dataset

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * 数字文本的形式对齐（批 CT-0b 收尾追加）。
 *
 * 期望值不是"我以为 JS 会怎么写"：逐条来自引擎 `parseTableFile` 在同一批字节上的实测读数
 * （`android/build/ct0b-divergence-probe.cjs` 现跑现取，抄在本文件里时逐条对过）。
 * 四条最容易写错的是 `-0` 给 `0`、`1e21` 给 `1e+21`（不是定点）、`1.23e-4` 给 `0.000123`
 * （不是指数形式）、`9.999999999999999e22` 给 `1e+23`（最短可回读，不是 16 位）。最后这一条
 * 是本批第一版真的写错过的：它照 Kotlin 的习惯抄了 `Double.toString` 的位数，而引擎给的是 `1e+23`
 * ——抓出它的是 `LocalImportParityTest` 对冻结基准的逐格比，不是这条测试自己。
 * 这几条一旦按 Kotlin 习惯写，用户看到的单元格内容就变了，而行数、列数、类型推断全都照样对得上，
 * 别的格子一个都不会红。
 */
class LocalNumberTextTest {

    private val cases = listOf(
        1e-7 to "1e-7", 1e21 to "1e+21", 1.0 to "1", -0.0 to "0", 0.1 to "0.1",
        1.5e-8 to "1.5e-8", 1e20 to "100000000000000000000", 3e-5 to "0.00003",
        1234.5 to "1234.5", 1.23e-4 to "0.000123", 2e-6 to "0.000002",
        9.999999999999999e22 to "1e+23", 1e7 to "10000000",
        1.2345678e7 to "12345678", 1e-3 to "0.001", 1e-4 to "0.0001",
        1.0e19 to "10000000000000000000", 0.0 to "0", 2.0 to "2", -3.5 to "-3.5",
    )

    @Test
    fun `形式与引擎逐字相同的 20 组`() {
        val bad = cases.filter { (v, want) -> NumberTextForm.jsNumberText(v) != want }
            .map { (v, want) -> "输入 $v → 本机 ${NumberTextForm.jsNumberText(v)} ≠ 引擎 $want" }
        assertEquals("数字文本形式差异：\n" + bad.joinToString("\n"), emptyList<String>(), bad)
    }

    @Test
    fun `NaN 与两个无穷按引擎写法给`() {
        assertEquals("NaN", NumberTextForm.jsNumberText(Double.NaN))
        assertEquals("Infinity", NumberTextForm.jsNumberText(Double.POSITIVE_INFINITY))
        assertEquals("-Infinity", NumberTextForm.jsNumberText(Double.NEGATIVE_INFINITY))
    }
}
