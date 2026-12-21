package zcx.datainsight.platform

/**
 * 「存储」这张卡的本机行（D5 `T-398` 的第二半）。
 *
 * 现场：引擎整轮起不来时这张卡收起态写「引擎未就绪」、展开态写「引擎尚未就绪，存储实况未知」——
 * 而批 CT-0a 之后**数据权威就在本机沙箱**，份数与读不出的件数本来就数得出来（数据集页那句
 * 「共 N 份」用的就是同一份清单）。所以这里不是新造读数，是把已经有的那份接上。
 *
 * 三条口径：
 * ① 只交本机数得出的三格：目录、已用份数、读不出的件数；
 * ② **落盘开关与最近写盘错误不假装本机有**：那两格是引擎 `/health.storage` 的说法
 *    （`persist` 是引擎的写盘开关、`lastWriteError` 是引擎侧的最近一次失败），
 *    本机沙箱没有"关掉落盘"这一档，写盘失败是以 `Rejected` / 提示交回调用方的，不是一格常驻状态。
 *    所以这两格明写"这一格的出处在引擎侧"，**不许**折成"开"或"无"——把没有的观测装扮成确认值，
 *    是 C-040 与"store 三态"那两条锁禁的事；
 * ③ 份数是**未筛选**的清单长度，不是搜索框那页看到的条数（两处不同数会被读成"清单丢了"）。
 */
object StorageRows {

    const val NO_LOCAL_SOURCE = "这一格本机没有对应观测（只存在于已退役的引擎那一路）"

    /**
     * `used` / `unreadable` 用 `Int?`：`null` 是"还没数过"，与"数出 0 份"是两种真相。
     * 空表与没数过在界面上长得一样，而结论完全不一样（批 CC 那条口径）。
     */
    fun local(dir: String, used: Int?, capacity: Int?, unreadable: Int?): List<Pair<String, String>> = listOf(
        "目录" to dir.ifBlank { "—" },
        "已用份数" to if (used == null || capacity == null) "还没数过（不是零份）" else "$used / $capacity",
        "读不出的文件" to when {
            unreadable == null -> "还没数过"
            unreadable == 0 -> "无"
            else -> "$unreadable 件（清单里不计为数据集，导入会被拒绝并点名）"
        },
        "落盘" to NO_LOCAL_SOURCE,
        "最近写盘错误" to NO_LOCAL_SOURCE,
    )

    /** 收起态那句摘要：数过才报数，没数过就说没数过，不折成「0 / 20」。 */
    fun collapsedHint(used: Int?, capacity: Int?, unreadable: Int?): String = buildString {
        append("数据集落在本机私有目录 · ")
        append(if (used == null || capacity == null) "份数还没数过" else "已用 $used / $capacity 份")
        if (unreadable != null && unreadable > 0) append(" · $unreadable 件读不出")
    }
}
