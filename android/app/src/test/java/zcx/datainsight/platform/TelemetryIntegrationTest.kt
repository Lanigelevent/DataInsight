package zcx.datainsight.platform

import android.content.Context
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class TelemetryIntegrationTest {
    private val app get() = RuntimeEnvironment.getApplication()

    private fun prefs() = app.getSharedPreferences(TelemetryPolicy.PREFS_NAME, Context.MODE_PRIVATE)

    private fun queueDir() = File(app.filesDir, "telemetry/queue")

    @Before
    fun setUp() {
        Telemetry.resetForTest()
        queueDir().parentFile?.deleteRecursively()
        prefs().edit().clear().commit()
        Telemetry.initialize(app)
    }

    @After
    fun tearDown() {
        Telemetry.resetForTest()
        queueDir().parentFile?.deleteRecursively()
        prefs().edit().clear().commit()
    }

    @Test
    fun `默认关闭不采集，关闭开关会清空待发队列`() {
        assertFalse(Telemetry.isEnabled())
        Telemetry.record("app_start", mapOf("versionName" to "1.2.13"))
        Telemetry.recordCrash("main", IllegalStateException("token=secret123"))
        assertEquals(0, Telemetry.pending())

        Telemetry.setOptIn(app, true)
        assertTrue(Telemetry.isEnabled())
        Telemetry.recordCrash("main", IllegalStateException("failed sk-ABCDEF123456"))
        Telemetry.record("analysis_finished", mapOf("outcome" to "Modelled", "elapsedMs" to 42))
        assertEquals(2, Telemetry.pending())
        val payloads = queueDir().listFiles().orEmpty().map { it.readText(Charsets.UTF_8) }
        val kinds = payloads.map { org.json.JSONObject(it).getString("kind") }.toSet()
        assertEquals(setOf("crash", "analysis_finished"), kinds)
        assertFalse("crash 事件必须脱敏凭据", payloads.joinToString("\n").contains("sk-ABCDEF123456"))

        Telemetry.setOptIn(app, false)
        assertFalse(Telemetry.isEnabled())
        assertEquals(0, Telemetry.pending())
        Telemetry.record("app_start", emptyMap())
        assertEquals(0, Telemetry.pending())
        assertEquals("false", prefs().getString(TelemetryPolicy.KEY_OPT_IN, null))
    }

    @Test
    fun `optin 状态持久化并在重新初始化后恢复`() {
        Telemetry.setOptIn(app, true)
        Telemetry.resetForTest()
        Telemetry.initialize(app)
        assertTrue(Telemetry.isEnabled())
        Telemetry.record("app_start", emptyMap())
        assertEquals(1, Telemetry.pending())
    }
}
