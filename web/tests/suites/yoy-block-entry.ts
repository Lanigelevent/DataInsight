/* 同比块：算出来的同比必须真的显示给用户
 *
 * 这个组件补的是一个**断线**：yoy.ts 此前只接进 brief，也就是只有生成报告时
 * 模型才看得见——用户在自己的 App 里完全看不到同比，而他问的恰恰是
 * "这和去年比怎么样"。算出来了但不给人看，等于没做。
 *
 * 测试重点在三条呈现纪律：
 *   ① 只列最近两个可比月份（全列就回到了平铺）
 *   ② 环比同比**并排给**，不合成一个"调整后增长"
 *   ③ 判定为季节性时必须说出来（否则用户以为数据有问题）
 * 外加：一条都不可比时**不渲染**（不留空块）
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { YoYBlock } from '@/app/components/YoYBlock'
import { yearOverYear, type YoYReport } from '@/shared/lib/yoy'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (report: YoYReport | undefined): string =>
  renderToStaticMarkup(h(YoYBlock, { report }))

/** 造一个有可相比月的报告 */
function reportWith(points: YoYReport['points']): YoYReport {
  return {
    points,
    metric: '销售额',
    dateColumn: '月份',
    comparable: points.filter((p) => p.change !== undefined).length,
    months: points.length,
    seasonalMonths: [],
  }
}

const point = (
  month: string,
  current: number,
  previous: number | undefined,
  mom: number | undefined,
  previousMonth?: number,
): YoYReport['points'][number] => ({
  month,
  lastYear: previous === undefined ? undefined : month,
  current,
  previous,
  change: previous === undefined || previous === 0 ? undefined : (current - previous) / Math.abs(previous),
  mom,
  previousMonth,
  count: 30,
  lastYearCount: previous === undefined ? undefined : 30,
})

say('== ① 有可比月份时渲染出来，且只列最近两个 ==')
{
  // 6 个点，后 4 个可比
  const report = reportWith([
    point('2024-01', 1000, undefined, undefined),
    point('2024-02', 1100, 1000, 0.1),
    point('2024-03', 1200, 1100, 0.09),
    point('2024-04', 1300, 1200, 0.08),
    point('2024-05', 1400, 1300, 0.08),
  ])
  const html = render(report)
  ok('渲染出了同比标题', html.includes('同比'), '')
  ok('带上了指标名', html.includes('销售额'), '')
  ok('说明了是 vs 去年同月', html.includes('去年同月'), '')
  // 只列最近两个：2024-05 与 2024-04
  ok('最新的月份在', html.includes('2024-05'), '')
  ok('次新的月份在', html.includes('2024-04'), '')
  ok('**更早的不列**（全列就回到平铺）', !html.includes('2024-03'), html.match(/2024-0\d/g)?.join(',') ?? '无')
  ok('不可比的第一个点不列', !html.includes('2024-01'), '')
}

say('\n== ② 环比同比并排给，不合成一个"调整后增长" ==')
{
  // 用差异大的两个数：**撤销"去年同期"那段后，8888 必须消失**。
  // 第一版用 1500 / 1400，而 formatCompact 输出不带千分位，
  // 断言查的 '1,500' 恰好只可能是当期值——撤销后仍在，等于没验
  // **previous 的值不能与任何一行的 current 相同**：否则撤销"去年同期"那段后，
  // 它仍以别的行的 current 出现在输出里，断言恒真。
  // 这个坑连踩三次：1500/1400 撞、8888 同时是 05 的 previous 与 04 的 current
  const report = reportWith([
    point('2024-04', 5000, 4000, 0.25),
    point('2024-05', 6000, 3000, 1.0),
  ])
  const html = render(report)
  // formatCompact 输出**带**千分位（6,000），不是 6000
  ok('当期值在', html.includes('6,000'), html.replace(/<[^>]+>/g, '|'))
  ok('去年同期值也在（并排给，不是只给一个比率）', html.includes('3,000'), '')
  ok('同比百分比在', html.includes('100.0%'), html.match(/[\d.]+%/g)?.join(',') ?? '无')
  // 不合成：输出里不该有"调整后""剔除季节后"这类臆造指标
  ok('没有臆造的"调整后增长"', !html.includes('调整后') && !html.includes('剔除季节'), '')
}

say('\n== ③ 涨跌用语义色 + 符号（不单独靠颜色）==')
{
  const up = render(reportWith([point('2024-05', 1500, 1400, 0.07)]))
  ok('上涨用 success 色', up.includes('text-success'), '')
  ok('上涨带 + 号（符号是第二重编码）', /\+[\d.]+%/.test(up), '')

  const down = render(reportWith([point('2024-05', 1200, 1400, -0.14)]))
  ok('下跌用 danger 色', down.includes('text-danger'), '')
  ok('下跌带 − 号（真正的减号，不是连字符）', /−[\d.]+%/.test(down), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(up + down), '')
}

say('\n== ④ 判定为季节性时必须说出来 ==')
{
  // 环比 +50%、同比 −2%、**符号相反** → 季节性。
  // 注意 current 必须**小于** previous 才能让同比为负：第一版写反了
  // （2100 vs 2058 → 同比 +2%），于是三条件里"符号相反"不中，白测
  const report = reportWith([
    point('2024-04', 1400, 1300, 0.08),
    point('2024-05', 1000, 1020, 0.5),
  ])
  const html = render(report)
  ok('说出了"可能是季节性波动"', html.includes('很可能是季节性波动'), '')
  ok('并说明不必当异常处理', html.includes('不必当异常处理'), '')

  // 对照：同比也大涨 → 不是季节性，不该出现那句话
  const real = reportWith([point('2024-05', 2100, 1000, 0.5)])
  const realHtml = render(real)
  ok('真增长时不说季节性', !realHtml.includes('季节性'), realHtml.slice(0, 120))
}

say('\n== ⑤ 一条都不可比时不渲染（不留空块）==')
{
  // 只有一个月、没有去年同月
  const html = render(reportWith([point('2024-01', 1000, undefined, undefined)]))
  ok('输出为空串', html === '', html.slice(0, 80))
  ok('undefined 报告也是空串', render(undefined) === '', '')
  ok('空 points 也是空串', render(reportWith([])) === '', '')
}

say('\n== ⑥ 真实样本：superstore 的同比块长什么样 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const html = render(yearOverYear(ds))
  ok('渲染出来了', html !== '', '')
  ok('指标是 Sales', html.includes('Sales'), '')
  ok('列的是 2018 年最后两个月', html.includes('2018-12') && html.includes('2018-11'),
    html.match(/2018-\d\d/g)?.join(',') ?? '无')
  // superstore 2018-12 同比 −14%（真下降，不是季节性）
  ok('2018-12 是下降', /−[\d.]+%/.test(html), html.match(/[+−][\d.]+%/g)?.join(',') ?? '无')
  ok('superstore 不说季节性（它主要是趋势）', !html.includes('季节性'), '')
}

say('\n== ⑦ 环比必须与同比并排给（纪律 b 此前只写没做）==')
{
  // YoYPoint.mom 一直算着，但组件只渲染同比——纪律写的是"并排给"，
  // 实现给的是"只给一半"，而**旧测试一条都没覆盖环比**，所以它能一直
  // 不成立而全绿。本轮补上这一组。
  const report = reportWith([
    // 上期 45,000、当期 33,570（环比 −25.4%）、去年同月 58,272（同比 −42.4%）
    point('2018-12', 33570, 58272, -0.254, 45000),
  ])
  const text = render(report).replace(/<[^>]+>/g, '|')
  ok('**环比显示出来了**', text.includes('环比'), text)
  ok('环比率是 −25.4%', text.includes('−25.4%'), text)
  // formatCompact 在 ≥10000 时折成 K（45K / 58.3K），与折线轴上一致
  ok('**环比的参照值（上月）也在**', text.includes('上月 45K'), text)
  ok('同比也在（并排给）', text.includes('同比') && text.includes('−42.4%'), text)
  ok('同比的参照值（去年同月）也在', text.includes('去年同月 58.3K'), text)
  // 环比的涨跌同样要语义色 + 符号，不单靠颜色
  ok('环比为负用 danger 色', render(report).includes('text-danger'), '')

  const up = render(reportWith([point('2018-12', 50000, 58272, 0.35, 37000)]))
  ok('环比起用 success 色', up.includes('text-success'), '')
  ok('环比起带 + 号', /\+35\.0%/.test(up.replace(/<[^>]+>/g, '|')), '')
}

say('\n== ⑧ 环比不可比时不编数字 ==')
{
  // 第一期（没有上期）或上期为 0：mom 与 previousMonth 都是 undefined。
  // 此时给一个破折号，**不拿当期当基准算出个 0% 或 Infinity**
  const first = render(reportWith([point('2018-12', 33570, 58272, undefined, undefined)]))
  ok('环比率给破折号', first.replace(/<[^>]+>/g, '|').includes('环比 |—'), first.replace(/<[^>]+>/g, '|'))
  ok('不给"上月"参照值（没有可参照的）', !first.includes('上月'), '')
  ok('同比照常给（它是可比的）', first.includes('去年同月 58.3K'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
