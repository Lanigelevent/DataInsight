package zcx.datainsight.platform.export

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.CRC32
import java.util.zip.Deflater

/**
 * 零依赖 zip 写（docx / xlsx 都是 ZIP + XML）。
 *
 * 只写本产品需要的那一档：deflate（压不小就存原样）、UTF-8 文件名（标记 0x0800）、
 * **固定 DOS 时间戳 1980-01-01**——同一份输入产出同一份字节，导出件才好在测试与归档里比对。
 * 与 `stepx/lib/zip.js` 的写侧同口径；读侧不在这里（导入解析器自带）。
 */
internal object ZipWrite {
    fun of(entries: List<Pair<String, ByteArray>>): ByteArray {
        val out = ByteArrayOutputStream()
        val central = ByteArrayOutputStream()
        for ((name, data) in entries) {
            val nameBytes = name.toByteArray(Charsets.UTF_8)
            val deflated = deflate(data)
            val useDeflate = deflated.size < data.size
            val payload = if (useDeflate) deflated else data
            val method = if (useDeflate) 8 else 0
            val crc = CRC32().apply { update(data) }.value
            val offset = out.size()
            val local = ByteBuffer.allocate(30).order(ByteOrder.LITTLE_ENDIAN)
            local.putInt(0x04034b50).putShort(20).putShort(0x0800.toShort())
                .putShort(method.toShort()).putShort(0).putShort(DOS_DATE)
                .putInt(crc.toInt()).putInt(payload.size).putInt(data.size)
                .putShort(nameBytes.size.toShort()).putShort(0)
            out.write(local.array())
            out.write(nameBytes)
            out.write(payload)
            val cen = ByteBuffer.allocate(46).order(ByteOrder.LITTLE_ENDIAN)
            cen.putInt(0x02014b50).putShort(20).putShort(20).putShort(0x0800.toShort())
                .putShort(method.toShort()).putShort(0).putShort(DOS_DATE)
                .putInt(crc.toInt()).putInt(payload.size).putInt(data.size)
                .putShort(nameBytes.size.toShort()).putShort(0).putShort(0)
                .putShort(0).putShort(0).putInt(0).putInt(offset)
            central.write(cen.array())
            central.write(nameBytes)
        }
        val centralStart = out.size()
        out.write(central.toByteArray())
        val end = ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN)
        end.putInt(0x06054b50).putShort(0).putShort(0)
            .putShort(entries.size.toShort()).putShort(entries.size.toShort())
            .putInt(central.size()).putInt(centralStart).putShort(0)
        out.write(end.array())
        return out.toByteArray()
    }

    private fun deflate(data: ByteArray): ByteArray {
        val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
        return try {
            deflater.setInput(data)
            deflater.finish()
            val buf = ByteArrayOutputStream()
            val chunk = ByteArray(8192)
            while (!deflater.finished()) {
                val n = deflater.deflate(chunk)
                if (n <= 0) break
                buf.write(chunk, 0, n)
            }
            buf.toByteArray()
        } finally {
            deflater.end()
        }
    }

    /** DOS 时间 0、日期 1980-01-01（`(0<<9) or (1<<5) or 1`）。 */
    private val DOS_DATE: Short = ((1 shl 5) or 1).toShort()
}
