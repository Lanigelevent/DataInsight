package zcx.datainsight.platform

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StudioApiTest {
    @Test
    fun `未接线时七个 Studio 动作返回可读失败`() {
        val services = LocalServices(null)
        val status = services.studioStatus()
        assertTrue(status is StudioOutcome.Failure)
        assertTrue((status as StudioOutcome.Failure).error.contains("没有接线"))
        assertTrue(services.studioSendCode("13800000000") is StudioOutcome.Failure)
        assertTrue(services.studioLogin("13800000000", "123456") is StudioOutcome.Failure)
        assertTrue(services.studioPasteSession("cookie") is StudioOutcome.Failure)
        assertTrue(services.studioLogout() is StudioOutcome.Failure)
        assertTrue(services.studioEnable(true) is StudioOutcome.Failure)
        assertTrue(services.studioModels() is StudioOutcome.Failure)
    }

    @Test
    fun `本地接线状态开关与退出走本地文件不触网`() {
        val dir = Files.createTempDirectory("local-services-studio").toFile()
        try {
            val services = LocalServices(dir)
            val initial = services.studioStatus()
            assertTrue(initial is StudioOutcome.Success)
            val enabled = services.studioEnable(false, model = "step-1")
            assertTrue(enabled is StudioOutcome.Success)
            val loggedOut = services.studioLogout()
            assertTrue(loggedOut is StudioOutcome.Success)
            assertEquals(StudioOutcome.Success::class, loggedOut::class)
        } finally {
            dir.deleteRecursively()
        }
    }
}
