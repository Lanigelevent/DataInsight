package zcx.datainsight.platform.agent

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** 测试连接必须问真实聊天端点；模型列表只是附带的最佳努力结果。 */
class ModelConnectionTest {

    private val base = "https://api.example.com/v1"
    private val key = "sk-abcdefghijklmnop"
    private val ok = """{"choices":[{"message":{"content":"pong"},"finish_reason":"stop"}]}"""

    @Test
    fun `聊天成功且列表可用时一并交回模型名`() {
        val post = HttpPost { url, bearer, body ->
            assertEquals("/v1/chat/completions", url.toHttpUrlForTest().encodedPath)
            assertEquals(key, bearer)
            assertEquals("m", JSONObject(body).getString("model"))
            200 to ok
        }
        val get = HttpGet { _, _ -> 200 to """{"data":[{"id":"m"}]}""" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true))
        assertTrue(outcome is ConnectionOutcome.Connected)
        assertEquals(listOf("m"), (outcome as ConnectionOutcome.Connected).models)
    }

    @Test
    fun `聊天成功但列表接口不存在仍算连接成功`() {
        val post = HttpPost { _, _, _ -> 200 to ok }
        val get = HttpGet { _, _ -> 404 to "" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true))
        assertTrue(outcome is ConnectionOutcome.Connected)
        assertEquals(null, (outcome as ConnectionOutcome.Connected).models)
        assertTrue(outcome.note.contains("手动填写模型名"))
    }

    @Test
    fun `认证失败发生在聊天端点且不再追问列表`() {
        var listCalls = 0
        val post = HttpPost { _, _, _ -> 401 to "" }
        val get = HttpGet { _, _ -> listCalls += 1; 200 to "{}" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true))
        assertEquals(ConnectionOutcome.Auth(401), outcome)
        assertEquals(0, listCalls)
    }

    @Test
    fun `OpenCode Zen 免费层 403 给出付费额度提示`() {
        val post = HttpPost { _, _, _ ->
            403 to """{"error":{"code":"FreeTierError","message":"OpenCode's free tier can only be used from within OpenCode"}}"""
        }
        val get = HttpGet { _, _ -> 404 to "" }
        val outcome = ModelConnectionTester.test(
            post, get,
            ConnectionInput(
                "https://opencode.ai/inference/openai/v1", "gpt-5.4-mini", key, true, "opencode-zen",
            ),
        )
        assertTrue(outcome is ConnectionOutcome.Auth)
        assertEquals(403, (outcome as ConnectionOutcome.Auth).code)
        assertTrue("提示缺付费额度说明：${outcome.hint}", outcome.hint!!.contains("付费额度"))
        assertTrue(ModelConnectionTester.wording(outcome).contains("付费额度"))
    }

    @Test
    fun `普通 403 不冒充 OpenCode 提示`() {
        val post = HttpPost { _, _, _ -> 403 to """{"error":{"message":"forbidden"}}""" }
        val get = HttpGet { _, _ -> 404 to "" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true, "custom"))
        assertTrue(outcome is ConnectionOutcome.Auth)
        assertEquals(null, (outcome as ConnectionOutcome.Auth).hint)
    }

    @Test
    fun `无需Key的服务用空Key测试且不带认证头`() {
        var bearer: String? = null
        val post = HttpPost { _, value, _ -> bearer = value; 200 to ok }
        val get = HttpGet { _, _ -> 404 to "" }
        val outcome = ModelConnectionTester.test(
            post, get, ConnectionInput("http://127.0.0.1:11434/v1", "local", "", requiresKey = false),
        )
        assertTrue(outcome is ConnectionOutcome.Connected)
        assertEquals("", bearer)
    }

    @Test
    fun `完整聊天端点不会重复拼接`() {
        val post = HttpPost { url, _, _ ->
            assertEquals("/v1/chat/completions", url.toHttpUrlForTest().encodedPath)
            200 to ok
        }
        val get = HttpGet { _, _ -> 404 to "" }
        assertTrue(
            ModelConnectionTester.test(post, get, ConnectionInput("$base/chat/completions", "m", key, true)) is ConnectionOutcome.Connected,
        )
    }

    @Test
    fun `坏聊天回执不冒充连接成功`() {
        val post = HttpPost { _, _, _ -> 200 to "not json" }
        val get = HttpGet { _, _ -> 200 to "{}" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true))
        assertTrue(outcome is ConnectionOutcome.InvalidResponse)
    }

    @Test
    fun `合法choices即使content为空也证明聊天端点已通`() {
        val post = HttpPost { _, _, _ -> 200 to """{"choices":[{"message":{"content":null},"finish_reason":"length"}]}""" }
        val get = HttpGet { _, _ -> 404 to "" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true))
        assertTrue("连接测试只证明端点/认证/协议已通：$outcome", outcome is ConnectionOutcome.Connected)
    }

    @Test
    fun `聊天已通但列表认证不足时不再反说Key无效`() {
        val post = HttpPost { _, _, _ -> 200 to ok }
        val get = HttpGet { _, _ -> 403 to "" }
        val outcome = ModelConnectionTester.test(post, get, ConnectionInput(base, "m", key, true))
        assertTrue(outcome is ConnectionOutcome.Connected)
        val note = ModelConnectionTester.wording(outcome)
        assertTrue(note.contains("聊天已通"))
        assertTrue(!note.contains("这把 Key"))
    }

    @Test
    fun `Qwen官方Key与端点错配时在发请求前拦住`() {
        var calls = 0
        val post = HttpPost { _, _, _ -> calls += 1; 200 to ok }
        val get = HttpGet { _, _ -> 200 to "{}" }
        val outcome = ModelConnectionTester.test(
            post,
            get,
            ConnectionInput(QwenAccessMode.PAY_AS_YOU_GO.baseUrl, "m", "sk-sp-abcdefghijklmnop", true, "qwen"),
        )
        assertTrue(outcome is ConnectionOutcome.NotConfigured)
        assertTrue((outcome as ConnectionOutcome.NotConfigured).reason.contains("端点类型不匹配"))
        assertEquals(0, calls)
    }

    @Test
    fun `QwenTokenPlan使用官方Plan端点可正常测试`() {
        val post = HttpPost { _, _, _ -> 200 to ok }
        val get = HttpGet { _, _ -> 404 to "" }
        val outcome = ModelConnectionTester.test(
            post,
            get,
            ConnectionInput(QwenAccessMode.TOKEN_PLAN.baseUrl, "m", "sk-sp-abcdefghijklmnop", true, "qwen-token-plan"),
        )
        assertTrue(outcome is ConnectionOutcome.Connected)
    }

    @Test
    fun `连接输入toString不泄露Key`() {
        val input = ConnectionInput("$base?api-key=$key", "m", key, true)
        assertTrue(!input.toString().contains(key))
        assertTrue(!input.toString().contains(base))
        assertTrue(input.toString().contains("key=***"))
        assertTrue(input.toString().contains("address=已配置"))
    }

    private fun String.toHttpUrlForTest(): HttpUrl = this.toHttpUrlOrNull()!!
}
