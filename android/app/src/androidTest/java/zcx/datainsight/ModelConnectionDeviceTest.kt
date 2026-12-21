package zcx.datainsight

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import zcx.datainsight.platform.agent.ConnectionInput
import zcx.datainsight.platform.agent.ConnectionOutcome
import zcx.datainsight.platform.agent.ModelChatFetch
import zcx.datainsight.platform.agent.ModelConnectionTester
import zcx.datainsight.platform.agent.ModelEndpoint
import zcx.datainsight.platform.agent.ModelListFetch
import zcx.datainsight.platform.agent.OpenAiCompatLlmClient

/** 模拟器内真 OkHttp 回路环桩；只用 test-only-key，不访问任何真实厂商。 */
@RunWith(AndroidJUnit4::class)
class ModelConnectionDeviceTest {

    @Test
    fun chatAndModels_走真实运输且完整端点不重复拼接() {
        val port = InstrumentationRegistry.getArguments().getString("mockPort")
            ?: error("缺少 mockPort；先启动 android/model-connection-mock.mjs 并 adb reverse")
        val base = "http://127.0.0.1:$port/v1"
        val key = "test-only-key"

        val listed = ModelConnectionTester.test(ModelChatFetch, ModelListFetch, ConnectionInput(base, "mock-model", key, true))
        assertTrue("应连接成功：$listed", listed is ConnectionOutcome.Connected)
        assertEquals(listOf("mock-model", "other-model"), (listed as ConnectionOutcome.Connected).models)

        val full = ModelConnectionTester.test(
            ModelChatFetch, ModelListFetch, ConnectionInput("$base/chat/completions", "mock-model", key, true),
        )
        assertTrue("完整聊天端点也应成功：$full", full is ConnectionOutcome.Connected)

        val client = OpenAiCompatLlmClient(ModelEndpoint(base, "mock-model", key))
        assertEquals("pong", client.chat("mock-model", listOf("user" to "ping"), 0.0, 1).text)
        println("MODEL_CONNECTION_DEVICE|base=$base|listed=${listed.models?.size}|full=ok|chat=pong")
    }

    @Test
    fun streamRequest_收到JSON回执时回退为完整增量() {
        val port = InstrumentationRegistry.getArguments().getString("mockPort")
            ?: error("缺少 mockPort")
        val client = OpenAiCompatLlmClient(ModelEndpoint("http://127.0.0.1:$port/v1", "mock-model", "test-only-key"))
        val seen = mutableListOf<String>()
        val result = client.streamChat("mock-model", listOf("user" to "ping"), 0.0, 1, seen::add)
        assertEquals("pong", result.text)
        assertEquals(listOf("pong"), seen)
        println("MODEL_CONNECTION_DEVICE|streamJsonFallback=ok|chars=${result.text.length}")
    }

    @Test
    fun noKeyService_不发认证头且列表404不冒充连接失败() {
        val port = InstrumentationRegistry.getArguments().getString("mockPort")
            ?: error("缺少 mockPort")
        val outcome = ModelConnectionTester.test(
            ModelChatFetch,
            ModelListFetch,
            ConnectionInput("http://127.0.0.1:$port/noauth/v1", "mock-model", "", requiresKey = false),
        )
        assertTrue("无 Key 服务应连接成功：$outcome", outcome is ConnectionOutcome.Connected)
        assertEquals(null, (outcome as ConnectionOutcome.Connected).models)
        assertTrue(outcome.note.contains("手动填写模型名"))

        val client = OpenAiCompatLlmClient(ModelEndpoint("http://127.0.0.1:$port/noauth/v1", "mock-model", ""))
        assertEquals("pong", client.chat("mock-model", listOf("user" to "ping"), 0.0, 1).text)
        println("MODEL_CONNECTION_DEVICE|noKey=ok|list=unsupported|chat=pong")
    }
}
