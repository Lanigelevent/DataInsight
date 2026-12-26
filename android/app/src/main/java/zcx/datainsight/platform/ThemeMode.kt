package zcx.datainsight.platform

/** 外观模式：跟随系统 / 固定浅色 / 固定深色；存储值只认这三个稳定 id，未知回退系统。 */
enum class ThemeMode(val id: String, val label: String) {
    SYSTEM("system", "跟随系统"),
    LIGHT("light", "浅色"),
    DARK("dark", "深色");

    companion object {
        fun parse(raw: String?): ThemeMode = entries.firstOrNull { it.id == raw } ?: SYSTEM
    }
}
