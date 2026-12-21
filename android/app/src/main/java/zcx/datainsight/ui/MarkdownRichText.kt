package zcx.datainsight.ui

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.AnnotatedString.Builder
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import zcx.datainsight.platform.InlineKind
import zcx.datainsight.platform.InlineMarkdown
import zcx.datainsight.platform.InlineSpan

/**
 * 行内 Markdown 的 Compose 渲染（D5-T-198 引进；D5-T-202 从 platform 搬回 ui）。
 *
 * 分工：**解析归 [InlineMarkdown]**（纯 Kotlin，JVM 单测直接钉），**字形归这里**。
 * 批 G 时解析与绘制挤在同一个对象里，于是既没法在 JVM 里验证，也把「粗体里的行内代码」
 * 修成了占位符泄漏。现在这里只剩一层 when：span 的种类 → 样式。
 */
object MarkdownRichText {

    private val BoldSpan = SpanStyle(fontWeight = FontWeight.Bold)
    private val ItalicSpan = SpanStyle(fontStyle = FontStyle.Italic)
    private val CodeSpan = SpanStyle(fontFamily = FontFamily.Monospace)
    private val LinkSpan = SpanStyle(textDecoration = TextDecoration.Underline)

    /** 把一段含行内标记的原始文本画成 [AnnotatedString]。 */
    fun render(text: String): AnnotatedString = buildAnnotatedString {
        for (span in InlineMarkdown.parse(text)) appendSpan(span)
    }

    private fun Builder.appendSpan(span: InlineSpan) {
        when (span.kind) {
            InlineKind.Bold -> withStyle(BoldSpan) { append(span.text) }
            InlineKind.Italic -> withStyle(ItalicSpan) { append(span.text) }
            InlineKind.Code -> withStyle(CodeSpan) { append(span.text) }
            InlineKind.Link -> withStyle(LinkSpan) { append(span.text) }
            InlineKind.Text -> append(span.text)
        }
    }
}
