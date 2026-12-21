package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * 「存储」卡的本机行（D5 `T-398` 第二半）。
 *
 * 钉三件事：数得出的三格真从本机来、数不出来的两格**明写没有出处**、
 * 以及"还没数过"与"数出 0"在界面上不许合成同一句话。
 */
class StorageRowsTest {
    private fun rows(used: Int?, capacity: Int?, unreadable: Int?) =
        StorageRows.local("/data/user/0/zcx.datainsight/files/datasets", used, capacity, unreadable).toMap()

    @Test
    fun 数得出的三格用本机现读() {
        val r = rows(3, 20, 0)
        assertEquals("3 / 20", r["已用份数"])
        assertEquals("无", r["读不出的文件"])
        assertEquals("/data/user/0/zcx.datainsight/files/datasets", r["目录"])
    }

    @Test
    fun 读不出的件数要说清它拦的是什么() {
        val r = rows(3, 20, 2)
        assertTrue(r["读不出的文件"]!!.contains("2 件"))
        assertTrue("与导入那句同一口径：件在场时导入被拒并点名", r["读不出的文件"]!!.contains("导入会被拒绝"))
    }

    @Test
    fun 还没数过不折成零份() {
        val r = rows(null, null, null)
        assertEquals("还没数过（不是零份）", r["已用份数"])
        assertEquals("还没数过", r["读不出的文件"])
        assertEquals("份数还没数过", StorageRows.collapsedHint(null, null, 0).let { it.substringAfter("· ") })
    }

    @Test
    fun 落盘与最近写错误不假装本机有() {
        val r = rows(1, 20, 0)
        assertEquals(StorageRows.NO_LOCAL_SOURCE, r["落盘"])
        assertEquals(StorageRows.NO_LOCAL_SOURCE, r["最近写盘错误"])
        assertTrue(
            "这一句必须点名「只存在于已退役的引擎那一路」，而不是留一个看起来像确认值的『开』",
            r["落盘"]!!.contains("已退役的引擎"),
        )
    }
}
