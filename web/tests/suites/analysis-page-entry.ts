/* 分析页：项目列表 + 分析偏好（行业 × 报告类型 × 报告风格）
 *
 * 为什么要有这个套件：`AnalysisPage`（20KB）零测试。它是「分析」Tab 的入口，
 * 而它的空态与偏好区各有一条纪律：
 *
 *   a) **空态要指路，而且指到对的地方**。文案是「还没有可分析的数据 →
 *      先到「数据」页导入一份表格 → 去导入数据」——用户在这里看到"没有数据"
 *      时，下一步动作在**另一个 Tab**，不说清他就会在原地找。
 *   b) **三个偏好维度都要露出当前值**。它们是分析时才起作用的配置，
 *      而偏好藏在弹层里、入口上只写"分析偏好"的话，用户不知道报告会按
 *      什么口径生成——尤其「行业类型」会改变必答项。
 *
 * 页面能静态渲染：MemoryRouter + mock localStorage + svg loader。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { MemoryRouter } from 'react-router-dom'

import { AnalysisPage } from '@/app/pages/AnalysisPage'
import { getIndustry, setIndustry } from '@/shared/lib/industries'
import { getReportType, setReportType } from '@/shared/lib/report-types'
import { getReportStyle, setReportStyle } from '@/shared/lib/report-styles'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
;(globalThis as any).matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
})

const renderPage = () => renderToStaticMarkup(h(MemoryRouter, null, h(AnalysisPage)))

say('== ① 空态：指路，而且指到另一个 Tab ==')
{
  store.clear()
  const html = renderPage()
  ok('渲染出了内容', html.length > 1000, `${html.length} 字节`)
  ok('空态标题：还没有可分析的数据', html.includes('还没有可分析的数据'), '')
  ok('**指明了下一步在「数据」页**（不是含糊的"请先导入"）',
    html.includes('数据') && /先到/.test(html), (html.match(/先到[^<|]*/) ?? ['无'])[0])
  ok('有可点的导入入口', html.includes('去导入数据'), '')
  ok('空态用插图', html.includes('<img'), '')
}

say('\n== ② 分析偏好：三个维度都露出当前值 ==')
{
  store.clear()
  const html = renderPage()
  ok('有「分析偏好」一节', html.includes('分析偏好'), '')
  ok('**行业类型**露出来了（它决定必答项）', html.includes('行业类型'), '')
  ok('**报告风格**露出来了', html.includes('报告风格'), '')
  ok('**报告类型**露出来了', html.includes('报告类型'), '')

  // **用当前状态的值当期望，不用"候选值集合"**：第一版写
  // `/专业严谨|简明扼要|深度分析/` 三选一，把源码硬编码成默认值`专业严谨`后
  // 照样匹配——那种断言只能证明"显示了这三个里的某一个"，不能证明"跟着存储变"。
  ok('行业类型有当前值（来自 getIndustry）', html.includes(getIndustry().label),
    `期望含 ${getIndustry().label}`)
  ok('报告风格有当前值（来自 getReportStyle）', html.includes(getReportStyle().label),
    `期望含 ${getReportStyle().label}`)
  ok('报告类型有当前值（来自 getReportType）', html.includes(getReportType().label),
    `期望含 ${getReportType().label}`)
}

say('\n== ③ 偏好改过之后跟着变 ==')
{
  store.clear()
  // 直接写偏好存储（key 由各 lib 定义），验证页面读的是存储而不是硬编
  setIndustry('healthcare')
  setReportType('anomaly')
  setReportStyle('concise')
  const html = renderPage()
  ok('行业类型跟着变成存储里的值', html.includes(getIndustry().label),
    `期望含 ${getIndustry().label}`)
  ok('报告类型跟着变成存储里的值', html.includes(getReportType().label),
    `期望含 ${getReportType().label}`)
  ok('报告风格跟着变成存储里的值', html.includes(getReportStyle().label),
    `期望含 ${getReportStyle().label}`)
  // 换过之后不该还显示"通用"（默认行业）
  ok('**不再显示默认的「通用」**', !/>通用</.test(html), '')
}

say('\n== ④ 视觉与无障碍 ==')
{
  store.clear()
  const html = renderPage()
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('没有裸的 <button>（都带 type 或被 Button 包着）',
    !/<button(?![^>]*type=)[^>]*>/.test(html), '')
}

say('\n== ⑤ 首帧加载态与偏好行点击区 ==')
{
  const pageSrc = fs.readFileSync('src/app/pages/AnalysisPage.tsx', 'utf8')
  ok('已知有数据集但本体未回时先给加载占位，不先闪空态',
    pageSrc.includes('!datasetsLoaded && metaMap.size > 0') && pageSrc.includes('正在读取数据…'), '')
  ok('三条偏好行都满足最小点击区（min-h-tap）',
    (pageSrc.match(/min-h-tap/g) ?? []).length >= 3,
    String((pageSrc.match(/min-h-tap/g) ?? []).length))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
