package zcx.datainsight.platform

import org.junit.Assert.assertEquals
import org.junit.Test

class ThemeModeTest {
    @Test
    fun `存储 id 可往返，未知值回退跟随系统`() {
        assertEquals(ThemeMode.SYSTEM, ThemeMode.parse(null))
        assertEquals(ThemeMode.SYSTEM, ThemeMode.parse("unknown"))
        for (mode in ThemeMode.entries) assertEquals(mode, ThemeMode.parse(mode.id))
        assertEquals("跟随系统", ThemeMode.SYSTEM.label)
        assertEquals("浅色", ThemeMode.LIGHT.label)
        assertEquals("深色", ThemeMode.DARK.label)
    }
}
