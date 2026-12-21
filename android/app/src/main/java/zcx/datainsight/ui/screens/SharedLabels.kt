package zcx.datainsight.ui.screens

/**
 * 两个跨页共用的说法（批 BP 从已删除的 `HomeScreen.kt` 里搬出来，**逐字未改**）。
 *
 * 为什么单独立一个文件：概览改造成工作台之后（D3-D-059 决策 1），原来的引擎卡与统计卡整块下架，
 * 但 `readyLabel` 还被设置页的「引擎」卡用着、`formatTime` 还被数据集页与会话列表用着——
 * 它们不是"概览页的东西"，是**页与页共用的口径**。留在某个页面文件里，删那个页面就会把别人的
 * 说法一起删掉（这次编译当场报的就是这个：三处 `Unresolved reference`）。
 */
internal fun readyLabel(pid: Int?): String =
    if (pid != null && pid > 0) "就绪 · pid $pid" else "就绪"

/** 时间戳 → 人话（没写出来就如实留空）。 */
internal fun formatTime(millis: Long): String {
    if (millis <= 0L) return "—"
    val format = java.text.SimpleDateFormat("MM-dd HH:mm:ss", java.util.Locale.getDefault())
    return format.format(java.util.Date(millis))
}
