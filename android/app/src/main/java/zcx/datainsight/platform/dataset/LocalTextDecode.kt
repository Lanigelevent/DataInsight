package zcx.datainsight.platform.dataset

import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.nio.charset.Charset
import java.nio.charset.StandardCharsets

/** 解码结果：文本 + 引擎那句"按什么解码"的名字。 */
data class DecodedText(val text: String, val encoding: String)

/**
 * 文本字节 → 字符串（批 CT-0b）。
 *
 * 引擎 `decodeText` 的六个档逐字搬过来：UTF-8 BOM、UTF-16LE、UTF-16BE、严格 UTF-8、
 * GB18030、最后是"UTF-8 但含无法解码的字节"。这一档不是可选项——中文环境里导出的 CSV
 * 大多是 GBK/GB18030，按 UTF-8 硬解会得到一串替换字符，然后**带着乱码列名分析成功**，
 * 那是比报错更难发现的一种错。
 */
internal object LocalTextDecode {

    private val UTF8_BOM = byteArrayOf(0xEF.toByte(), 0xBB.toByte(), 0xBF.toByte())
    private val UTF16_LE = byteArrayOf(0xFF.toByte(), 0xFE.toByte())
    private val UTF16_BE = byteArrayOf(0xFE.toByte(), 0xFF.toByte())

    fun decode(bytes: ByteArray): DecodedText {
        if (LocalImportFormats.startsWith(bytes, UTF8_BOM)) return DecodedText(text(bytes, UTF8_BOM, Charsets.UTF_8), "utf-8")
        if (LocalImportFormats.startsWith(bytes, UTF16_LE)) return DecodedText(text(bytes, UTF16_LE, Charsets.UTF_16LE), "utf-16le")
        if (LocalImportFormats.startsWith(bytes, UTF16_BE)) return DecodedText(text(bytes, UTF16_BE, Charsets.UTF_16BE), "utf-16be")
        strict(bytes)?.let { return DecodedText(it, "utf-8") }
        lossy(bytes, "GB18030")?.let { return DecodedText(it, "gb18030") }
        return DecodedText(String(bytes, StandardCharsets.UTF_8), "utf-8（含无法解码的字节）")
    }

    /** 撤掉 BOM 再按该字符集解码（引擎 subarray 的同一步）。 */
    private fun text(bytes: ByteArray, prefix: ByteArray, charset: Charset): String =
        String(bytes.copyOfRange(prefix.size, bytes.size), charset)

    /** 严格 UTF-8：坏字节要报出来，不能悄悄变成替换字符。 */
    private fun strict(bytes: ByteArray): String? = try {
        StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString()
    } catch (ignored: CharacterCodingException) {
        null
    }

    /** 指定字符集解码；这台设备没有该字符集时给 null（引擎那层 catch 的同一种收场）。 */
    private fun lossy(bytes: ByteArray, charsetName: String): String? = try {
        String(bytes, charset(charsetName))
    } catch (_: IllegalArgumentException) {
        null
    }
}
