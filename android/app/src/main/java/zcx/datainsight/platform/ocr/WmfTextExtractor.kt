package zcx.datainsight.platform.ocr

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max

/** 从 WMF 的 ExtTextOut/TextOut 记录里按坐标重排文字；公式与中文标注的保底文本，不依赖 OCR。 */
internal object WmfTextExtractor {
    private data class Run(val x: Float, val y: Float, val height: Int, val text: String)

    private class Line(val y: Float, val runs: MutableList<Run>)

    fun extract(bytes: ByteArray): String {
        val header = wmfHeader(bytes) ?: return ""
        return Collector(bytes).collect(header)
    }

    private class Collector(private val bytes: ByteArray) {
        private val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        private val objects = WmfObjectTable()
        private val runs = ArrayList<Run>()
        private var font = WmfFont(16, 400, false, 0, "")
        private var align = 0
        private var currentX = 0f
        private var currentY = 0f

        fun collect(header: WmfHeader): String {
            var offset = header.recordsStart
            var guard = 0
            while (offset + 6 <= bytes.size && guard < MAX_RECORDS) {
                val words = bb.getInt(offset)
                val type = bb.getShort(offset + 4).toInt() and 0xFFFF
                if (words < 3 || offset + words * 2 > bytes.size || type == 0) break
                record(type, offset + 6, words * 2 - 6)
                offset += words * 2
                guard += 1
            }
            return joinRuns()
        }

        private fun record(type: Int, body: Int, length: Int) {
            when (type) {
                0x012D -> select(bb.getShort(body).toInt() and 0xFFFF)
                0x01F0 -> objects.remove(bb.getShort(body).toInt() and 0xFFFF)
                0x02FA -> objects.create(WmfObject.Pen(WmfPen(0, 0f, 0)))
                0x02FC -> objects.create(WmfObject.Brush(WmfBrush(0, 0)))
                0x02FB -> objects.create(WmfObject.Font(readFont(body, length)))
                0x012E -> align = bb.getShort(body).toInt() and 0xFFFF
                0x0214 -> { currentY = bb.getShort(body).toFloat(); currentX = bb.getShort(body + 2).toFloat() }
                0x0213 -> { currentY = bb.getShort(body).toFloat(); currentX = bb.getShort(body + 2).toFloat() }
                0x0A32 -> collectExtTextOut(body, length)
                0x0521 -> collectTextOut(body, length)
            }
        }

        private fun select(handle: Int) {
            val obj = objects.get(handle) as? WmfObject.Font ?: return
            font = obj.font
        }

        private fun collectExtTextOut(body: Int, length: Int) {
            if (length < 8) return
            val y = bb.getShort(body).toFloat()
            val x = bb.getShort(body + 2).toFloat()
            val count = bb.getShort(body + 4).toInt() and 0xFFFF
            val options = bb.getShort(body + 6).toInt() and 0xFFFF
            var pos = 8
            if ((options and 0x6) != 0) pos += 8
            if (count <= 0 || count > 4096 || pos + count > length) return
            val glyphs = SymbolEncoding.decode(bytes, body + pos, count, wmfCharset(font))
            if (glyphs.isEmpty()) return
            val dxPos = (pos + count + 1) and 1.inv()
            val dx = if (dxPos + count * 2 <= length) dxValues(body + dxPos, count) else IntArray(0)
            val updateCp = (align and 0x1) != 0
            val baseX = if (updateCp) currentX else x
            val baseY = if (updateCp) currentY else y
            val height = abs(font.height).coerceAtLeast(1)
            if (dx.isEmpty()) {
                addRun(baseX, baseY, height, glyphs.joinToString("") { it.text })
                return
            }
            val prefix = IntArray(dx.size + 1)
            for (index in dx.indices) prefix[index + 1] = prefix[index] + dx[index]
            for (glyph in glyphs) {
                addRun(baseX + prefix[minOf(glyph.byteOffset, dx.size)], baseY, height, glyph.text)
            }
        }

        private fun collectTextOut(body: Int, length: Int) {
            if (length < 6) return
            val count = bb.getShort(body).toInt() and 0xFFFF
            if (count <= 0 || count > 4096) return
            val pos = 2 + ((count + 1) and 1.inv())
            if (pos + 4 > length) return
            val y = bb.getShort(body + pos).toFloat()
            val x = bb.getShort(body + pos + 2).toFloat()
            val text = SymbolEncoding.text(bytes, body + 2, count, wmfCharset(font))
            val updateCp = (align and 0x1) != 0
            addRun(if (updateCp) currentX else x, if (updateCp) currentY else y, abs(font.height).coerceAtLeast(1), text)
        }

        private fun dxValues(start: Int, count: Int): IntArray =
            IntArray(count) { index -> bb.getShort(start + index * 2).toInt() }

        private fun addRun(x: Float, y: Float, height: Int, value: String) {
            val clean = SymbolEncoding.normalize(value).trim()
            if (clean.isNotEmpty()) runs.add(Run(x, y, height, clean))
        }

        private fun readFont(body: Int, length: Int): WmfFont {
            val height = bb.getShort(body).toInt()
            val weight = bb.getShort(body + 8).toInt() and 0xFFFF
            val italic = (bytes[body + 10].toInt() and 0xFF) != 0
            val charset = bytes[body + 13].toInt() and 0xFF
            val faceLength = max(0, minOf(32, length - 18))
            val face = decodeWmfFace(bytes, body + 18, faceLength)
            return WmfFont(height, weight, italic, charset, face)
        }

        private fun joinRuns(): String {
            if (runs.isEmpty()) return ""
            val lines = ArrayList<Line>()
            for (run in runs.sortedWith(compareBy({ it.y }, { it.x }))) {
                val tolerance = max(48f, run.height * 0.5f)
                val line = lines.filter { abs(it.y - run.y) <= tolerance }.minByOrNull { abs(it.y - run.y) }
                if (line == null) lines.add(Line(run.y, arrayListOf(run))) else line.runs.add(run)
            }
            return lines.sortedBy { it.y }.joinToString("\n") { line ->
                line.runs.sortedBy { it.x }.joinToString(" ") { it.text }
            }
        }
    }

    private const val MAX_RECORDS = 100_000
}
