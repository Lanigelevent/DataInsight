/* 分组走势块：算出来的「哪一组在哪一段时间变差」必须显示给用户
 *
 * 补的是第九个断线，第一个**深度**类。分组同比块答「最近一期 vs 去年同期」
 * （一个点），这个块答一条线：**哪一组在哪一段时间整体偏离了它自己的常态**。
 * 这正是我报告第 9 章列进「答不了的问题」那一条。
 *
 * 测试重点：
 *   ① 连续段必须说出来，且带起止与期数
 *   ② 单期偏离**不当成结论**（季节性由同比管）
 *   ③ 不足 13 期的组也列出来（说"无从判断"），不藏
 *   ④ 口径写在界面上（基线窗口、阈值、最小期数）
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { GroupTrendBlock } from '@/app/components/GroupTrendBlock'
import type { GroupTrendReport } from '@/shared/lib/group-trend'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (report: GroupTrendReport | undefined): string =>
  renderToStaticMarkup(h(GroupTrendBlock, { report }))

const point = (
  label: string,
  periods: number,
  patch: Partial<GroupTrendReport['points'][number]> = {},
): GroupTrendReport['points'][number] => ({ label, periods, ...patch })

const report: GroupTrendReport = {
  metric: 'Sales',
  dimension: 'Category',
  window: 12,
  threshold: 0.3,
  points: [
    point('Furniture', 48, {
      lastMonth: '2018-12',
      lastValue: 31407,
      deviation: 0.71,
      run: { start: '2018-01', end: '2018-04', months: 4, direction: 'below', deviation: 0.51 },
    }),
    point('Office Supplies', 48, {
      lastMonth: '2018-12',
      lastValue: 30437,
      deviation: 0.44,
    }),
  ],
}

say('== ① 连续段必须说出来，带起止与期数 ==')
{
  const html = render(report)
  const text = html.replace(/<[^>]+>/g, '|')
  ok('渲染出了标题', html.includes('分组走势'), '')
  ok('带上了指标与维度', html.includes('Sales') && html.includes('Category'), '')
  ok('带上了基线口径', html.includes('前 12 个日历月'), '')
  ok('**点出了哪一组**', text.includes('Furniture'), text)
  ok('**说出了起点**', html.includes('从 2018-01 起'), text)
  ok('说出了连续几期', html.includes('连续 4 期'), '')
  ok('说出了止点', html.includes('至 2018-04'), '')
  ok('说出了方向（低于）', html.includes('低于自身基线'), '')
  ok('说出了幅度', html.includes('51%'), '')
  ok('**说明了这是一段时间的走弱、不是单月波动**', html.includes('不是单月波动'), '')
}

say('\n== ② 单期偏离不当成结论 ==')
{
  // 只有 deviation 没有 run：那是单期信息，不该进"连续段"那段
  const single = render({ ...report, points: [point('Only', 48, { lastMonth: '2018-12', lastValue: 100, deviation: -0.8 })] })
  // **查"起连续"而不是"连续"**：下面那句"都没有连续 30% 以上的偏离段"
  // 也含"连续"二字，第一版查它恒假。这是同一类坑的第五次——
  // 断言查的子串在别处也出现
  ok('单期大跌不进连续段列表', !single.includes('起连续'), single.replace(/<[^>]+>/g, '|').slice(-160))
  ok('**反而说明"没有连续段"**', single.includes('都没有连续'), '')
  ok('并提示单期变化更可能是季节性', single.includes('季节性'), '')
  ok('并指路同比（年年如此由它管）', single.includes('同比'), '')
}

say('\n== ③ 不足 13 期的组也列出来（不藏）==')
{
  const html = render({ ...report, points: [point('短组', 5)] })
  ok('短组在列表里', html.includes('短组'), '')
  ok('说出了期数', html.includes('5 期'), html.replace(/<[^>]+>/g, '|'))
  ok('**说清了"无从判断"**', html.includes('无从判断'), '')
  ok('不给它编一个偏离数', !/短组.*[+−]\d+%/.test(html.replace(/<[^>]+>/g, '|')), '')
}

say('\n== ④ 口径写在界面上 ==')
{
  const html = render(report)
  ok('基线定义写出来了', html.includes('基线 = 前 12 个日历月的均值'), '')
  ok('说了缺月怎么处理', html.includes('缺月的日历月跳过'), '')
  ok('偏离的算式写出来了', html.includes('（本月 − 基线）÷ |基线|'), '')
  ok('连续段的判据写出来了', html.includes('≥3 期同向') && html.includes('≥30%'), '')
}

say('\n== ⑤ 一条都没有 → 空串 ==')
{
  ok('points 为空 → 空串', render({ ...report, points: [] }) === '', '')
  ok('undefined → 空串', render(undefined) === '', '')
}

say('\n== ⑥ 组名可点 → 下钻 ==')
{
  const withDrill = renderToStaticMarkup(h(GroupTrendBlock, { report, onDrill: () => {} }))
  ok('传了回调就有 button', withDrill.includes('<button'), '')
  ok('不传回调就没有 button', !render(report).includes('<button'), '')
}

say('\n== ⑦ 没有 #hex 色值 / 涨跌不单靠颜色 ==')
{
  const html = render(report)
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('偏离带 + / − 号', /[+−]\d+%/.test(html.replace(/<[^>]+>/g, '|')), '')
  ok('连续段用文字说"低于"（不只靠颜色）', html.includes('低于自身基线'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
