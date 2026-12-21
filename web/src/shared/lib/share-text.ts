/* =============================================================================
 * 分享文本：把 Markdown 报告转成**在 IM / 邮件里读得懂**的纯文本
 *
 * 为什么需要：报告的分享走壳的 `shareText`（系统分享面板），而此前发出去
 * 的是 **Markdown 源码**。微信、短信、邮件客户端都不渲染 Markdown，于是
 * 用户分享过去的是一屏 `## 数据质量`、`**综合分**`、`| 列 | 类型 |`——
 * 接收方第一反应是"这是什么"，第二反应是关掉。报告做得再好，这一步
 * 全废了。
 *
 * 与 Markdown 版的关系（**不是替换，是两个出口**）：
 *   Markdown 版  适合粘进 Notion / 语雀 / 支持渲染的笔记应用
 *   纯文本版     适合发微信 / 短信 / 邮件——本模块的产物
 * 两处都要留着，因为"发给人看"和"存进笔记"是两个不同的下一步。
 *
 * 三条纪律：
 *
 *   a) **只去格式，不丢内容**。每一个字、每一个数字都必须在输出里。
 *      这条最容易被违反——转换器很容易"顺手"把看不懂的段落整行扔掉，
 *      而那可能正是结论。测试用"关键词必须都在"来机械保证。
 *
 *   b) **不留 Markdown 残留**。输出里不该再有 `##`、`**`、表格竖线这类
 *      标记——留着它们等于没转，而接收方照样看不懂。
 *
 *   c) **确定性**。同一个输入两次调用逐字相同（无随机、无时钟、无环境读取）。
 * ========================================================================== */

/** 分隔多个值的符号：全角竖线。
 *
 *  为什么不用 `|`：半角竖线是 Markdown 表格的语法标记，留着它接收方
 *  会以为格式坏了。全角竖线在视觉上仍是"分隔"，但不触发任何 Markdown 规则。
 *  为什么不用逗号：报告里的数字本就带千分位逗号（1,234），再叠一层
 *  分不清哪一刀是字段边界。 */
const VALUE_SEP = '｜'

/** 章节标题的前缀。按层级给不同形状，纯文本里也能看出结构 */
const HEADING_PREFIX: Record<number, string> = {
  1: '',
  2: '■ ',
  3: '▸ ',
  4: '· ',
  5: '· ',
  6: '· ',
}

/** 分隔线的替身。Markdown 的 `---` 在邮件里常被转成签名分隔，用中文破折线避开 */
const RULE_LINE = '——————————'

/**
 * 把 Markdown 报告转成分享友好的纯文本。
 *
 * 处理顺序是**有意为之**的：先按代码块切分（代码里的 `#`、`|`、`*` 不能动），
 * 再逐段转换。顺序反了会把代码块里的 Markdown 一起清掉。
 */
export function toShareText(markdown: string): string {
  if (markdown.trim() === '') return ''

  // ① 按 ``` 切分：偶数段是普通文本，奇数段是代码块。
  //    代码块整体保留（连缩进），只剥掉围栏行——里面的内容不是给人渲染的，
  //    是给人照抄的，动一个字符就可能出错。
  const segments = markdown.split(/```/)
  const converted: string[] = []
  segments.forEach((segment, index) => {
    if (index % 2 === 1) {
      const code = stripCodeFence(segment)
      if (code !== '') converted.push(code, '')
      return
    }
    converted.push(convertBlock(segment))
  })

  // ② 收敛空行：三段以上连续空行压成一段（代码块边界容易叠出空行）
  const text = converted.join('\n').replace(/\n{3,}/g, '\n\n')
  return text.trim()
}

/** 剥掉代码段的围栏行（```ts 这种带语言名的首行）与收尾围栏 */
function stripCodeFence(segment: string): string {
  return segment
    .replace(/^[^\n]*\n/, '')   // 首行：```ts 或 ```
    .replace(/\n```\s*$/, '')   // 收尾围栏（split 已吃掉 ```，这里兜住换行）
    .replace(/\s+$/, '')
}

/** 转换一个普通文本段 */
function convertBlock(block: string): string {
  const lines = block.split('\n')
  const out: string[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    // 表格：连续的 `| ... |` 行（含 `| --- |` 分隔行）整块转成列表
    if (isTableRow(line)) {
      // **直接收二维数组，不做 join → split 的字符串往返**。第一版把一行
      // join 成一个字符串、再在 tableToList 里 split 回来（分隔符还误写成了
      // NUL 字节）——功能自洽所以测试全绿，但 git 会因 NUL 把整个文件当成
      // 二进制：diff 看不了、code review 失效，而没有任何测试会因此变红。
      const rows: string[][] = []
      while (index < lines.length && isTableRow(lines[index])) {
        const cells = splitRow(lines[index])
        // 分隔行（全是 - : 空格）不进输出：它的作用只是标记"上面是表头"
        if (!isSeparatorRow(cells)) rows.push(cells)
        index += 1
      }
      if (rows.length > 0) {
        out.push(...tableToList(rows))
        out.push('')
      }
      continue
    }

    index += 1
    out.push(convertLine(line))
  }

  return out.join('\n')
}

/** 表格 → 列表。
 *
 *  第一列当"键"，其余列当"值"。**列数 ≥3 时先放一行表头**——
 *  两列时 `· 华东：1,234` 自明，四列时不给表头，接收方不知道第三个值是什么。
 *  这个判据是试出来的：列越多越需要表头，而两列给了反而啰嗦。 */
function tableToList(rows: string[][]): string[] {
  const header = rows[0].map((cell) => stripInline(cell.trim()))
  const body = rows.slice(1)
  if (body.length === 0) return header.length > 0 ? [`· ${header.join(VALUE_SEP)}`] : []

  const lines: string[] = []
  if (header.length >= 3) lines.push(`（${header.join(VALUE_SEP)}）`)
  for (const cells of body) {
    const key = (cells[0] ?? '').trim()
    const rest = cells.slice(1).map((cell) => cell.trim()).filter((cell) => cell !== '')
    lines.push(rest.length === 0 ? `· ${key}` : `· ${key}：${rest.join(VALUE_SEP)}`)
  }
  return lines
}

/** 是不是表格行：去掉首尾空白后以 | 开头并以 | 结尾（且中间不空） */
function isTableRow(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 1
}

/** 按 | 切单元格，去掉首尾的空单元格（`| a | b |` → ['a','b']） */
function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

/** 分隔行：`| --- | :--: |` 那种，全是连字符 / 冒号 / 空格 */
function isSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{1,}:?$/.test(cell.trim()))
}

/** 转换一行 */
function convertLine(rawLine: string): string {
  const line = rawLine.trim()

  if (line === '') return ''

  // 分隔线：--- / *** / ___（三个以上）
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) return RULE_LINE

  // 标题：行首 1–6 个 # 加空格
  const heading = /^(#{1,6})\s+(.*)$/.exec(line)
  if (heading !== null) {
    const level = heading[1].length
    return `${HEADING_PREFIX[level] ?? '· '}${stripInline(heading[2])}`
  }

  // 引用块：去掉每行的 > 前缀。引用内容常是重点（口径、结论），保留文字
  if (line.startsWith('>')) {
    const inner = line.replace(/^>\s?/, '').trim()
    return inner === '' ? '' : convertLine(inner)
  }

  // 有序 / 无序列表
  const ordered = /^(\d+)[.)]\s+(.*)$/.exec(line)
  if (ordered !== null) return `${ordered[1]}. ${stripInline(ordered[2])}`
  const bullet = /^[-*+]\s+(.*)$/.exec(line)
  if (bullet !== null) return `· ${stripInline(bullet[1])}`

  // 图片：独立一行的 ![alt](url) 整行去掉——纯文本里一张图也发不出去，
  // 留着只有一行裂开的 alt 文字。**行内的**图片留 alt（见 stripInline）。
  if (/^!\[[^\]]*\]\([^)]*\)$/.test(line)) return ''

  return stripInline(line)
}

/**
 * 清掉行内 Markdown 标记。
 *
 * 顺序有讲究：先链接后强调。反了的话 `[**x**](u)` 会被强调规则吃掉星号，
 * 留下 `[x](u)`，链接规则就再也匹配不上。
 */
function stripInline(text: string): string {
  return (
    text
      // 图片：留 alt（![图](url) → 图）。整行图片已在 convertLine 里整行去掉，
      // 这里处理行内那种
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      // 链接：[文字](url) → 文字（url）。文字与 url 相同时只留一个
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_all, label: string, url: string) =>
        label.trim() === url.trim() ? label : `${label}（${url}）`,
      )
      // 加粗 / 斜体：**x** __x__ *x* _x_
      .replace(/(\*\*|__)(.*?)\1/g, '$2')
      .replace(/(\*|_)(.*?)\1/g, '$2')
      // 行内代码 `x`
      .replace(/`([^`]+)`/g, '$1')
      // 删除线 ~~x~~
      .replace(/~~(.*?)~~/g, '$1')
      // 残留的 HTML 行内标签（<b> <br> <span ...>）。只剥标签，不动文字
      .replace(/<\/?[a-zA-Z][^>]*>/g, '')
      // 转义符：\* \_ \| 这些是给 Markdown 看的，纯文本里就是字符本身
      .replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, '$1')
      .trim()
  )
}
