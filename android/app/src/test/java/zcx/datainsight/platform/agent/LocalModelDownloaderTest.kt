package zcx.datainsight.platform.agent

import java.io.ByteArrayInputStream
import java.io.File
import java.security.MessageDigest
import kotlin.io.path.createTempDirectory
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import okio.Buffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalModelDownloaderTest {
    private fun sha(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun spec(baseUrl: String, aSha: String = sha("abc"), bSha: String = sha("hello")) =
        LocalModelSpec.parse(
            """{"id":"m","name":"M","repo":"r","baseUrl":"$baseUrl","files":[
              {"path":"a.txt","bytes":3,"sha256":"$aSha"},
              {"path":"sub/b.txt","bytes":5,"sha256":"$bSha"}]}""",
        )

    private fun response(body: String) = MockResponse.Builder().code(200).body(Buffer().writeUtf8(body)).build()

    private fun client() = OkHttpClient()

    @Test
    fun `下载两文件 逐件校验 写 ready`() {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(response("abc"))
            server.enqueue(response("hello"))
            val root = createTempDirectory("dl").toFile()
            var last = 0L
            val status = runBlocking {
                LocalModelDownloader(client()) { done, total, _ -> last = done; assertEquals(8L, total) }
                    .download(spec(server.url("/").toString()), root)
            }
            assertEquals(LocalModelStatus.Ready, status)
            assertEquals(2, server.requestCount)
            assertEquals(8L, last)
            assertTrue(File(root, LocalModelSpec.MARKER).isFile)
            assertEquals("hello", File(root, "sub/b.txt").readText())
        } finally {
            server.close()
        }
    }

    @Test
    fun `已有文件不再重下 只补缺的那一份`() {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(response("abc"))
            server.enqueue(response("hello"))
            val root = createTempDirectory("dl").toFile()
            val base = server.url("/").toString()
            runBlocking { LocalModelDownloader(client()).download(spec(base), root) }
            File(root, "sub/b.txt").delete()
            server.enqueue(response("hello"))
            val before = server.requestCount
            val status = runBlocking { LocalModelDownloader(client()).download(spec(base), root) }
            assertEquals(LocalModelStatus.Ready, status)
            assertEquals(before + 1, server.requestCount)
        } finally {
            server.close()
        }
    }

    @Test
    fun `内置配置资产不联网并按 sha 落盘`() {
        val root = createTempDirectory("dl-asset").toFile()
        val text = "abc"
        val spec = LocalModelSpec.parse(
            """{"id":"m","name":"M","repo":"r","baseUrl":"http://127.0.0.1:1/","files":[
              {"path":"config.json","bytes":3,"sha256":"${sha(text)}","assetPath":"local-model/test/config.json"}]}""",
        )
        val status = runBlocking {
            LocalModelDownloader(client(), assetProvider = { ByteArrayInputStream(text.toByteArray()) })
                .download(spec, root)
        }
        assertEquals(LocalModelStatus.Ready, status)
        assertEquals(text, File(root, "config.json").readText())
    }

    @Test
    fun `已有 part 时按 Range 续传并校验整文件`() {
        val server = MockWebServer()
        server.start()
        try {
            val body = "abcdefghij"
            val root = createTempDirectory("dl-resume").toFile()
            File(root, "a.txt.part").writeText("abcd")
            server.enqueue(
                MockResponse.Builder().code(206)
                    .addHeader("Content-Range", "bytes 4-9/10")
                    .body(Buffer().writeUtf8("efghij"))
                    .build(),
            )
            val spec = LocalModelSpec.parse(
                """{"id":"m","name":"M","repo":"r","baseUrl":"${server.url("/")}","files":[
                  {"path":"a.txt","bytes":10,"sha256":"${sha(body)}"}]}""",
            )
            var last = 0L
            val status = runBlocking {
                LocalModelDownloader(client()) { done, _, _ -> last = done }.download(spec, root)
            }
            assertEquals(LocalModelStatus.Ready, status)
            assertEquals(body, File(root, "a.txt").readText())
            assertEquals(10L, last)
            val request = server.takeRequest()
            assertEquals("bytes=4-", request.headers["Range"])
            assertEquals(1, server.requestCount)
        } finally {
            server.close()
        }
    }

    @Test
    fun `服务端忽略 Range 返回 200 时丢弃旧 part 整份重下`() {
        val server = MockWebServer()
        server.start()
        try {
            val body = "abcdefghij"
            val root = createTempDirectory("dl-resume-200").toFile()
            File(root, "a.txt.part").writeText("abcd")
            server.enqueue(response(body))
            val spec = LocalModelSpec.parse(
                """{"id":"m","name":"M","repo":"r","baseUrl":"${server.url("/")}","files":[
                  {"path":"a.txt","bytes":10,"sha256":"${sha(body)}"}]}""",
            )
            val status = runBlocking { LocalModelDownloader(client()).download(spec, root) }
            assertEquals(LocalModelStatus.Ready, status)
            assertEquals(body, File(root, "a.txt").readText())
            assertEquals("bytes=4-", server.takeRequest().headers["Range"])
        } finally {
            server.close()
        }
    }

    @Test
    fun `续传请求失败时保留 part 供下次继续`() {
        val server = MockWebServer()
        server.start()
        try {
            val root = createTempDirectory("dl-resume-fail").toFile()
            File(root, "a.txt.part").writeText("abcd")
            server.enqueue(MockResponse.Builder().code(503).build())
            val spec = LocalModelSpec.parse(
                """{"id":"m","name":"M","repo":"r","baseUrl":"${server.url("/")}","files":[
                  {"path":"a.txt","bytes":10,"sha256":"${sha("abcdefghij")}"}]}""",
            )
            val failed = runCatching { runBlocking { LocalModelDownloader(client()).download(spec, root) } }
            assertTrue(failed.isFailure)
            assertEquals("abcd", File(root, "a.txt.part").readText())
            assertTrue(!File(root, LocalModelSpec.MARKER).exists())
        } finally {
            server.close()
        }
    }

    @Test
    fun `sha 不符则不写 ready`() {
        val server = MockWebServer()
        server.start()
        try {
            server.enqueue(response("abc"))
            val root = createTempDirectory("dl").toFile()
            val bad = spec(server.url("/").toString(), aSha = sha("wrong"))
            val failed = runCatching { runBlocking { LocalModelDownloader(client()).download(bad, root) } }
            assertTrue(failed.isFailure)
            assertTrue(!File(root, LocalModelSpec.MARKER).exists())
            assertTrue(!File(root, "a.txt").exists())
        } finally {
            server.close()
        }
    }
}
