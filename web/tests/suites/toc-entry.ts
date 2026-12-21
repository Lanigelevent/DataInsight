import fs from 'node:fs'
import { reportTocItems } from '@/shared/ui/ReportToc.tsx'
// 复刻 Markdown 的 heading 分支算法（同序、同判据），比对两处算出的 id
function markdownAnchors(report: string): string[] {
  const anchors = new Set<string>()
  const out: string[] = []
  for (const raw of report.split(/\r\n|\r|\n/)) {
    const line = raw.trimEnd()
    if (line.trim() === '') continue
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading === null) continue
    const level = heading[1].length
    const title = heading[2].trim()
    if (level === 2 && title !== '') {
      const base = title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'section'
      let c = base, n = 2
      while (anchors.has(c)) c = `${base}-${n++}`
      anchors.add(c)
      out.push(c)
    }
  }
  return out
}
// 真实长报告：20 章，含同名章节（两个「分层验证」）、中文标题、全角标点、尾空格
const report = [
  '# 数读分析报告',
  '',
  '## 总体概览',
  '开头一段。',
  '',
  '## 分层与分组验证：Segment',
  '### 小节',
  '正文。',
  '',
  '## 分层与分组验证：Category',
  '正文。',
  '',
  '## 分层与分组验证：Segment',
  '同名章节第二次出现。',
  '',
  '## 风险与异常：极值与样本  ',
  '标题带尾空格。',
  '',
  '## 数据未能回答的问题？',
  '全角问号。',
  '',
  '## 5. 行动建议（按优先级）',
  '数字开头 + 括号。',
  '',
  '## ！！',
  '标题全是标点（压空后走兜底）。',
  '',
].join('\n')
const toc = reportTocItems(report)
const md = markdownAnchors(report)
say('== 目录锚点与正文锚点逐条比对 ==')
let same = 0, diff = 0
toc.forEach((item, i) => {
  const ok = md[i] === item.anchor
  if (ok) same += 1; else { diff += 1; say(`  ✗ [${i}] "${item.title}" 目录=${item.anchor} 正文=${md[i]}`) }
})
say(`  一致 ${same} 条，不一致 ${diff} 条`)
say('\n== 各章锚点 ==')
toc.forEach((item, i) => say(`  ${i + 1}. ${item.anchor.padEnd(34)} ← ${item.title}`))
const dupAnchor = toc.map(t => t.anchor).filter((a, i, arr) => arr.indexOf(a) !== i)
say(`\n重复锚点：${dupAnchor.length === 0 ? '无' : dupAnchor.join('、')}`)
say(`空标题被跳过：${toc.every(t => t.title !== '')}`)
process.exit(diff === 0 && dupAnchor.length === 0 ? 0 : 1)
