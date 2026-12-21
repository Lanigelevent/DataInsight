package zcx.datainsight.platform.dataset

/**
 * 最短可回读的十进制形式（批 CT-0b 收尾 · 给 `LocalTextSupport.jsNumberText` 供数字与位移）。
 *
 * 单独一件而不是塞进 `LocalTextSupport`，原因不体面但真实：那个 object 已经 10 个函数，
 * detekt 的 `TooManyFunctions` 阈值是 11（到阈值就报），再塞就红；把规范算法收在一件里也更好看。
 */
internal object NumberTextForm {

    /**
     * 数字文本 = 引擎那侧 `String(Number)` 的写法（ECMAScript `Number::toString` 的三段规则）。
     *
     * 不能拿 `Double.toString` 的结果直接改排版：JDK17 在 `9.999999999999999e22` 上给的是 16 位数字，
     * 而这枚 double 的**最短可回读**形式是 `1e23`，引擎实测就给 `1e+23`（另一处实测是
     * `1.2345678901234567E19` → `12345678901234567000`）。所以先按规范求最短可回读数字，
     * 再按三段条件选写法：`k ≤ n ≤ 21` 定点补零、`0 < n ≤ 21` 小数点插在第 n 位后、
     * `-6 < n ≤ 0` 写 `0.` 前补零、其余指数形式（一位数字时不写小数点，`e+` / `e-`）。
     * 上游 core 给的不止 Double（org.json 会给 Int / Long / BigDecimal），统一落到 double 再排版
     * ——引擎里所有数字都是 double。
     *
     * 期望值不靠推测：逐条与引擎冻结的 `exp-numbers.json` 基准同字节，
     * 算法先在 `android/build/ct0b-jsnum-proto.cjs` 里与 V8 原生 `String(v)` 逐条交叉验通。
     */
    fun jsNumberText(value: Double): String {
        if (value.isNaN()) return "NaN"
        if (value.isInfinite()) return if (value > 0) "Infinity" else "-Infinity"
        val neg = value < 0.0
        val abs = kotlin.math.abs(value)
        if (abs == 0.0) return "0"
        val (digits, n) = shortestDigits(abs)
        val k = digits.length
        val out = when {
            k <= n && n <= 21 -> digits + "0".repeat(n - k)
            n in 1..21 -> digits.substring(0, n) + "." + digits.substring(n)
            n in -5..0 -> "0." + "0".repeat(-n) + digits
            else -> {
                val head = if (k == 1) digits else digits.substring(0, 1) + "." + digits.substring(1)
                val e1 = n - 1
                head + "e" + (if (e1 >= 0) "+" else "-") + kotlin.math.abs(e1)
            }
        }
        return if (neg && out != "0") "-$out" else out
    }

    /**
     * 返回（去掉前后多余零的数字串，n），n 满足 10^(n-1) ≤ abs < 10^n。
     *
     * 逐档取该精度下的科学计数形式（`%e` 正确舍入 ⇒ 该位长内离原值最近的那一个），
     * 第一个能回读成同一个 double 的位长就是 ECMAScript 规范要的"最短"。
     * 17 位对任何有限 double 都够回读，所以取不到时落到 17 位那一档，不留"不可能发生"的分支。
     * `%e` 恒把一位有效数字放在小数点前 ⇒ n = 指数 + 1，被 trim 掉的小数点前那一步再补回位移。
     */
    fun shortestDigits(abs: Double): Pair<String, Int> {
        var text = String.format(java.util.Locale.ROOT, "%.16e", abs)
        for (p in 1..16) {
            val candidate = String.format(java.util.Locale.ROOT, "%.${p - 1}e", abs)
            if (candidate.toDouble() == abs) {
                text = candidate
                break
            }
        }
        val mantissa = text.substringBefore('e').replace(".", "")
        val significant = mantissa.trimStart('0')
        val exponent = text.substringAfter('e').toInt()
        return significant.trimEnd('0') to (exponent + 1 - (mantissa.length - significant.length))
    }
}
