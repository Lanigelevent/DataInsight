package zcx.datainsight.platform.agent

import java.io.ByteArrayInputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap

/** 测试用的自起自停 HTTP 桩；只绑回环，Android 单测编译面没有 com.sun.net.httpserver，因此用标准 Socket。 */
internal class LoopbackServer private constructor(private val server: ServerSocket) {
    val address = InetSocketAddress("127.0.0.1", server.localPort)
    private val handlers = ConcurrentHashMap<String, (Exchange) -> Unit>()
    private var worker: Thread? = null
    @Volatile private var active: Socket? = null
    @Volatile var error: Throwable? = null
        private set

    fun createContext(path: String, handler: (Exchange) -> Unit) { handlers[path] = handler }

    fun start() {
        worker = Thread {
            try {
                while (!server.isClosed) {
                    server.accept().use { socket ->
                        active = socket
                        socket.soTimeout = 10_000
                        val exchange = Exchange(socket)
                        val path = exchange.path
                        val action = handlers[path] ?: handlers["/"]
                        if (action != null) action(exchange) else exchange.sendResponseHeaders(404, -1)
                    }
                    active = null
                }
            } catch (e: Exception) {
                if (!server.isClosed) error = e
            }
        }.apply { isDaemon = true; start() }
    }

    fun stop(delay: Int) {
        require(delay == 0)
        server.close()
        active?.close()
        worker?.join(2_000)
    }

    companion object {
        fun create(address: InetSocketAddress, backlog: Int): LoopbackServer {
            require(address.address.isLoopbackAddress)
            return LoopbackServer(ServerSocket().apply { bind(address, backlog) })
        }
    }
}

internal class Headers {
    private val entries = linkedMapOf<String, String>()
    fun add(key: String, value: String) { entries[key] = value }
    fun set(key: String, value: String) = add(key, value)
    fun getFirst(key: String): String? = entries.entries.firstOrNull { it.key.equals(key, ignoreCase = true) }?.value
    fun lines(): String = entries.entries.joinToString("") { (key, value) -> "$key: $value\r\n" }
}

internal class Exchange(private val socket: Socket) {
    private val input = socket.getInputStream()
    private val requestLine = line().split(" ")
    val method: String = requestLine.getOrElse(0) { "GET" }
    val path: String = requestLine.getOrElse(1) { "/" }
    val requestHeaders = Headers()
    val responseHeaders = Headers()
    val requestBody: java.io.InputStream
    val responseBody get() = socket.getOutputStream()

    init {
        while (true) {
            val header = line()
            if (header.isEmpty()) break
            val split = header.indexOf(':')
            if (split > 0) requestHeaders.add(header.substring(0, split), header.substring(split + 1).trim())
        }
        val size = requestHeaders.getFirst("Content-Length")?.toIntOrNull() ?: 0
        val body = ByteArray(size)
        var offset = 0
        while (offset < size) {
            val read = input.read(body, offset, size - offset)
            check(read > 0) { "测试请求体未完整到达" }
            offset += read
        }
        requestBody = ByteArrayInputStream(body)
    }

    fun sendResponseHeaders(status: Int, length: Long) {
        responseHeaders.set("Connection", "close")
        if (length != 0L) responseHeaders.set("Content-Length", maxOf(0, length).toString())
        val header = "HTTP/1.1 $status Test\r\n" + responseHeaders.lines() + "\r\n"
        responseBody.write(header.toByteArray(Charsets.US_ASCII))
        responseBody.flush()
    }

    fun close() = socket.close()

    private fun line(): String = buildString {
        while (true) {
            val value = input.read()
            if (value < 0 || value == 10) break
            if (value != 13) append(value.toChar())
        }
    }
}
