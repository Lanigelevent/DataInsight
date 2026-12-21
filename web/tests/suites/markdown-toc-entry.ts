/* Markdown 渲染与目录锚点的契约：这两个组件必须算出**同一套 id**
 *
 * 为什么现在才补：Markdown.tsx 8.5KB、手写解析器，是**用户看 AI 报告的唯一通道**，
 * 却一直零测试。而它和 ReportToc 之间有一个隐式契约——两边各自手写了一遍
 * "逐行扫 `## ` → trim 标题 → headingAnchor()"，一致性只靠两处注释互相提醒：
 *
 *   ReportToc.tsx:29  「与 Markdown 的锚点算法保持一致（同一套去重次序）」
 *   Markdown.tsx:186  「标题先 trim 再算锚点：ReportToc 用的是 trim 后的标题」
 *
 * 注释不会失败。某天有人在一边加个 `\s*` 或改个 trim，目录就会静默跳错章节——
 * 而长报告（几十章）全靠目录跳转，跳错等于没有目录。
 *
 * 所以这里守的是**契约**而不是实现：给同一份正文，两边算出的 id 序列必须逐项相等。
 *
 * 三条设计纪律：
 *
 *   a) **验输出不验源码**。Markdown 的 id 从 renderToStaticMarkup 的 HTML 里取，
 *      不是去源码里找字符串——那样只证明"代码里有这句话"。
 *
 *   b) **用真实报告做端到端**。tests/reports/ 的三批报告里有同名章节
 *      （batch2 有 4 个、batch3 有 5 个），正好压住去重逻辑。
 *      合成数据造不出这种形态。
 *
 *   c) **边界也要有样本**：空标题、纯符号标题、超长标题、无分隔行的伪表格。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { Markdown, headingAnchor } from '@/shared/ui/Markdown'
import { reportTocItems } from '@/shared/ui/ReportToc'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/** 渲染一份正文，取出所有带 id 的 h2 的 id（按出现顺序） */
function renderedAnchors(text: string): string[] {
  const html = renderToStaticMarkup(h(Markdown, { text }))
  return [...html.matchAll(/<h2[^>]*\sid="([^"]*)"/g)].map((m) => m[1])
}

say('== ① headingAnchor 本身 ==')
{
  ok('中文标题压成 ASCII 片段（全角冒号被替掉）',
    headingAnchor('分组维度深挖：Segment', new Set()) === '分组维度深挖-Segment',
    headingAnchor('分组维度深挖：Segment', new Set()))
  ok('首尾的非字母数字被削掉', headingAnchor('  标题  ', new Set()) === '标题',
    headingAnchor('  标题  ', new Set()))

  // 同名去重：这是长报告最常见的情形（每份报告都有「总体概览」）
  const used = new Set<string>()
  const a = headingAnchor('总体概览', used)
  const b = headingAnchor('总体概览', used)
  const c = headingAnchor('总体概览', used)
  ok('**同名章节拿到不同 id**', a !== b && b !== c, `${a} / ${b} / ${c}`)
  ok('去重后缀是 -2、-3（不是随机数）', a === '总体概览' && b === '总体概览-2' && c === '总体概览-3',
    `${a} / ${b} / ${c}`)

  // 纯符号标题：压空了要有兜底，否则 id="" 会让 getElementById('') 匹配不到
  ok('纯符号标题兜底成 section', headingAnchor('！！！', new Set()) === 'section',
    headingAnchor('！！！', new Set()))
  ok('空标题也兜底', headingAnchor('', new Set()) === 'section', headingAnchor('', new Set()))
  ok('兜底也参与去重', headingAnchor('', new Set(['section'])) === 'section-2',
    headingAnchor('', new Set(['section'])))

  ok('超长标题截到 40 字符', headingAnchor('长'.repeat(60), new Set()).length === 40,
    String(headingAnchor('长'.repeat(60), new Set()).length))
}

say('\n== ② 核心契约：Markdown 的 id 与 ReportToc 的锚点逐项相等 ==')
{
  const report = [
    '## 总体概览',
    '',
    '正文。',
    '',
    '## 分组维度深挖：Segment',
    '',
    '- 甲',
    '- 乙',
    '',
    '## 总体概览',
    '',
    '同名章节第二次出现。',
    '',
    '### 章内小节（三级不进目录）',
    '',
    '## 风险与异常',
  ].join('\n')

  const toc = reportTocItems(report)
  const ids = renderedAnchors(report)
  ok('Toc 只收 `## `（三级不进目录）', toc.length === 4, `${toc.length} 个：${toc.map((t) => t.title).join(' / ')}`)
  ok('**Markdown 渲染出的 h2 id 数量相同**', ids.length === toc.length, `${ids.length} vs ${toc.length}`)
  ok('**id 序列逐项相等**（这是目录能跳到位的前提）',
    ids.join('|') === toc.map((t) => t.anchor).join('|'),
    `渲染 ${ids.join(',')} ／ 目录 ${toc.map((t) => t.anchor).join(',')}`)
  ok('同名章节在两边都被去重（不撞 id）',
    new Set(ids).size === ids.length, ids.join(','))
  ok('三级标题不占 id（h3 无 id）',
    !/<h3[^>]*\sid=/.test(renderToStaticMarkup(h(Markdown, { text: report }))))
}

say('\n== ③ 真实报告端到端：三批报告全部对齐 ==')
{
  for (const file of fs.readdirSync('tests/reports').filter((f) => f.endsWith('.md')).sort()) {
    const text = fs.readFileSync(`tests/reports/${file}`, 'utf8')
    const toc = reportTocItems(text)
    const ids = renderedAnchors(text)
    ok(`${file}：Toc ${toc.length} 项 ↔ 渲染 ${ids.length} 个 id`,
      toc.length === ids.length && toc.length > 0, `${toc.length} / ${ids.length}`)
    ok(`${file}：id 序列逐项相等`, ids.join('|') === toc.map((t) => t.anchor).join('|'),
      ids.length === toc.length ? '' : '数量就不等')
    ok(`${file}：所有 id 唯一`, new Set(ids).size === ids.length,
      `${ids.length} 个 id，${new Set(ids).size} 个唯一`)
  }
}

say('\n== ④ 表格：只有**带分隔行**的才成表 ==')
{
  const real = renderToStaticMarkup(h(Markdown, {
    text: '| 指标 | 值 |\n|---|---|\n| 销售额 | 100 |\n',
  }))
  ok('带分隔行 → 渲染 <table>', real.includes('<table'))
  ok('表头在 thead、数据在 tbody', real.includes('<thead') && real.includes('<tbody'))
  ok('外层有横向滚动容器（四列表在 375px 上必然溢出）',
    real.includes('overflow-x-auto'))

  // 没有分隔行：只是一行竖线文本，不能当表格（否则一行"表格"没有表体）
  const fake = renderToStaticMarkup(h(Markdown, { text: '| 这不是表格 | 只有一行 |\n' }))
  ok('**无分隔行不渲染成表格**', !fake.includes('<table'), fake.includes('<table') ? '渲染了' : '')

  ok('单元格里的粗体也走行内解析',
    real.includes('font-semibold') || renderToStaticMarkup(h(Markdown, {
      text: '| **粗** | 值 |\n|---|---|\n| a | b |\n',
    })).includes('font-semibold'))
}

say('\n== ④b 行内解析**必须终止**（曾经丢过正则推进，整份报告卡死） ==')
{
  // 2026-10-23 实测：`renderInline` 的 while 里丢了 `match = pattern.exec(text)`，
  // 从 2d29bde 起凡含粗体的正文都无限循环到 OOM。7,533 字的真实报告在 300MB
  // 堆上 6 秒崩掉。这里守的是"能渲染完"本身——**上一组 ⑤ 只验了内容，
  // 验不出不终止**（不终止的话它根本跑不到断言）。
  //
  // 判据用**时间**：500 个粗体 + 500 个行内代码，正常实现是个位数毫秒。
  // 给 2 秒上限——真死循环会直接 OOM 崩掉（exit 134），根本到不了这条断言，
  // 所以时间上限只是兜底；**能跑完这件事本身**才是主要证据。
  const heavy = Array.from({ length: 500 }, (_, i) => `第${i}条**粗${i}**与\`码${i}\``).join('，')
  const t0 = Date.now()
  const out = renderToStaticMarkup(h(Markdown, { text: heavy }))
  const ms = Date.now() - t0
  ok('**1,000 处行内标记能渲染完（不无限循环）**', out.includes('粗0') && out.includes('粗499'),
    `${ms}ms`)
  ok('耗时正常（< 2000ms）', ms < 2000, `${ms}ms`)
  // 逐项都对：不能只渲染第一个就收工（那正是死循环的"看起来有条数"）
  ok('**每一个都被解析成 <strong>**',
    (out.match(/<strong/g) ?? []).length === 500, String((out.match(/<strong/g) ?? []).length))
  ok('每一个都被解析成 <code>',
    (out.match(/<code/g) ?? []).length === 500, String((out.match(/<code/g) ?? []).length))
}

say('\n== ⑤ 行内解析：粗体 / 行内代码 ==')
{
  const html = renderToStaticMarkup(h(Markdown, { text: '这是**粗体**与`代码`混排。' }))
  ok('粗体渲染成 <strong>', html.includes('<strong'))
  ok('行内代码渲染成 <code>', html.includes('<code'))
  ok('文字没丢', html.includes('粗体') && html.includes('代码'))
  // 不配对的星号不能被吃掉（AI 输出里偶发）
  const odd = renderToStaticMarkup(h(Markdown, { text: '**没闭合的粗体' }))
  ok('未闭合的 ** 不吞掉文字', odd.includes('没闭合的粗体'), '')
}

say('\n== ⑥ 安全：不走 innerHTML ==')
{
  const src = fs.readFileSync('src/shared/ui/Markdown.tsx', 'utf8')
  // **查用法形态，不查裸词**：文件头注释里就写着「不使用 dangerouslySetInnerHTML」
  // ——查裸词会被这句禁令自己撞红（同类坑第九次，见 41 轮"修复"按钮、
  // 42 轮 tokens.css 的 `dark:`）。真正该拦的是**用它**：JSX 属性赋值
  // 或原生 innerHTML 赋值。
  const usesDangerous =
    /dangerouslySetInnerHTML\s*=/.test(src) || /\.innerHTML\s*=/.test(src)
  ok('源码里没有 dangerouslySetInnerHTML 赋值 / innerHTML 赋值', !usesDangerous,
    usesDangerous ? '发现赋值用法' : '')
  const html = renderToStaticMarkup(h(Markdown, { text: '<script>alert(1)</script>' }))
  ok('**正文里的 <script> 被当文本转义**', !html.includes('<script'), html.slice(0, 80))
  ok('转义成了实体', html.includes('&lt;script&gt;'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
