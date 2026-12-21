'use strict'
/* =============================================================================
 * stepx/lib/ocr-table.js —— 把"带框的文本块"重建成表格（D3-D-056 第 7 条）
 *
 * 输入不是图片，是宿主从 OCR 引擎拿到的**几何 + 文本**：`{ text, left, top, right, bottom }`
 * （像素整数，框已经由引擎给出）。这一层只做一件事：把散着的块按行、按列归位，
 * 并且**如实说哪一格没把握**。它不认图片、不调引擎、不读文件。
 *
 * 为什么值得单独一层、还要与 Kotlin 那份同源：同一张表截图，界面上预览的样子与
 * 引擎将来直接吃到的形状必须是**同一套重建口径**，两份各写一遍早晚分叉
 * （既有惯例：ShareCrypto / SseParser / InlineMarkdown 都是跨语言同一份口径 + 夹具对拍，
 * 常量由 `android/ci-probe.mjs` 的 `ocr-table` 判据逐字对账）。
 *
 * **ML Kit 捆绑模型不给逐字置信度**——这是事实，不是我们的缺陷。所以"未确认"只能由
 * **量得出来的形状**推出，绝不许凭空编一个 0.83 之类的数：
 *   ① 这一行缺了这一格（漏读）；② 框高与本行中位高度差太多（多半是压字/断行/半截框）；
 *   ③ 一格看起来是数字、里面却混着易混字形（`O o I l b B Z S G`）——那是"0 读成 O"的形状。
 * 第 ③ 条同时是**数值推断的闸门**：被标未确认的格不许自动进数值列的类型推断与统计
 * （D3-D-056 第 6 条：宁可让用户补一次，也不让一次误读变成一个错误结论）。
 * ========================================================================== */

/* 四个阈值 + 一份易混字形名单：跨语言对账的就是这几枚，改任何一枚都属口径变更。 */
const ROW_OVERLAP_RATIO = 0.5
const GAP_HEIGHT_FACTOR = 0.75
const HEIGHT_DEV_RATIO = 0.4
const CONFUSABLE_GLYPHS = 'OoIlbBZSG'
/* "看起来是数字"：数字、千分位、小数点、正负号、百分号、括号、空格、货币符。 */
const NUMERICISH = /^[0-9,.\-+%()\s¥$€]+$/

const heightOf = (b) => b.bottom - b.top
const widthOf = (b) => b.right - b.left

function median(values) {
  const v = [...values].sort((a, b) => a - b)
  if (v.length === 0) return 0
  const mid = Math.floor(v.length / 2)
  return v.length % 2 === 1 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

/** 只收形状站得住的块：坐标齐全、右下 > 左上、文本非空。坏块**不静默丢**——进 `rejected`。 */
function sanitize(blocks) {
  const kept = []
  const rejected = []
  for (const b of Array.isArray(blocks) ? blocks : []) {
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
    const left = n(b && b.left); const top = n(b && b.top)
    const right = n(b && b.right); const bottom = n(b && b.bottom)
    const text = b && typeof b.text === 'string' ? b.text.trim() : ''
    if ([left, top, right, bottom].every(Number.isFinite) && right > left && bottom > top && text !== '') {
      kept.push({ text, left, top, right, bottom, h: bottom - top, w: right - left })
    } else {
      rejected.push({ text, reason: text === '' ? '空文本' : '坐标缺失或右下不大于左上' })
    }
  }
  kept.sort((a, b) => (a.top - b.top) || (a.left - b.left))
  return { kept, rejected }
}

/** 竖向重叠达到较矮框的 ROW_OVERLAP_RATIO ⇒ 同一行。按 top 排好后贪心成组。 */
function sameRow(a, b) {
  const shorter = Math.min(a.h, b.h)
  if (shorter <= 0) return false
  const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  return overlap / shorter >= ROW_OVERLAP_RATIO
}

function clusterRows(kept) {
  const rows = []
  for (const block of kept) {
    const last = rows[rows.length - 1]
    if (last && last.some((b) => sameRow(b, block))) last.push(block)
    else rows.push([block])
  }
  for (const row of rows) row.sort((a, b) => a.left - b.left)
  return rows
}

/**
 * 列网格：把所有框的**左边界**排序，相邻差 > 全表中位字高 × GAP_HEIGHT_FACTOR 就断一刀。
 *
 * 为什么用左边界而不是中心：表格单元格的左边界是最稳的锚（中心会随内容长短漂），
 * 而"间隙多大算换列"必须有一把与字号同量纲的尺子——用绝对像素会在截图缩放后失真，
 * 用中位字高则图放大缩小都跟着放大缩小。
 */
function columnGrid(kept) {
  const unit = median(kept.map(heightOf))
  if (unit <= 0) return { edges: [], unit }
  const lefts = [...new Set(kept.map((b) => b.left))].sort((a, b) => a - b)
  const edges = []
  for (const left of lefts) {
    const group = edges[edges.length - 1]
    if (group && left - group.at(-1) <= unit * GAP_HEIGHT_FACTOR) group.push(left)
    else edges.push([left])
  }
  return { edges: edges.map((g) => g.reduce((a, b) => a + b, 0) / g.length), unit }
}

function columnIndex(edges, left) {
  if (edges.length === 0) return -1
  let best = 0
  let bestGap = Math.abs(left - edges[0])
  for (let i = 1; i < edges.length; i++) {
    const gap = Math.abs(left - edges[i])
    if (gap < bestGap) { best = i; bestGap = gap }
  }
  return best
}

/** 这一格是不是"看着像数字、却混了易混字形"——0/O、1/l、5/S、8/B、2/Z 那类误读的形状。 */
function looksNumericButConfusable(text) {
  const stripped = text.replace(new RegExp(`[${CONFUSABLE_GLYPHS}]`, 'g'), '')
  if (stripped === '') return false
  if (!NUMERICISH.test(stripped)) return false
  // 必须**真的含数字**且**真的含一个易混字形**，否则"纯字母列"会被整列误标。
  return /[0-9]/.test(stripped) && new RegExp(`[${CONFUSABLE_GLYPHS}]`).test(text)
}

/**
 * 主入口：块 → 表格。
 *
 * 返回 `{ header, rows, uncertain, notes, stats }`：
 *   - `header` / `rows` 都是**字符串矩阵**，缺格是 `''`（与"这格确实是空的"同字，
 *     所以**必须**配 `uncertain` 才能区分——这正是这一层的意义）；
 *   - `uncertain[r][c]` 为真 ⇒ 这一格未确认，不得自动进数值推断；
 *   - `notes` 是给人看的实话（含"ML Kit 不给逐字置信度"这一条），不是错误码。
 */
function buildTable(blocks) {
  const { kept, rejected } = sanitize(blocks)
  if (kept.length === 0) {
    /* 一个框都没剩下时也要把"被挡掉几块"说出来：只报"没有表格"会把"宿主把 Rect 映射错了"
     * 这种形状读成"这张图就是没字"——两条红这两条都是先于行为写出来的判据抓到的。 */
    const emptyNotes = ['一个可用的文本框都没有：没有表格可重建（不猜、不凭空补一行）']
    if (rejected.length > 0) {
      emptyNotes.push(`${rejected.length} 个块形状不成立被挡在外面（${rejected[0].reason}），没有静默当成空文本`)
    }
    return {
      header: [], rows: [], uncertain: [],
      notes: emptyNotes,
      stats: { blocks: 0, rejected: rejected.length, columns: 0, rows: 0, uncertain: 0, partialRows: 0 },
    }
  }
  const rowsOfBlocks = clusterRows(kept)
  const { edges } = columnGrid(kept)
  const grid = rowsOfBlocks.map((row) => {
    const cells = new Array(edges.length).fill(null)
    for (const block of row) {
      const col = columnIndex(edges, block.left)
      if (col < 0) continue
      // 同一格挤进两个块：按左边界谁更近谁占位，后来的拼到已有文本后面（漏切列的形状要看得见，
      // 不能静默覆盖成"只读到前一半"）。
      const cell = cells[col]
      if (!cell) cells[col] = { text: block.text, blocks: [block] }
      else { cell.text += block.text; cell.blocks.push(block) }
    }
    return cells
  })
  const rowCount = grid.length
  const widths = grid.map((row) => row.filter(Boolean).length)
  const columns = Math.max(...widths)
  const notes = []
  const uncertain = []
  const matrix = grid.map((row, r) => {
    const rowBlocks = row.filter(Boolean).flatMap((c) => c.blocks)
    const rowMedian = median(rowBlocks.map((b) => b.h))
    const flags = []
    const texts = new Array(columns).fill('')
    for (let c = 0; c < columns; c++) {
      const cell = row[c]
      if (!cell) {
        texts[c] = ''
        flags[c] = true // 缺格：漏读，不是空值
        continue
      }
      texts[c] = cell.text
      const heights = cell.blocks.map((b) => b.h)
      const deviates = rowMedian > 0 && heights.some((h) => Math.abs(h - rowMedian) / rowMedian > HEIGHT_DEV_RATIO)
      flags[c] = Boolean(deviates || looksNumericButConfusable(cell.text))
    }
    uncertain.push(flags)
    return texts
  })
  const partial = widths.filter((w) => w < columns).length
  if (partial > 0) {
    notes.push(`${partial}/${rowCount} 行没读满 ${columns} 列：缺的那些格一律标"未确认"，不拿空串冒充"这格是空的"`)
  }
  if (rejected.length > 0) {
    notes.push(`${rejected.length} 个块形状不成立被挡在外面（${rejected[0].reason}），没有静默当成空文本`)
  }
  notes.push('ML Kit 捆绑模型不给逐字置信度：这里的"未确认"来自可测量的形状（缺格 / 框高离群 / 数字里混易混字形），不是编出来的分数')
  const header = matrix.length > 0 ? matrix[0] : []
  const body = matrix.slice(1)
  const uncertainBody = uncertain.slice(1)
  if (header.some((h) => String(h).trim() === '')) {
    notes.push('首行有空标题：按第一行当表头是这一层的默认，标题本身没读全时请让用户在预览里补')
  }
  return {
    header,
    rows: body,
    uncertain: uncertainBody,
    notes,
    stats: {
      blocks: kept.length, rejected: rejected.length, columns, rows: body.length,
      uncertain: uncertainBody.flat().filter(Boolean).length, partialRows: partial,
    },
  }
}

/** 数值推断的闸门（D3-D-056 第 6 条）：一列里只要有一格未确认，这一列就不许自动判成数值列。 */
function numericEligibleColumns(table) {
  const out = []
  for (let c = 0; c < (table.header || []).length; c++) {
    const blocked = (table.uncertain || []).some((row) => row[c] === true)
    out.push({ column: table.header[c], eligible: !blocked })
  }
  return out
}

module.exports = {
  buildTable,
  numericEligibleColumns,
  looksNumericButConfusable,
  // 跨语言对账的口径常量（`ci-probe` 的 `ocr-table` 判据逐字比 Kotlin 那一份）
  ROW_OVERLAP_RATIO,
  GAP_HEIGHT_FACTOR,
  HEIGHT_DEV_RATIO,
  CONFUSABLE_GLYPHS,
}
