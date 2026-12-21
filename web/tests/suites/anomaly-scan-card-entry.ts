/* 异常速览卡的渲染：装上去不等于看得见
 *
 * 组件只在 App UI 里用，没有 jsdom 也跑不了交互，所以这里验三件
 * **静态可见**的事：
 *   ① 渲染不抛（props / import / token 类名任一出错都会在这里炸）
 *   ② 关键信息真的出现在 HTML 里（高危条数、detail、贡献度、证据行）
 *   ③ 严重程度走**三通道**——图标 + 文字 + 语义色类名，不单独靠颜色
 *
 * 为什么值得单独立套件：这张卡是「主动异常发现」唯一面向用户的出口。
 * 算法再对，卡渲染不出来或文案缺失，功能等于没上线——而这类回归
 * （改个 import、动一下 token）不会让任何现有套件变红。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { AnomalyScanCard } from '@/app/components/anomaly-scan-card'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function make(
  columns: string[],
  columnTypes: Dataset['columnTypes'],
  rows: (string | number)[][],
): Dataset {
  return {
    id: 'ds-card', name: 'card.csv', importedAt: 1, categoryId: '',
    columns,
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes, delimiter: ',', truncated: false,
  } as unknown as Dataset
}

const render = (dataset: Dataset): string =>
  renderToStaticMarkup(h(AnomalyScanCard, { dataset, index: 3 }))

say('== ① 高危数据：标题、计数、detail、贡献度、证据行都在 HTML 里 ==')
{
  // 六个月，第五个月翻倍；每月 30 行（低于 20 行整段时序检测不跑）
  const rows: (string | number)[][] = []
  const base = [1000, 980, 1010, 995, 2000, 1020]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    const east = index === 4 ? 1200 : Math.round(value * 0.6)
    const south = index === 4 ? 800 : value - Math.round(value * 0.6)
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(east / 15)])
      rows.push([month, '华南', String(south / 15)])
    }
  })
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))

  ok('渲染出了卡片标题', html.includes('异常速览'), '')
  ok('高危计数徽标在', /高危/.test(html), '')
  ok('类型徽标「时序突变」在', html.includes('时序突变'), '')
  ok('detail 正文在（含算式）', html.includes('相对') && html.includes('阈值'), '')
  ok('贡献度归因在', html.includes('贡献度') && html.includes('华东'), '')
  ok('证据行在', html.includes('证据行'), '')
  ok('口径声明在（说明是本地确定性计算）', html.includes('本地确定性计算'), '')
  ok('没有裸色值（hex / rgb 都不许出现）', !/#[0-9a-fA-F]{3,8}\b/.test(html) && !/rgb\(/.test(html), '')
  ok('没有 dark: 变体', !html.includes('dark:'), '')
}

say('\n== ② 严重程度走三通道：图标 + 文字 + 语义色 ==')
{
  const rows: (string | number)[][] = []
  const base = [1000, 980, 1010, 995, 2000, 1020]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(value / 30)])
  })
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  // lucide 图标渲染成 <svg>，类名带 size-4
  ok('高危行有图标（svg）', /<svg[^>]*class="[^"]*size-4/.test(html), '')
  ok('文字徽标「高危」在', html.includes('>高危<'), '')
  ok('语义色类名在（text-danger，不是 hex）', html.includes('text-danger'), '')
}

say('\n== ③ 干净数据：给"未发现"，不给空列表 ==')
{
  const rows: (string | number)[][] = []
  for (let i = 0; i < 12; i += 1) {
    const month = `2024-${String(i + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String((1000 + (i % 2 === 0 ? 10 : -10)) / 30)])
  }
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('有"未发现"徽标', html.includes('未发现'), '')
  ok('说明了六项检测都未触发', html.includes('均未触发'), '')
  ok('干净时不给口径声明（没有结论需要背书）', !html.includes('本地确定性计算'), '')
}

say('\n== ④ 稀疏数据：说清"没检测"，不说"没异常" ==')
{
  // 每月 3 行：中位数低于 20 行，时序检测整体不跑
  const rows: (string | number)[][] = []
  const base = [1000, 1010, 990, 1020, 980, 9000, 1000]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 3; k += 1) rows.push([month, 'A', String(value / 3)])
  })
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('说明每月样本量太少', html.includes('样本量太少'), '')
  ok('明说时序与结构类不检测', html.includes('不检测'), '')
  ok('徽标给的是"样本不足"，不是"未发现"', html.includes('样本不足'), '')
  ok('没有把"没检测"写成"未发现"', !html.includes('未发现'), '')
}

say('\n== ⑤ 没有时间列：说明哪几项不跑 ==')
{
  const rows = [['A', '1000'], ['B', '2000'], ['C', '1500']]
  const html = render(make(['区域', '销售额'], ['text', 'number'], rows))
  ok('点名了不运行的检测项', html.includes('时序突变') && html.includes('序列塌陷'), '')
}

say('\n== ⑥ 中危折叠：默认只展开高危 ==')
{
  // 构造只有中危的数据：环比刚过阈值但不到高危线
  const rows: (string | number)[][] = []
  const base = [1000, 1000, 1000, 1000, 1000, 1400, 1000, 1000]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(value / 30)])
  })
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('折叠控件在（有"展开其余"）', html.includes('展开其余'), '')
  ok('aria-expanded 默认 false', html.includes('aria-expanded="false"'), '')
}

say('\n== ⑥b 时序突变给归因链入口，其它类型不给 ==')
{
  // 华东翻倍（笔数不变、笔均翻倍），每月 30 行
  const rows: (string | number)[][] = []
  const base = [1000, 980, 1010, 995, 2000, 1020]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    const east = index === 4 ? 1200 : Math.round(value * 0.6)
    const south = index === 4 ? 800 : value - Math.round(value * 0.6)
    for (let k = 0; k < 15; k += 1) {
      rows.push([month, '华东', String(east / 15)])
      rows.push([month, '华南', String(south / 15)])
    }
  })
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('有「看归因链」入口', html.includes('看归因链'), '')
  ok('入口上预告了追到哪一层（笔数 / 笔均 / 量价两项）',
    /追到(笔数|笔均|量价两项|数据边界)/.test(html), '')
  ok('入口是 button 且带 aria-expanded', html.includes('aria-expanded="false"'), '')
  ok('最小触摸高度 44px', html.includes('min-h-[44px]'), '')
}

say('\n== ⑥c 没有分组维度时不给归因链入口（建不出链条）==')
{
  // 单列「区域」全是 A：distinct=1，选不出分组维度
  const rows: (string | number)[][] = []
  const base = [1000, 980, 1010, 995, 2000, 1020]
  base.forEach((value, index) => {
    const month = `2024-${String(index + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) rows.push([month, 'A', String(value / 30)])
  })
  const html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], rows))
  ok('建不出链条就不给入口', !html.includes('看归因链'), '')
  ok('detail 与贡献度区照旧在（不因建不出链而丢信息）', html.includes('相对'), '')
}

say('\n== ⑦ 空表不抛 ==')
{
  let threw = false
  let html = ''
  try {
    html = render(make(['月份', '区域', '销售额'], ['text', 'text', 'number'], []))
  } catch {
    threw = true
  }
  ok('空表渲染不抛', !threw, '')
  ok('空表给的是"未发现"或说明，不是空白卡', html.length > 100, `${html.length} 字`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
