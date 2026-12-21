/* 趋势极值行：折线画出来了，峰谷要指出来
 *
 * 补的是第六个断线。brief 早就算好了「月度极值：峰值 X（占 N 个月合计的 P%）、
 * 谷值 Y；首月 → 末月，+Z%」，注释把理由写得很清楚：不给的话只能目测，
 * **实测目测错过真实峰值月**。UI 上却只有一条折线——48 个点在手机上，
 * 峰值和次峰值差 3% 根本分不出来。
 *
 * 测试重点：
 *   ① **极值与折线同口径**：从折线自己的 data 算，不从 brief 的月度序列算。
 *      X 列不是日期、或用户换了列时，两者给出不同的峰谷
 *   ② 合计为 0 / 首点为 0 时**不编百分比**
 *   ③ 极值基于全部点，不受显示截断影响
 *   ④ 少于 3 个点不渲染（峰值就是全部点，报了等于没报）
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { TrendExtremes } from '@/app/components/TrendExtremes'
import type { SeriesPoint } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (data: SeriesPoint[], metric = '销售额'): string =>
  renderToStaticMarkup(h(TrendExtremes, { data, metric }))

const point = (x: string, y: number): SeriesPoint => ({ x, y })

say('== ① 峰值、谷值、占比、首尾变化都要指出来 ==')
{
  // 12 个点，峰值在 2015-09（刻意不在首尾——放首尾的话"峰值"等于"第一/最后一个"，
  // 撤销实现后照样能中）
  const data: SeriesPoint[] = [
    point('2015-01', 100), point('2015-02', 120), point('2015-03', 140),
    point('2015-04', 160), point('2015-05', 180), point('2015-06', 200),
    point('2015-07', 220), point('2015-08', 240), point('2015-09', 900),
    point('2015-10', 260), point('2015-11', 280), point('2015-12', 300),
  ]
  const html = render(data)
  const text = html.replace(/<[^>]+>/g, '|')
  ok('渲染出了峰值标签', html.includes('峰值'), '')
  ok('**峰值月指出来了**（不在首尾）', text.includes('2015-09'), text)
  ok('峰值带上了值', text.includes('900'), '')
  ok('带上了占比', html.includes('占这 12 个点合计的'), html.replace(/<[^>]+>/g, '|').slice(0, 200))
  ok('谷值也指出来了', html.includes('谷值') && text.includes('2015-01'), '')
  ok('带上了指标名', html.includes('销售额'), '')
  ok('给了首点 → 末点', text.includes('首点 2015-01') && text.includes('末点 2015-12'), text)
  ok('给了首尾变化', html.includes('200.0%'), html.match(/[\d.]+%/g)?.join(',') ?? '无')
}

say('\n== ② 合计为 0 / 首点为 0 时不编百分比 ==')
{
  // 全部为 0：占比与变化率都无定义
  const zeros = [point('a', 0), point('b', 0), point('c', 0)]
  const zeroHtml = render(zeros)
  ok('合计为 0 时不给占比', !zeroHtml.includes('占这'), zeroHtml.replace(/<[^>]+>/g, '|'))
  ok('首点为 0 时不给变化率', !/[\d.]+%/.test(zeroHtml), zeroHtml.match(/[\d.]+%/g)?.join(',') ?? '无')

  // 首点为 0 但后面有值：只给首尾值，不给百分比
  const fromZero = [point('a', 0), point('b', 50), point('c', 100)]
  const fzHtml = render(fromZero)
  ok('首点为 0 时仍给首尾值', fzHtml.includes('首点 a') && fzHtml.includes('末点 c'),
    fzHtml.replace(/<[^>]+>/g, '|'))
  // 只查**变化率**那一段（"，+X%" / "，−X%"）：第一版用 !/[\d.]+%/ 查全串，
  // 而占比（peak/total = 66.7%）也是合法百分比，于是断言恒假地失败——
  // 红的原因不是"编了变化率"，是断言把不该管的百分比一起管了
  ok('首点为 0 时**不编变化率**', !/，[+−][\d.]+%/.test(fzHtml),
    fzHtml.match(/，[+−][\d.]+%/g)?.join(',') ?? '无')
}

say('\n== ③ 少于 3 个点不渲染 ==')
{
  ok('1 个点 → 空串', render([point('a', 1)]) === '', '')
  ok('2 个点 → 空串', render([point('a', 1), point('b', 2)]) === '', '')
  ok('3 个点才渲染', render([point('a', 1), point('b', 2), point('c', 3)]) !== '', '')
  ok('非有限值不计数', render([point('a', 1), point('b', Number.NaN), point('c', Number.NaN)]) === '', '')
  ok('空数组 → 空串', render([]) === '', '')
}

say('\n== ④ 极值基于全部点，不受显示截断影响 ==')
{
  // 200 个点：趋势卡只画前 120 个，而峰值在第 200 个。
  // 极值报的是全部数据的峰谷——「峰值是哪一期」是数据事实，
  // 不该因为屏幕窄而变（截断时趋势卡自己已有提示）
  const data: SeriesPoint[] = Array.from({ length: 200 }, (_unused, i) =>
    point(`p${i}`, i === 199 ? 9999 : 100 + i),
  )
  const html = render(data)
  ok('报的是第 200 个点（不是只显示的前 120 个）', html.includes('p199'),
    html.replace(/<[^>]+>/g, '|').slice(0, 160))
  // formatCompact 只在 ≥10000 时折成 K，9999 给带千分位的 9,999
  ok('峰值带上了值', html.includes('9,999'), html.replace(/<[^>]+>/g, '|').slice(0, 120))
}

say('\n== ⑤ 没有 #hex 色值 ==')
{
  const html = render([point('a', 1), point('b', 5), point('c', 3)])
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
