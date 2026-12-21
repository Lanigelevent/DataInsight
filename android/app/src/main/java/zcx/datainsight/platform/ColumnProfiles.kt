package zcx.datainsight.platform

import com.stragent.core.dataset.ColumnStat

/**
 * 列画像的本机出处（批 CT-1-f）：core 的 `summarize` 现算，不再向引擎要 `insight_get_column_profile`。
 *
 * 类型说法与引擎那份逐字同形（`number` / `text`），所以 [ColumnChoice.typeLabel] 一字不改；
 * `distinct` 保持可空——core 没算出来时不许折成 0（把没观测过的东西装扮成确认值是 C-040 禁的）。
 */
object ColumnProfiles {

    fun of(stats: List<ColumnStat>): List<ColumnChoice> = stats.map {
        ColumnChoice(name = it.name, type = it.type.name.lowercase(), distinct = it.distinct, missing = it.missing)
    }
}
