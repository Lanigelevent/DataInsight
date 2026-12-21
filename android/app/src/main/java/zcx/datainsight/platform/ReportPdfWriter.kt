package zcx.datainsight.platform

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import zcx.datainsight.platform.export.SanitizedReportDocument
import java.io.File
import java.io.FileOutputStream

/**
 * 报告 → PDF（Android 系统 `PdfDocument`，字体由系统提供，中文不靠引擎侧伪造）。
 *
 * 只做两件事：拿 [ReportPdfLayout] 排好的行画到 A4 画布上，再写页脚（报告名 + 第 n / N 页）。
 * 页面尺寸与页边距都在排版层定，这里不另立一套。
 */
object ReportPdfWriter {
    private val TextColor = Color.rgb(32, 33, 36)
    private val FooterColor = Color.rgb(120, 124, 130)

    /** 一套系统字体与画笔：量宽度和画字用同一份度量，避免行宽与落笔对不上。 */
    private class Fonts {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val normal = Typeface.create("sans-serif", Typeface.NORMAL)
        private val strong = Typeface.create("sans-serif", Typeface.BOLD)

        fun measure(text: String, size: Float, bold: Boolean): Float {
            use(bold, size, TextColor)
            return paint.measureText(text)
        }

        fun use(bold: Boolean, size: Float, color: Int) {
            paint.typeface = if (bold) strong else normal
            paint.textSize = size
            paint.color = color
        }
    }

    /**
     * MA-3.2 起只接收脱敏件：PDF 也是"带走的一份"，不论排版层多无辜都不该拿到裸正文。
     *
     * @return 写出文件的字节数
     * @throws IllegalArgumentException 报告正文为空（没有可排版的文字）
     */
    fun write(target: File, report: SanitizedReportDocument): Long {
        val markdown = report.markdown
        val title = report.title
        require(markdown.isNotBlank()) { "报告正文为空，没有可排版的文字" }
        val fonts = Fonts()
        val pages = ReportPdfLayout.paginate(markdown, fonts::measure)

        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.${System.nanoTime()}.tmp")
        val document = PdfDocument()
        try {
            pages.forEachIndexed { index, page ->
                val footer = "第 ${index + 1} / ${pages.size} 页"
                drawPage(document, page, index + 1, PageHead(title, footer), fonts)
            }
            FileOutputStream(tmp).use { document.writeTo(it) }
            replace(tmp, target)
            return target.length()
        } finally {
            document.close()
            tmp.delete()
        }
    }

    /** 页眉/页脚文字（同一页共用）：标题进左上，页码进右下。 */
    private data class PageHead(val title: String, val footer: String)

    private fun drawPage(
        document: PdfDocument,
        page: PdfPage,
        number: Int,
        head: PageHead,
        fonts: Fonts,
    ) {
        val info = PdfDocument.PageInfo.Builder(
            ReportPdfLayout.PageWidth.toInt(),
            ReportPdfLayout.PageHeight.toInt(),
            number,
        ).create()
        val pdfPage = document.startPage(info)
        val canvas = pdfPage.canvas
        var y = ReportPdfLayout.Margin
        for (run in page.runs) {
            y += run.spaceBefore
            fonts.use(run.bold, run.size, TextColor)
            canvas.drawText(run.text, ReportPdfLayout.Margin + run.indent, y + run.size, fonts.paint)
            y += run.size * 1.55f
        }
        drawFooter(canvas, fonts, head)
        document.finishPage(pdfPage)
    }

    private fun drawFooter(canvas: Canvas, fonts: Fonts, head: PageHead) {
        fonts.use(false, 8.5f, FooterColor)
        val paint = fonts.paint
        val baseline = ReportPdfLayout.PageHeight - 20f
        val half = (ReportPdfLayout.PageWidth - ReportPdfLayout.Margin * 2f) / 2f
        val title = fitFooter(head.title.ifBlank { "分析报告" }, half, paint)
        canvas.drawText(title, ReportPdfLayout.Margin, baseline, paint)
        canvas.drawText(
            head.footer,
            ReportPdfLayout.PageWidth - ReportPdfLayout.Margin - paint.measureText(head.footer),
            baseline,
            paint,
        )
    }

    /** 原子替换：旧文件删不掉就报错；rename 失败（某些文件系统）退回复制。 */
    private fun replace(source: File, target: File) {
        if (target.exists() && !target.delete()) error("旧的导出文件删不掉：${target.name}")
        if (source.renameTo(target)) return
        target.outputStream().use { out -> source.inputStream().use { it.copyTo(out) } }
        source.delete()
    }

    private fun fitFooter(title: String, width: Float, paint: Paint): String {
        if (paint.measureText(title) <= width) return title
        var text = title
        while (text.length > 1 && paint.measureText("$text…") > width) {
            text = text.dropLast(1)
        }
        return "$text…"
    }
}
