/* 维度交叉块：算出来的「哪个格子既大又划算」必须显示给用户
 *
 * 补的是第八个断线：`crossTabulate` 早算好了两个维度的交叉格子并接进了 brief，
 * App 里却只有单维度的分组对比卡。用户能看到"哪个区域大"，看不到
 * "哪个区域既大又划算"，更看不到**这两个答案是不是同一批格子**。
 *
 * 测试重点：
 *   ① **叫"行均"不叫"客单价"**——count 是行数，不是订单数也不是客户数
 *   ② 「行数最多」与「行均最高」的对比必须说出来；**是同一个时也要说**
 *   ③ 行均旁边永远带行数（脱离行数的行均不可信）
 *   ④ 一条格子都没有 → 空串（不留空块）
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { CrossTabBlock } from '@/app/components/CrossTabBlock'
import type { CrossTabReport } from '@/shared/lib/cross-tab'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (report: CrossTabReport | undefined): string =>
  renderToStaticMarkup(h(CrossTabBlock, { report }))

const cell = (a: string, b: string, count: number, value: number) => ({
  a, b, count, value, yield: value / count,
})

const report: CrossTabReport = {
  aColumn: 'Region',
  bColumn: 'Segment',
  metric: 'Sales',
  // 薄利×东：12 行合计 120（行均 10）；大单×西：5 行合计 500（行均 100）
  cells: [cell('薄利', '东', 12, 120), cell('大单', '西', 5, 500)],
  baseline: 620 / 17,
  busiest: cell('薄利', '东', 12, 120),
  bestYield: cell('大单', '西', 5, 500),
  rows: 17,
}

say('== ① 格子、行数、行均都显示 ==')
{
  const html = render(report)
  const text = html.replace(/<[^>]+>/g, '|')
  ok('渲染出了标题', html.includes('维度交叉'), '')
  ok('带上了两个维度名', html.includes('Region') && html.includes('Segment'), '')
  ok('带上了指标名', html.includes('Sales'), '')
  ok('带上了格子数', html.includes('前 2 格'), '')
  ok('格子是 a × b 的写法', text.includes('薄利 × 东') && text.includes('大单 × 西'), text)
  ok('行数在', text.includes('12 行') && text.includes('5 行'), text)
  ok('行均在', text.includes('行均'), text)
  ok('合计在', text.includes('120') && text.includes('500'), text)
  ok('全体行均带出来了', html.includes('全体行均'), '')
  ok('说明了统计基数（17 行）', html.includes('17 行'), '')
}

say('\n== ② 叫"行均"，不叫"客单价" ==')
{
  const html = render(report)
  // count 是行数：一行在订单表里是一张订单里的一个商品，在监测表里是
  // 一个测点的一期。叫"客单价"是把行数当成业务主体，用户会拿它做定价决策
  ok('没有"客单价"这个词', !html.includes('客单价'), '')
  ok('**写明了行均 = 合计 ÷ 行数**', html.includes('格子合计 ÷ 格子行数'), '')
  ok('写明了是"每行平均"', html.includes('每行平均'), '')
}

say('\n== ③ 两个"最"不是同一个时必须说出来 ==')
{
  const html = render(report)
  ok('说出了行数最多的是谁', html.includes('行数最多的是「薄利 × 东」'),
    html.replace(/<[^>]+>/g, '|').slice(-220))
  ok('说出了行均最高的是谁', html.includes('行均最高的是「大单 × 西」'), '')
  ok('**说出了两者不是同一批格子**', html.includes('大小和划算不是同一批格子'), '')
}

say('\n== ④ 两个"最"是同一个时也要说出来 ==')
{
  // 这次没有薄利多销型分化——这句负面结论有价值，否则读者不知道
  // 是"巧了"还是"没查"
  const same = render({
    ...report,
    cells: [cell('独大', '东', 12, 1200)],
    busiest: cell('独大', '东', 12, 1200),
    bestYield: cell('独大', '东', 12, 1200),
  })
  ok('说出了是同一格', same.includes('同一格'), same.replace(/<[^>]+>/g, '|').slice(-200))
  // 引号在静态标记里被转义成 &quot;，断言拆成两个子串
  ok('说明了这次没有分化', same.includes('薄利多销') && same.includes('型的分化'), '')
  ok('没有误报"不是同一批"', !same.includes('不是同一批格子'), '')
}

say('\n== ⑤ 行均旁边永远带行数 ==')
{
  const html = render(report)
  // 脱离行数的行均不可信：1 行的"行均最高"是噪声。两者摆在一起，
  // 读者自己就能判断这是"薄利多销"还是"少量大单"
  const text = html.replace(/<[^>]+>/g, '|')
  // **必须查整行的结构**：第一版只查「12 行」与「行均」两个子串，而结论句里
  // 也有「（12 行）」——撤销"格子里的行数"后它仍在，断言恒真（实测 0 失败）
  ok('每个格子都同时有行数与行均',
    text.includes('薄利 × 东||12 行||120||行均 10') &&
    text.includes('大单 × 西||5 行||500||行均 100'), text)
  ok('行均高于全体的用 success 色', html.includes('text-success'), '')
}

say('\n== ⑥ 一条格子都没有 → 空串 ==')
{
  ok('cells 为空 → 空串', render({ ...report, cells: [] }) === '', '')
  ok('undefined → 空串', render(undefined) === '', '')
}

say('\n== ⑦ 组名可点 → 下钻到第一维的那一格 ==')
{
  const withDrill = renderToStaticMarkup(h(CrossTabBlock, { report, onDrill: () => {} }))
  ok('传了回调就有 button', withDrill.includes('<button'), '')
  ok('不传回调就没有 button', !render(report).includes('<button'), '')
}

say('\n== ⑧ 没有 #hex 色值 ==')
{
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(render(report)), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
