/* STEPX 流式 Markdown 管线（D5-T-198，从 dsh-go 的 streaming markdown pipeline 引进）
 *
 * dsh-go 的管线：raw → normalizeMath → boldTableHeaders → repairStreamingMarkdown + cursor → gpt_markdown
 * 本仓的简化版：模型逐 token 输出 Markdown，管线负责把不完整的片段修成可渲染的状态。
 *
 * 为什么需要这一层：模型流式输出时，一个 Markdown 片段可能在任何位置被截断——
 *   · 粗体标记 `**` 只出了一个 `*`
 *   · 代码块 ` ``` ` 只开了没关
 *   · 表格行写了一半
 *   · 链接 `[text](url` 没收口
 * 直接把这些片段交给渲染器，用户看到的是乱码或格式错乱。
 * 这一层的工作就是**修**：把截断处补上闭合标记，让每一帧都是合法可渲染的 Markdown。
 *
 * 三条口径：
 *   1. 纯函数——输入一段原始文本，输出一段修复后的文本，没有状态；
 *   2. 不改内容——只补闭合标记，不删改已有文字；
 *   3. 幂等——对已经完整的文本再修一次，结果不变。
 */

/**
 * 修复流式 Markdown 片段：补上未闭合的标记。
 *
 * 处理顺序：代码块 → 行内代码 → 粗体 → 斜体 → 链接 → 表格行。
 * 代码块先行是因为 ` ``` ` 内部的 `**` 与 `*` 是字面字符，不应被修。
 *
 * @param {string} text 原始流式片段
 * @returns {string} 修复后的可渲染片段
 */
function repairStreamingMarkdown(text) {
  if (typeof text !== 'string' || text.length === 0) return text || ''

  let out = text

  /* ① 代码块围栏：` ``` ` 开了必须关。数围栏行数，奇数就补一行。 */
  out = repairCodeFences(out)

  /* ② 行内代码：`` ` `` 开了必须关。 */
  out = repairInlinePairs(out, '`', '`')

  /* ③ 粗体：`**` 开了必须关。 */
  out = repairInlinePairs(out, '**', '**')

  /* ④ 斜体：单 `*` 开了必须关（但要避开 `**`）。 */
  out = repairItalic(out)

  /* ⑤ 链接：`[text](url` 没收口 ⇒ 补 `)`。 */
  out = repairLinks(out)

  /* ⑥ 表格行：以 `|` 开头但没以 `|` 结尾 ⇒ 补 `|`。 */
  out = repairTableRow(out)

  return out
}

/**
 * 代码块围栏修复：数 ` ``` ` 行数，奇数就在末尾补一个闭合围栏。
 * 闭合围栏的语言标签与最近一个开启围栏一致（开启 ` ```kotlin ` ⇒ 闭合 ` ``` `）。
 */
function repairCodeFences(text) {
  const lines = text.split('\n')
  let insideFence = false
  let fenceLang = ''
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (trimmed.startsWith('```')) {
      if (!insideFence) {
        insideFence = true
        fenceLang = trimmed.slice(3).trim()
      } else {
        insideFence = false
        fenceLang = ''
      }
    }
  }
  if (insideFence) {
    // 未闭合：在末尾补一个换行 + 闭合围栏
    const suffix = text.endsWith('\n') ? '' : '\n'
    return text + suffix + '```'
  }
  return text
}

/**
 * 成对标记修复（行内代码 / 粗体）：数标记出现次数，奇数就补一个闭合。
 * 跳过代码块内部的标记（围栏内的文字不算）。
 */
function repairInlinePairs(text, open, close) {
  // 先把代码块区域挖空（用占位符），修完再填回去
  const fences = []
  const stripped = text.replace(/```[\s\S]*?```/g, (m) => {
    fences.push(m)
    return `\u0000FENCE${fences.length - 1}\u0000`
  })
  // 也跳过未闭合围栏（已在前一步补了闭合，但这里仍要保护其内部）
  const unclosedFences = []
  const stripped2 = stripped.replace(/```[\s\S]*$/g, (m) => {
    unclosedFences.push(m)
    return `\u0001UFENCE${unclosedFences.length - 1}\u0001`
  })

  const count = countOccurrences(stripped2, open)
  let result = stripped2
  if (count % 2 !== 0) {
    result = result + close
  }

  // 填回未闭合围栏
  result = result.replace(/\u0001UFENCE(\d+)\u0001/g, (_, idx) => unclosedFences[Number(idx)])
  // 填回完整围栏
  result = result.replace(/\u0000FENCE(\d+)\u0000/g, (_, idx) => fences[Number(idx)])
  return result
}

/**
 * 斜体修复：单 `*` 出现奇数次就补一个。
 * 难点：要避开 `**`（粗体标记）和代码块内的 `*`。
 */
function repairItalic(text) {
  // 先把代码块和粗体标记挖空
  const placeholders = []
  let stripped = text.replace(/```[\s\S]*?```/g, (m) => {
    placeholders.push(m)
    return `\u0000PH${placeholders.length - 1}\u0000`
  })
  stripped = stripped.replace(/```[\s\S]*$/g, (m) => {
    placeholders.push(m)
    return `\u0000PH${placeholders.length - 1}\u0000`
  })
  stripped = stripped.replace(/\*\*(.+?)\*\*/g, (m) => {
    placeholders.push(m)
    return `\u0000PH${placeholders.length - 1}\u0000`
  })
  // 未闭合的粗体开头 `**`
  stripped = stripped.replace(/\*\*[^*]*$/g, (m) => {
    placeholders.push(m)
    return `\u0000PH${placeholders.length - 1}\u0000`
  })

  // 数剩下的单 `*`（前后不能是 `*`）
  const singleStars = stripped.match(/(?<!\*)\*(?!\*)/g) || []
  let result = stripped
  if (singleStars.length % 2 !== 0) {
    result = result + '*'
  }

  // 填回占位符
  result = result.replace(/\u0000PH(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)])
  return result
}

/**
 * 链接修复：`[text](url` 没收口 ⇒ 补 `)`。
 * 只处理最后一个未闭合的 `[`。
 */
function repairLinks(text) {
  // 从后往前找最后一个 `[`
  const lastOpen = text.lastIndexOf('[')
  if (lastOpen < 0) return text
  const afterOpen = text.slice(lastOpen)
  // 有 `](` 但没有闭合的 `)`
  if (/\]\([^)]*$/.test(afterOpen)) {
    return text + ')'
  }
  // 有 `[` 但没有 `](` — 可能是写了一半的链接文字
  if (!afterOpen.includes(']') && !afterOpen.includes('(')) {
    // 不修——让用户继续写，强行闭合反而破坏意图
  }
  return text
}

/**
 * 表格行修复：以 `|` 开头但没以 `|` 结尾 ⇒ 补 `|`。
 * 只看最后一行（流式输出时只有最后一行可能不完整）。
 */
function repairTableRow(text) {
  const lines = text.split('\n')
  if (lines.length === 0) return text
  const last = lines[lines.length - 1]
  const trimmed = last.trimStart()
  if (trimmed.startsWith('|') && !trimmed.endsWith('|') && trimmed.length > 1) {
    lines[lines.length - 1] = last + '|'
    return lines.join('\n')
  }
  return text
}

/** 数 text 里有多少个 pattern（非重叠，从左到右扫描）。 */
function countOccurrences(text, pattern) {
  let count = 0
  let pos = 0
  while (pos <= text.length - pattern.length) {
    const found = text.indexOf(pattern, pos)
    if (found < 0) break
    count++
    pos = found + pattern.length
  }
  return count
}

/**
 * 流式光标：在修复后的文本末尾加一个闪烁光标标记。
 * UI 侧根据这个标记决定光标画在哪。
 *
 * @param {string} repairedText 已修复的文本
 * @returns {string} 带光标标记的文本
 */
function withCursor(repairedText) {
  return repairedText + '\u2588' // █ 全块字符作为光标
}

/**
 * 去掉光标标记（渲染前调用）。
 * @param {string} text
 * @returns {string}
 */
function stripCursor(text) {
  return text.replace(/\u2588$/, '')
}

module.exports = {
  repairStreamingMarkdown,
  withCursor,
  stripCursor,
  // 测试用
  _repairCodeFences: repairCodeFences,
  _repairInlinePairs: repairInlinePairs,
  _repairItalic: repairItalic,
  _repairLinks: repairLinks,
  _repairTableRow: repairTableRow,
  _countOccurrences: countOccurrences,
}
