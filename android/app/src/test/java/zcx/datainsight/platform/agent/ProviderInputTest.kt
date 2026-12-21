package zcx.datainsight.platform.agent

import org.junit.Assert.assertEquals
import org.junit.Test

class ProviderInputTest {
    @Test
    fun `全角 URL 与模型标点归一化为 ASCII`() {
        assertEquals("http://127.0.0.1:18081/v1", ProviderInput.normalize("ｈｔｔｐ：／／１２７。０。０。１：１８０８１／ｖ１"))
        assertEquals("mock-model", ProviderInput.normalize("ｍｏｃｋ－ｍｏｄｅｌ"))
    }

    @Test
    fun `首尾空白清理且合法 ASCII 不变`() {
        assertEquals("https://api.example.com/v1", ProviderInput.normalize("  https://api.example.com/v1  "))
    }
}
