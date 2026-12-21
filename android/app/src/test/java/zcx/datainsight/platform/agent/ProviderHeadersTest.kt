package zcx.datainsight.platform.agent

import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** OpenCode Go 的客户端标识与会话头（官方 Where can I use it）。 */
class ProviderHeadersTest {
    private val openCode = "https://opencode.ai/inference/go/openai/v1/chat/completions"

    @Test
    fun `opencode 域名识别`() {
        assertTrue(ProviderHeaders.isOpenCode(openCode))
        assertTrue(ProviderHeaders.isOpenCode("https://opencode.ai/inference/openai/v1/models"))
        assertFalse(ProviderHeaders.isOpenCode("https://api.openai.com/v1/chat/completions"))
    }

    @Test
    fun `OpenCode 请求带 UA 与会话头`() {
        val builder = Request.Builder().url(openCode)
        ProviderHeaders.apply(builder, openCode, "session-1")
        val request = builder.build()
        assertTrue(request.header("User-Agent")!!.startsWith("DataInsight/"))
        assertEquals("session-1", request.header("x-opencode-session"))
    }

    @Test
    fun `其他厂商只带 UA 不带会话头`() {
        val url = "https://api.openai.com/v1/chat/completions"
        val builder = Request.Builder().url(url)
        ProviderHeaders.apply(builder, url)
        val request = builder.build()
        assertTrue(request.header("User-Agent")!!.startsWith("DataInsight/"))
        assertNull(request.header("x-opencode-session"))
    }
}
