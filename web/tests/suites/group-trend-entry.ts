/* 分组月度走势：这个组是长期如此，还是某一段时间变差？
 *
 * 补的是第九个断线，第一个**深度**类。我自己的报告第 9 章把这条列进了
 * 「答不了的问题」：「Furniture 是长期如此还是某一段时间变差？本章的合计是
 * 全期的，没有时间维度。」实测滚动 12 期基线答得了，而且答案指向不同动作。
 *
 * 测试重点：
 *   ① **基线按日历月回推，不按数组位置**（缺月的组按位置取会拿到错的月份）
 *   ② **只报连续段，不报单期**（单期大幅偏离很可能是季节性）
 *   ③ 连续段要 ≥3 期同向且偏离 ≥30%
 *   ④ 不足 13 期的组也列出来（说清"无从判断"），不藏
 */
import fs from 'node:fs'

import { groupTrend, BASELINE_WINDOW, MIN_BASELINE_MONTHS, MIN_RUN, RUN_THRESHOLD } from '@/shared/lib/group-trend'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function datasetOf(csv: string): Dataset {
  const t = parseDelimited(csv)
  return {
    id: 'p', name: 'p.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
}

/** 造 N 个月的平稳序列，可选在某个区间插入一段偏离 */
function series(label: string, months: string[], base: number, dip?: { from: string; to: string; factor: number }): string[] {
  const rows: string[] = []
  for (const month of months) {
    let value = base
    if (dip !== undefined && month >= dip.from && month <= dip.to) value = base * dip.factor
    rows.push(`${label},${month},${value}`)
  }
  return rows
}

// **必须从 dip 那一期的前一年开始**：基线要前 12 个日历月，而前 6 个月
// 才算可信（MIN_BASELINE_MONTHS）。第一版从 2016-01 起算 24 个月，
// dip 落在 2016-06 —— 它的前 12 个月只有 5 个在数据里，被门槛挡掉，
// 于是"连续 4 期"只报出 3 期（起点晚一个月）。红的原因是数据没造够年头。
const CAL = Array.from({ length: 36 }, (_unused, i) => {
  const year = 2015 + Math.floor(i / 12)
  return `${year}-${String((i % 12) + 1).padStart(2, '0')}`
})

say('== ① 常量与口径 ==')
{
  ok('基线窗口 12 个日历月', BASELINE_WINDOW === 12, String(BASELINE_WINDOW))
  ok('基线至少覆盖 6 个月', MIN_BASELINE_MONTHS === 6, String(MIN_BASELINE_MONTHS))
  ok('连续段阈值 30%', RUN_THRESHOLD === 0.3, String(RUN_THRESHOLD))
  ok('连续段至少 3 期', MIN_RUN === 3, String(MIN_RUN))
}

say('\n== ② 平稳序列：没有连续段 ==')
{
  const rows = [...series('A', CAL, 100), ...series('B', CAL, 50)]
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  ok('取到了报告', r !== undefined, '')
  ok('两组都在', r?.points.length === 2, String(r?.points.length))
  ok('按体量排（A 在前）', r?.points[0].label === 'A', r?.points.map((p) => p.label).join(','))
  // 加一个**字母序严格更小但体量小**的组：按字母排会让它跑到前面，
  // 那样"按体量排"这条就恒真了。第一版用 'AA小'，而 'A' 是它的前缀、
  // 字典序更小，撤销后照样排第一——标签必须真的排在 'A' 前面（'0' < 'A'）
  const withSmall = [...series('0小', CAL, 10), ...rows]
  const rs = groupTrend(datasetOf(['组,月份,值', ...withSmall].join('\n')), 0, 2, 1, 2)
  ok('**字母序在前的 0小 不因为名字靠前而排第一**',
    rs?.points[0].label === 'A', rs?.points.map((p) => p.label).join(','))
  ok('**平稳序列没有连续段**', r?.points.every((p) => p.run === undefined) === true, '')
  ok('最近一期偏离接近 0', Math.abs(r?.points[0].deviation ?? 1) < 0.01, String(r?.points[0].deviation))
  ok('期数是 36', r?.points[0].periods === 36, String(r?.points[0].periods))
}

say('\n== ③ 一段连续走低：抓得到，且说清起止 ==')
{
  // A 全程平稳，只有 2016-06 ~ 2016-09 掉到三成（连续 4 期）
  const rows = [...series('A', CAL, 100, { from: '2016-06', to: '2016-09', factor: 0.3 }), ...series('B', CAL, 50)]
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  const a = r?.points.find((p) => p.label === 'A')
  ok('抓到了连续段', a?.run !== undefined, JSON.stringify(a?.run))
  // dip 之后基线被那几期低值拉低，恢复期略低于基线但不到 30%，
  // 所以不会形成第二段。真实数据上 Furniture 也是这个形状（见 ⑩）
  ok('起点是 2016-06', a?.run?.start === '2016-06', a?.run?.start)
  ok('结束是 2016-09', a?.run?.end === '2016-09', a?.run?.end)
  ok('连续 4 期', a?.run?.months === 4, String(a?.run?.months))
  ok('方向是 below', a?.run?.direction === 'below', a?.run?.direction)
  ok('B 没有连续段（对照）', r?.points.find((p) => p.label === 'B')?.run === undefined, '')
}

say('\n== ④ 单期大跌不报（季节性由同比管，不由这里管）==')
{
  // 只有一期掉到三成：这是单月突变，不是"一段走弱"。
  // dip 放在**最后一期**——deviation 字段只报最近一期，
  // 第一版把 dip 放在 2016-06，最近一期是平稳的，于是"偏离算得出来"恒假
  const last = CAL[CAL.length - 1]
  const rows = [...series('A', CAL, 100, { from: last, to: last, factor: 0.2 }), ...series('B', CAL, 50)]
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  const a = r?.points.find((p) => p.label === 'A')
  ok('**单期大跌不报连续段**', a?.run === undefined, JSON.stringify(a?.run))
  ok('但那期的偏离仍然算得出来（单期信息不丢）', (a?.deviation ?? 0) < -0.5, String(a?.deviation))
}

say('\n== ⑤ 连续 2 期也不报（与单期突变分不开）==')
{
  const rows = [...series('A', CAL, 100, { from: '2016-06', to: '2016-07', factor: 0.3 }), ...series('B', CAL, 50)]
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  ok('连续 2 期不报', r?.points.find((p) => p.label === 'A')?.run === undefined,
    JSON.stringify(r?.points.find((p) => p.label === 'A')?.run))
}

say('\n== ⑥ 高于基线的那一侧**不报**（恢复期会伪造"超常"）==')
{
  // 一开始报了 above，结果 dip 之后的基线被那几期低值拉低，
  // 恢复期全部变成正偏离，形成一段 9 期的伪"超常"段——那不是超常，
  // 是从低谷回到常态。所以只报 below 那一侧。
  // 抬高的那几期放在**最后一期**：deviation 只报最近一期，
  // 第一版把 dip 放在 2016-06，最近一期是平稳的，断言恒假
  const last = CAL[CAL.length - 1]
  const rows = [...series('A', CAL, 100, { from: last, to: last, factor: 3 }), ...series('B', CAL, 50)]
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  const a = r?.points.find((p) => p.label === 'A')
  ok('那期的偏离仍然算得出来（单期信息不丢）', (a?.deviation ?? 0) > 1, String(a?.deviation))
  ok('单期抬高的那期不报连续段', a?.run === undefined, JSON.stringify(a?.run))
  // **已知限制（写进实现注释）**：高于的 dip 会把基线抬高，随后的回落期
  // 变成"低于被抬高的基线"，形成一段伪 below 段。真实数据上 Furniture
  // 没有触发（见 ⑩），但合成数据会。这里只守"不报 above"这一条——
  // direction 现在恒为 below，是类型层面的保证
  ok('报出来的段方向恒为 below（不报 above）', a?.run === undefined || a.run.direction === 'below',
    JSON.stringify(a?.run))
}

say('\n== ⑦ 基线按日历月回推，不按数组位置 ==')
{
  // A：2015 全年 100、2016 前两个月 1000、2016-03~12 为 100、2017-01 为 100、
  // **缺 2017-02**、2017-03 为 100。
  // 2017-03 的两种基线完全不同：
  //   日历月回推（2016-03 ~ 2017-02，其中存在的 11 个月）→ 均值 100 → 偏离 0
  //   数组位置（months 里前 12 个，即 2016-01 ~ 2017-01）→ 均值 250 → 偏离 −60%
  // 第一版全用 100，两种实现结果相同，撤销后照样全绿——**必须有数值差异才验得出来**
  const rows: string[] = []
  for (let i = 1; i <= 12; i += 1) rows.push(`A,2015-${String(i).padStart(2, '0')},100`)
  rows.push('A,2016-01,1000', 'A,2016-02,1000')
  for (let i = 3; i <= 12; i += 1) rows.push(`A,2016-${String(i).padStart(2, '0')},100`)
  for (let i = 1; i <= 12; i += 1) rows.push(`B,2017-${String(i).padStart(2, '0')},100`)
  rows.push('A,2017-01,100', 'A,2017-03,100')
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  const a = r?.points.find((p) => p.label === 'A')
  ok('A 的最近一期是 2017-03', a?.lastMonth === '2017-03', a?.lastMonth)
  ok('**偏离为 0（按日历月取基线）**', Math.abs(a?.deviation ?? 1) < 0.01, String(a?.deviation))
  ok('A 有 26 期（2015+2016 全年 + 2017-01/03，缺 2017-02）', a?.periods === 26, String(a?.periods))
}

say('\n== ⑧ 不足 13 期的组也列出来（不藏）==')
{
  // A 有 24 期，C 只有 5 期——C 没有基线，但不能从列表里消失
  const rows = [...series('A', CAL, 100), ...series('C', CAL.slice(0, 5), 30)]
  const r = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  ok('短组仍在列表里', r?.points.some((p) => p.label === 'C') === true,
    r?.points.map((p) => p.label).join(','))
  const c = r?.points.find((p) => p.label === 'C')
  ok('短组没有偏离数', c?.deviation === undefined, String(c?.deviation))
  ok('短组记了期数（UI 要说"无从判断"）', c?.periods === 5, String(c?.periods))
  ok('短组也没有连续段', c?.run === undefined, '')
}

say('\n== ⑨ 全都很短 → undefined ==')
{
  // **短组也返回报告**：短组仍列出来（只说"无从判断"），藏掉会让人以为
  // 这个组没有走势，而事实是数据不够。第一版期望 undefined，与纪律 c 相反
  const rows = series('A', CAL.slice(0, 5), 100)
  const short = groupTrend(datasetOf(['组,月份,值', ...rows].join('\n')), 0, 2, 1)
  ok('只有短组时也返回报告（不藏）', short !== undefined && short?.points.length === 1,
    String(short?.points.length))
  ok('短组没有偏离数', short?.points[0].deviation === undefined, String(short?.points[0].deviation))
  const noDate = datasetOf('组,值\nA,1\nB,2\n')
  ok('没有日期列 → undefined', groupTrend(noDate, 0, 1, -1) === undefined, '')
  ok('列越界 → undefined', groupTrend(datasetOf('组,月份,值\nA,2016-01,1\n'), 99, 2, 1) === undefined, '')
}

say('\n== ⑩ 真实样本 superstore：Furniture 那一段 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const dateIndex = ds.columns.findIndex((c) => /date/i.test(c))
  const r = groupTrend(ds, ds.columns.indexOf('Category'), ds.columns.indexOf('Sales'), dateIndex)
  ok('取到了报告', r !== undefined, '')
  ok('维度是 Category', r?.dimension === 'Category', r?.dimension)
  ok('只列 3 组', r?.points.length === 3, String(r?.points.length))
  const furniture = r?.points.find((p) => p.label === 'Furniture')
  ok('Furniture 有连续段', furniture?.run !== undefined, JSON.stringify(furniture?.run))
  ok('**起点 2018-01**', furniture?.run?.start === '2018-01', furniture?.run?.start)
  ok('连续 4 期', furniture?.run?.months === 4, String(furniture?.run?.months))
  ok('方向是 below（变差）', furniture?.run?.direction === 'below', furniture?.run?.direction)
  ok('2018-12 反弹到 +71%（所以是"一段"而不是"一直差"）',
    Math.abs((furniture?.deviation ?? 0) - 0.71) < 0.01, String(furniture?.deviation))
  // Office Supplies 是对照：全程无连续走弱
  ok('Office Supplies 没有连续段（一直如此的对照）',
    r?.points.find((p) => p.label === 'Office Supplies')?.run === undefined,
    JSON.stringify(r?.points.find((p) => p.label === 'Office Supplies')?.run))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
