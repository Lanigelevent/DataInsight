package zcx.datainsight.platform.agent

/**
 * QA 基准载体专用的数字格式纪律：只进基准提示词（含数字题面），不改生产报告提示词。
 * 2026-12-27 离线归因补充：120 例里 20.0 / 8.0 两例数值正确但带多余尾零，故显式要求去掉。
 */
object LocalBenchmarkDiscipline {
    const val NUMBER_FORMAT_RULE = "本地数字格式纪律：数字一律用阿拉伯数字原样书写（如 2000、700），不要写成中文数字（如两千、七百），不要加千分位逗号（如 2,000）；小数结果去掉无意义的末尾零（如 8.0 输出 8）。"

    fun suffixFor(prompt: String): String = if (prompt.any { it.isDigit() }) "\n$NUMBER_FORMAT_RULE" else ""
}
