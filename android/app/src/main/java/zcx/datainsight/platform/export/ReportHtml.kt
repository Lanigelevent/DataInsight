package zcx.datainsight.platform.export

/**
 * 报告 → 单页 HTML（与 `report-export.js: htmlOf` 逐字同形）。
 *
 * 模板、类名、缩进都属于**产出字节**的一部分：这条路的验收是"同一份报告导出的 HTML
 * 与改前那份逐字节相同"，所以模板不做排版美化。
 */
internal object ReportHtml {
    fun of(markdown: String?, title: String?): String {
        val source = MarkdownBlocks.ensureTitle(markdown, title)
        val body = mutableListOf<String>()
        var ordered = 0
        for (block in MarkdownBlocks.parse(source)) {
            if (block !is MdBlock.Ordered) ordered = 0
            when (block) {
                is MdBlock.Heading -> {
                    val level = block.level.coerceIn(1, 6)
                    body += "<h$level>${inline(block.text)}</h$level>"
                }
                is MdBlock.Paragraph -> body += "<p>${inline(block.text)}</p>"
                is MdBlock.Bullet -> body += "<li>${inline(block.text)}</li>"
                is MdBlock.Ordered -> {
                    ordered += 1
                    body += "<li class=\"ordered\" value=\"$ordered\">${inline(block.text)}</li>"
                }
                is MdBlock.Quote -> body += "<blockquote>${inline(block.text)}</blockquote>"
                MdBlock.Hr -> body += "<hr/>"
                is MdBlock.Table -> {
                    val head = block.header.joinToString("") { "<th>${inline(it)}</th>" }
                    val rows = block.rows.joinToString("") { row ->
                        "<tr>" + block.header.indices.joinToString("") { i ->
                            "<td>${inline(row.getOrNull(i) ?: "")}</td>"
                        } + "</tr>"
                    }
                    body += "<table><thead><tr>$head</tr></thead><tbody>$rows</tbody></table>"
                }
            }
        }
        val html = body.joinToString("\n")
            .replace(Regex("(?:<li class=\"ordered\"[^>]*>[\\s\\S]*?</li>\\n?)+")) { "<ol>${it.value}</ol>" }
            .replace(Regex("(?:<li>[\\s\\S]*?</li>\\n?)+")) { "<ul>${it.value}</ul>" }
        return head(title) + html + "\n</main>\n</body>\n</html>\n"
    }

    fun escapeHtml(text: String): String = text
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace("\"", "&quot;")

    /** 先转义再加粗/行内代码，最后换行变 `<br/>`（顺序与 JS 一致：转义在前，标记不会被吃掉）。 */
    fun inline(text: String): String = escapeHtml(text)
        .replace(Regex("\\*\\*([^*]+)\\*\\*"), "<strong>$1</strong>")
        .replace(Regex("`([^`]+)`"), "<code>$1</code>")
        .replace("\n", "<br/>")

    private fun head(title: String?): String = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(if (title.isNullOrEmpty()) "分析报告" else title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 32px 20px 56px; background: #f6f7f9; color: #1d2129;
         font: 15px/1.75 -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif; }
  main { max-width: 860px; margin: 0 auto; background: #fff; padding: 36px 40px 44px;
         border-radius: 12px; box-shadow: 0 1px 3px rgba(0,0,0,.08); }
  h1 { font-size: 26px; line-height: 1.3; margin: 0 0 18px; padding-bottom: 12px; border-bottom: 1px solid #e5e6eb; }
  h2 { font-size: 19px; margin: 28px 0 10px; }
  h3 { font-size: 16px; margin: 20px 0 8px; }
  p { margin: 8px 0; }
  ul, ol { margin: 8px 0; padding-left: 24px; }
  li { margin: 3px 0; }
  blockquote { margin: 12px 0; padding: 8px 14px; border-left: 3px solid #c9cdd4; color: #4e5969; background: #f7f8fa; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 13px; }
  th, td { border: 1px solid #d9dbe0; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f2f3f5; }
  code { background: #f2f3f5; padding: 1px 5px; border-radius: 4px; font-size: .92em; }
  hr { border: 0; border-top: 1px solid #e5e6eb; margin: 20px 0; }
  @media print { body { background: #fff; padding: 0; } main { box-shadow: none; padding: 0; max-width: none; } }
</style>
</head>
<body>
<main>
"""
}
