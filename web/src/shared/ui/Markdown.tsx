import type { ReactNode } from 'react'

/* =============================================================================
 * 轻量 Markdown 渲染：只支持 AI 分析报告用得到的子集
 * （# ~ ### 标题、- / * 无序列表、1. 有序列表、**粗体**、`行内代码`、
 *   Markdown 表格、空行分段）。
 * 全程构建 React 节点，不使用 dangerouslySetInnerHTML。
 *
 * 表格为什么必须支持：专业报告的「关键指标速览表」是四列一行的事实压缩
 * （指标 | 全期值 | 最值定位 | 变化或占比）。没有表格渲染时，竖线会原样
 * 出现在正文里，手机上一屏放不下一行——那是把最有价值的一段变成最读不了的一段。
 * ========================================================================== */

/** 行内解析：**粗体** 与 `代码`
 *
 * **这里曾经丢过一句 `match = pattern.exec(text)`，代价是整份报告渲染卡死。**
 * 从 2d29bde（"按人工监测总结报告的形态强化成文规范"）起，凡含 `**粗体**`
 * 或 `` `代码` `` 的正文，循环取到的永远是第一个 match：`lastIndex` 不再前进、
 * `while` 不退出、节点无限堆积，最终 OOM。实测 7,533 字的真实报告
 * 在 300MB 堆上 6 秒崩掉。
 *
 * 一直没被发现的原因：**Markdown 是用户看 AI 报告的唯一通道，却零测试**
 * （2026-10-23 补的 markdown-toc 套件第一次渲染真实报告就撞上它）。
 * 所以 tests/suites/markdown-toc-entry.ts 里专门有一条"含粗体的正文能渲染完"。
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  let match = pattern.exec(text)
  let part = 0
  while (match) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index))
    const token = match[0]
    if (token.startsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b${part}`} className="font-semibold text-surface-foreground">
          {token.slice(2, -2)}
        </strong>,
      )
    } else {
      nodes.push(
        <code
          key={`${keyPrefix}-c${part}`}
          className="rounded-sm bg-muted px-1 py-0.5 font-mono text-caption text-surface-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      )
    }
    lastIndex = match.index + token.length
    part += 1
    // **必须重新 exec**：global 正则的 lastIndex 由 exec 推进，不重新调用就
    // 永远返回同一个 match —— while 不前进，节点无限堆积直到 OOM（见函数头注释）
    match = pattern.exec(text)
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex, text.length))
  return nodes
}

/** `| a | b |` → ['a', 'b']；不是表格行时返回 undefined */
function splitRow(line: string): string[] | undefined {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|')) return undefined
  // 去掉首尾竖线后按竖线切；`\|` 转义不处理（报告里不会出现）
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.map((cell) => cell.trim())
}

/** `|---|---|:--:|` 这类分隔行 */
function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell))
}

/**
 * 表格块。
 *
 * 外层 `overflow-x-auto` 是必须的：四列表格在 375px 屏上必然溢出，
 * 没有横向滚动就只能换行——一换行「最值定位」列就和上一行错位，表就读废了。
 * 字号用 label（13px）而不是 body：表格是密排信息，body 15px 会逼出横向滚动。
 */
function renderTable(rows: string[][], keyPrefix: string): ReactNode {
  const [head, ...body] = rows
  return (
    <div key={`${keyPrefix}-wrap`} className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse text-label">
        <thead>
          <tr className="border-b border-border">
            {head.map((cell, index) => (
              <th
                key={index}
                scope="col"
                className="whitespace-nowrap px-2 py-1.5 text-left font-semibold text-surface-foreground"
              >
                {renderInline(cell, `${keyPrefix}-h${index}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((cells, rowIndex) => (
            <tr key={rowIndex} className="border-b border-border last:border-0">
              {cells.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className="px-2 py-1.5 align-top text-surface-foreground"
                >
                  {renderInline(cell, `${keyPrefix}-r${rowIndex}c${cellIndex}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 章标题 → 锚点 id。
 *
 * 中文标题原样进 id 会有百分号编码问题（`id="分组维度深挖：Segment"` 里的全角冒号
 * 在部分 WebView 上取不到），所以压成 ASCII 片段；压空了就用序号兜底。
 * `used` 由调用方每次渲染时新建——同名章节（两个「分层验证」）必须拿到不同 id。
 */
export function headingAnchor(title: string, used: Set<string>): string {
  const base =
    title
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'section'
  let candidate = base
  let serial = 2
  while (used.has(candidate)) candidate = `${base}-${serial++}`
  used.add(candidate)
  return candidate
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split(/\r\n|\r|\n/)
  const blocks: ReactNode[] = []
  const anchors = new Set<string>()
  let listBuffer: { ordered: boolean; items: string[] } | undefined

  const flushList = () => {
    if (!listBuffer) return
    const { ordered, items } = listBuffer
    const Tag = ordered ? 'ol' : 'ul'
    blocks.push(
      <Tag key={`list-${blocks.length}`} className={ordered ? 'list-decimal' : 'list-disc'}>
        {items.map((item, index) => (
          <li key={index} className="mt-1 marker:text-muted-foreground">
            {renderInline(item, `li-${blocks.length}-${index}`)}
          </li>
        ))}
      </Tag>,
    )
    listBuffer = undefined
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimEnd()

    // 表格：连续的 `|` 行合成一块（第二行是分隔行）。必须先于段落判断，
    // 否则 `| a | b |` 会掉进最后的兜底分支，竖线原样输出。
    const cells = splitRow(line)
    if (cells) {
      const rows: string[][] = [cells]
      let cursor = index + 1
      while (cursor < lines.length) {
        const next = splitRow(lines[cursor])
        if (!next) break
        rows.push(next)
        cursor += 1
      }
      // 只有表头一行、没有分隔行与数据行：不构成表格，按普通段落走
      if (rows.length >= 2 && isSeparatorRow(rows[1])) {
        flushList()
        blocks.push(renderTable(rows, `t${index}`))
        index = cursor - 1
        continue
      }
    }

    if (line.trim() === '') {
      flushList()
      continue
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      flushList()
      const level = heading[1].length
      // 页面级标题（h1）属于 AppShell，报告内部标题从 h2 起：
      // 全渲染成 <p> 时读屏与大纲都识别不出章节层级。
      const HeadingTag = level === 1 || level === 2 ? 'h2' : 'h3'
      // 章标题给锚点 id：长报告（几十章、几万字）靠目录跳转，
      // 没有 id 就只能靠手指滑——那等于没有目录。
      // 只给 `## `（分章的章标题都是这一级），h3 是章内小节、不进目录。
      // 标题先 trim 再算锚点：ReportToc 用的是 trim 后的标题，两边不一致时
      // 目录跳过去会落到错的章节（带尾空格的标题会算出不同的 id）。
      const title = heading[2].trim()
      const anchor = level === 2 && title !== '' ? headingAnchor(title, anchors) : undefined
      blocks.push(
        <HeadingTag
          key={`h-${index}`}
          id={anchor}
          className={
            level === 1
              ? 'mt-4 text-title font-semibold text-surface-foreground first:mt-0'
              : 'mt-4 text-body font-semibold text-surface-foreground first:mt-0'
          }
        >
          {renderInline(title, `h-${index}`)}
        </HeadingTag>,
      )
      continue
    }
    const unordered = /^[-*]\s+(.*)$/.exec(line)
    if (unordered) {
      if (listBuffer && listBuffer.ordered) flushList()
      if (!listBuffer) listBuffer = { ordered: false, items: [] }
      listBuffer.items.push(unordered[1])
      continue
    }
    const ordered = /^\d+[.、]\s*(.*)$/.exec(line)
    if (ordered) {
      if (listBuffer && !listBuffer.ordered) flushList()
      if (!listBuffer) listBuffer = { ordered: true, items: [] }
      listBuffer.items.push(ordered[1])
      continue
    }
    flushList()
    blocks.push(
      <p key={`p-${index}`} className="mt-2 first:mt-0">
        {renderInline(line, `p-${index}`)}
      </p>,
    )
  }
  flushList()

  return (
    <div className="break-words text-body leading-relaxed text-surface-foreground [&_li]:ml-5 [&_ol]:my-1 [&_ul]:my-1">
      {blocks}
    </div>
  )
}
