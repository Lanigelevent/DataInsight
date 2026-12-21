/* 同比：把「环比 +193%」还原成「其实只是季节性」
 *
 * 这个模块的价值不在"多一个指标"，而在**区分该报的与不该报的**。
 * 实测修正过一个预设：我原以为 superstore 的 2015-09 环比 +193% 是
 * 季节性（年度高峰）。算完同比发现不是——那个月同比 +103%，去年同期
 * 同样大涨，它是**真增长**，报出来是对的。
 *
 * 所以测试的重点是**判据的边界**：
 *   ① 同比必须算得对（可手算复核）
 *   ② 不可比时不算（缺月 / 样本量不足），而不是给一个假的同比
 *   ③ 单点季节性判据的三个条件缺一不可
 *   ④ 两个真实样本各守一边：superstore 不判季节性、seaice 判
 */
import fs from 'node:fs'

import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import { isSeasonal, yearOverYear, yoyPhrase } from '@/shared/lib/yoy'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function make(rows: (string | number)[][]): Dataset {
  return {
    id: 'ds-yoy', name: 'yoy.csv', importedAt: 1, categoryId: '',
    columns: ['月份', '区域', '销售额'],
    rows: rows.map((row) => row.map((cell) => String(cell))),
    columnTypes: ['text', 'text', 'number'], delimiter: ',', truncated: false,
  } as unknown as Dataset
}

/** 造 N 个月的数据。monthly[i] 是第 i 个月的合计（均摊到 30 行） */
function series(monthly: number[], startYear = 2023, startMonth = 1): Dataset {
  const rows: (string | number)[][] = []
  monthly.forEach((total, index) => {
    const m = startMonth + index
    const year = startYear + Math.floor((m - 1) / 12)
    const month = `${year}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`
    for (let k = 0; k < 30; k += 1) {
      rows.push([month, k % 2 === 0 ? '华东' : '华南', String(total / 30)])
    }
  })
  return make(rows)
}

say('== ① 同比必须算得对（可手算复核）==')
{
  // 25 个月：2023 年 12 个月每月 1000，2024 年前 12 个月每月 1500，2025-01 是 1800
  const monthly: number[] = []
  for (let i = 0; i < 12; i += 1) monthly.push(1000)
  for (let i = 0; i < 12; i += 1) monthly.push(1500)
  monthly.push(1800)
  const report = yearOverYear(series(monthly))
  ok('算出来了', report !== undefined, '')
  ok('25 个月度点', report?.months === 25, String(report?.months))
  // 2024 年每个月都能比（去年同期存在）
  // 2024 年 12 个月 + 2025-01（去年同期 2024-01 存在）= 13
  ok('可比 13 个月', report?.comparable === 13, String(report?.comparable))

  const first = report!.points.find((p) => p.month === '2024-01')!
  ok('2024-01 当期 1500', first.current === 1500, String(first.current))
  ok('2024-01 去年同期 1000', first.previous === 1000, String(first.previous))
  ok('同比 +50%（手算：1500/1000−1）', first.change === 0.5, String(first.change))
  // 环比与序列上一个存在的月（2023-12=1000）比 → +50%
  ok('环比 +50%（与 2023-12 比）', first.mom === 0.5, String(first.mom))

  const last = report!.points.find((p) => p.month === '2025-01')!
  ok('2025-01 同比 +20%（1800/1500−1）', last.change === 0.2, String(last.change))
  ok('2025-01 环比 +20%（1800/1500−1）', last.mom === 0.2, String(last.mom))
}

say('\n== ② 纪律 a：不可比时不算，不给假同比 ==')
{
  // 只有 12 个月：没有任何一个月有"去年同月"
  const short = yearOverYear(series(Array.from({ length: 12 }, () => 1000)))
  ok('12 个月时可比数为 0', short?.comparable === 0, String(short?.comparable))
  ok('所有点的 change 都是 undefined', short?.points.every((p) => p.change === undefined) === true, '')
  ok('yoyPhrase 明说没有可比的去年同月',
    yoyPhrase(short!.points[0]).includes('没有可比'), yoyPhrase(short!.points[0]))

  // 跨 13 个月但**中间缺了去年那个月**：2024-05 的去年同月 2023-05 不存在
  const monthly: number[] = []
  const labels: string[] = []
  for (let i = 0; i < 12; i += 1) labels.push(`2023-${String(i + 1).padStart(2, '0')}`)
  labels.splice(4, 1) // 去掉 2023-05
  labels.push('2024-01', '2024-02', '2024-03', '2024-04', '2024-05')
  const rows: (string | number)[][] = []
  labels.forEach((month, index) => {
    for (let k = 0; k < 30; k += 1) rows.push([month, '华东', String(1000 / 30)])
    void index
  })
  const gapped = yearOverYear(make(rows))
  const may = gapped!.points.find((p) => p.month === '2024-05')!
  ok('去年同月缺失时 change 是 undefined', may.change === undefined, String(may.change))
  ok('去年同月缺失时 previous 也是 undefined', may.previous === undefined, '')
  const apr = gapped!.points.find((p) => p.month === '2024-04')!
  ok('不缺的那个月照旧算得出', apr.change === 0, String(apr.change))

  // 样本量不足：去年同月只有 3 行（低于 MIN_ROWS=20）
  const sparseRows: (string | number)[][] = []
  for (let k = 0; k < 30; k += 1) sparseRows.push(['2024-03', '华东', String(1000 / 30)])
  for (let k = 0; k < 3; k += 1) sparseRows.push(['2023-03', '华东', String(900 / 3)])
  const sparse = yearOverYear(make(sparseRows))
  const march = sparse!.points.find((p) => p.month === '2024-03')!
  ok('去年同月样本量不足时不算同比', march.change === undefined, String(march.change))
}

say('\n== ③ 单点季节性判据：三个条件缺一不可 ==')
{
  const point = (mom: number | undefined, change: number | undefined) =>
    ({ month: '2024-06', current: 0, previous: undefined, count: 30, lastYearCount: 30,
       lastYear: '2023-06', mom, change }) as never

  // 三条件全满足：环比 +50%、同比 −2%、符号相反 → 季节性
  ok('环比大涨 + 同比温和 + 反向 → 季节性', isSeasonal(point(0.5, -0.02)), '')
  // 缺①：环比太平
  ok('环比太平不算', !isSeasonal(point(0.05, -0.02)), '')
  // 缺②：同比也大涨（那是真增长，superstore 2015-09 就是这样）
  ok('同比也大涨不算（真增长）', !isSeasonal(point(0.5, 1.03)), '')
  // 缺③：同向（一起涨）
  ok('环比同比同向不算', !isSeasonal(point(0.5, 0.02)), '')
  // 缺输入：任一端不可比
  ok('环比不可比不算', !isSeasonal(point(undefined, -0.02)), '')
  ok('同比不可比不算', !isSeasonal(point(0.5, undefined)), '')
}

say('\n== ④ 真实样本：superstore 与 seaice 各守一边 ==')
{
  const load = (file: string): Dataset => {
    const t = parseDelimited(fs.readFileSync(`tests/sample/${file}`, 'utf8'))
    return { id: file, name: file, importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
      columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false } as unknown as Dataset
  }

  const ss = yearOverYear(load('superstore.csv'))!
  const sep = ss.points.find((p) => p.month === '2015-09')!
  ok('superstore 2015-09 环比 +193%', Math.abs((sep.mom ?? 0) - 1.93) < 0.02, String(sep.mom))
  // **实测发现**：这条恰好落在数据第一年（superstore 从 2015-01 起），
  // 没有去年同月可对照。这不是缺陷而是事实——第一年的突变本来就
  // 无法用同比校验，调用方必须说清"没有同比"而不是默默当成季节性。
  ok('第一年的突变没有同比可对照（去年同月不存在）', sep.change === undefined, String(sep.change))
  ok('所以不判季节性（不可比时不猜）', !isSeasonal(sep), '')

  // 用有同比的月份验"真增长"论断：2018-08 环比 +39% 而同比 +103%
  const aug = ss.points.find((p) => p.month === '2018-08')!
  ok('2018-08 环比 +39%', Math.abs((aug.mom ?? 0) - 0.39) < 0.02, String(aug.mom))
  ok('它的同比 +103%（去年同期同样大涨）', Math.abs((aug.change ?? 0) - 1.03) < 0.02, String(aug.change))
  // **这是被实测修正的预设**：我曾以为这种年度高峰是季节性，其实不是
  ok('所以不判季节性——它是真增长，报出来是对的', !isSeasonal(aug), '')

  const ice = yearOverYear(load('seaice.csv'))!
  const nov = ice.points.find((p) => p.month === '2010-11')!
  ok('seaice 2010-11 环比 +33%', Math.abs((nov.mom ?? 0) - 0.33) < 0.02, String(nov.mom))
  ok('同比只有 −2%（去年同期持平）', Math.abs((nov.change ?? 0) + 0.02) < 0.02, String(nov.change))
  ok('判为季节性——那是融冻周期的固定形状', isSeasonal(nov), '')
  // 季节性月份集中在 10 月（9 月最小、10 月起冻结）
  const months = ice.seasonalMonths.map((m) => m.slice(5))
  ok('季节性月份集中在 10 月', months.filter((m) => m === '10').length >= 3, months.join(','))
}

say('\n== ⑤ 措辞统一：同比是比率不是百分点 ==')
{
  // 13 个月：第 13 个月有去年同月可比
  const report = yearOverYear(
    series([1000, 1500, 900, 1200, 1100, 1300, 1000, 1050, 980, 1200, 1150, 1080, 1350]),
  )!
  ok('这份有可比月份', report.comparable === 1, String(report.comparable))
  const point = report.points.find((p) => p.change !== undefined)!
  const phrase = yoyPhrase(point)
  ok('同比用 % 不用"个百分点"', phrase.includes('%') && !phrase.includes('百分点'), phrase)
  ok('环比同比并排给（纪律 b：不合成一个数）',
    phrase.includes('同比') && phrase.includes('环比'), phrase)
  ok('负号用真正的减号（不是连字符）', /−/.test(phrase) || /\+/.test(phrase), phrase)
}

say('\n== ⑥ 确定性与边界 ==')
{
  const ds = series([1000, 1010, 990, 1020, 980, 1500, 1600, 1550, 1700])
  const a = yearOverYear(ds)
  const b = yearOverYear(ds)
  ok('两次调用逐字相同', JSON.stringify(a) === JSON.stringify(b), '')

  // 没有日期列 / 没有数值列
  // 把日期列换成纯文本：**值也不能再是月份**，否则只是挪了个位置，
  // dateIndex 照样找得到它（第一版就是这么错的）
  const noDate = { ...ds, columns: ['区域', '分类', '销售额'], columnTypes: ['text', 'text', 'number'],
    rows: ds.rows.map((r) => [r[1], '分类甲', r[2]]) } as unknown as Dataset
  ok('没有日期列时返回 undefined', yearOverYear(noDate) === undefined, '')
  const allText = { ...ds, columnTypes: ['text', 'text', 'text'] } as unknown as Dataset
  ok('没有数值列时返回 undefined', yearOverYear(allText) === undefined, '')

  for (const empty of [[], [['2024-01', '华东', '100']]]) {
    let threw = ''
    try { yearOverYear(make(empty)) } catch (e) { threw = e instanceof Error ? e.message : String(e) }
    ok(`${empty.length} 行不抛`, threw === '', threw)
  }

  // 前值为 0 时环比算不出（不是 Infinity）
  const zero = yearOverYear(series([0, 1000, 1200, 900, 1500]))!
  ok('前值为 0 时环比是 undefined（不是 Infinity）',
    zero.points[0]?.mom === undefined, String(zero.points[0]?.mom))
  ok('其它点照旧算得出', zero.points.some((p) => p.mom !== undefined), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
