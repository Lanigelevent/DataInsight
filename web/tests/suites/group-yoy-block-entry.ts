/* 分组同比块：算出来的「哪个组在跌」必须真的显示给用户
 *
 * 这个组件补的是 UI 上的断线：分组对比卡给全期合计（答不了「这个组最近
 * 怎么样」），同比块给整体同比（答不了「是谁拖累的」）。两问的答案拼起来
 * 才指向动作——superstore 2018-12 整体同比 −13.6%，实际是 Corporate
 * −42.3% 拖的，Consumer 与 Home Office 都在涨。
 *
 * 测试重点：
 *   ① 整体与各组**并排给**，不合成一个臆造指标
 *   ② 拖累项必须在结论里说出来（否则用户看到一串百分比还得自己算）
 *   ③ **没列出的拖累项要说「另有 N 个」**——报了名字却不给数字是吊胃口
 *   ④ 行数少的组要标注（一两条记录的同比是噪声）
 *   ⑤ 一条都列不出来时**不渲染**（不留空块）
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { GroupYoYBlock } from '@/app/components/GroupYoYBlock'
import { findMonthIndex, groupYearOverYear } from '@/shared/lib/group-yoy'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (report: Parameters<typeof GroupYoYBlock>[0]['report']): string =>
  renderToStaticMarkup(h(GroupYoYBlock, { report }))

type Point = NonNullable<Parameters<typeof GroupYoYBlock>[0]['report']>['points'][number]

const point = (
  label: string,
  current: number,
  previous: number,
  change: number | undefined,
  share: number,
  rows: number,
): Point => ({ label, current, previous, change, share, rows })

/** 造一份报告。laggards 单独给——它可能包含没列进 points 的组 */
function reportWith(points: Point[], laggards: string[] = []) {
  return {
    metric: '销售额',
    dimension: '品类',
    period: '2018-12',
    previousPeriod: '2017-12',
    overall: -0.14,
    points,
    laggards,
  }
}

say('== ① 整体与各组并排给 ==')
{
  const report = reportWith([
    point('Consumer', 50232, 49295, 0.02, 0.599, 269),
    point('Corporate', 20524, 35571, -0.423, 0.245, 134),
  ])
  const html = render(report)
  ok('渲染出了分组同比标题', html.includes('分组同比'), '')
  ok('带上了指标名', html.includes('销售额'), '')
  ok('带上了维度名', html.includes('品类'), '')
  ok('带上了期间', html.includes('2018-12') && html.includes('2017-12'), '')
  ok('**整体同比在**（并排给，不是只给各组）', html.includes('14.0%'), '')
  ok('各组同比在', html.includes('2.0%') && html.includes('42.3%'),
    html.match(/[\d.]+%/g)?.join(',') ?? '无')
  ok('占比在', html.includes('59.9%') && html.includes('24.5%'), '')
}

say('\n== ② 涨跌用语义色 + 符号（不单独靠颜色）==')
{
  const up = render(reportWith([point('A', 100, 90, 0.11, 0.5, 10)]))
  ok('上涨用 success 色', up.includes('text-success'), '')
  ok('上涨带 + 号', /\+[\d.]+%/.test(up), '')
  const down = render(reportWith([point('A', 100, 120, -0.17, 0.5, 10)]))
  ok('下跌用 danger 色', down.includes('text-danger'), '')
  ok('下跌带 − 号（真正的减号）', /−[\d.]+%/.test(down), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(up + down), '')
}

say('\n== ③ 拖累项必须在结论里说出来 ==')
{
  const html = render(reportWith(
    [point('Consumer', 50232, 49295, 0.02, 0.599, 269), point('Corporate', 20524, 35571, -0.42, 0.245, 134)],
    ['Corporate'],
  ))
  ok('说出了"拖累整体"', html.includes('拖累整体'), html.replace(/<[^>]+>/g, '|').slice(0, 200))
  ok('点名了是哪个组', html.includes('「Corporate」'), '')
  ok('没有别的组被点名', !html.includes('「Consumer」'), '')
  // 不合成一个"剔除拖累项后"的数字。**这条必须放在有 laggard 的用例里**——
  // 第一版放在 ① 组，而 ① 组没传 laggards，走的是"没有拖累项"分支，
  // 那句话只在 laggard 分支出现，于是断言恒真（撤销实现后照样全绿）
  ok('没有臆造的"剔除后增长"',
    !html.includes('剔除') && !html.includes('调整后') && !html.includes('还原后'), '')
}

say('\n== ④ 没列出的拖累项要说"另有 N 个" ==')
{
  // Sub-Category 维度的真实形态：17 个组里有 5 个拖累，只列前 3 个。
  // 不说"另有 4 个"的话，读者会以为只有 Phones 一个在拖累
  const html = render(reportWith(
    [point('Chairs', 14966, 14951, 0.001, 0.179, 32), point('Storage', 10201, 10591, -0.04, 0.122, 43), point('Phones', 9067, 13809, -0.343, 0.108, 33)],
    ['Phones', 'Tables', 'Binders', 'Furnishings', 'Envelopes'],
  ))
  ok('点名的只有列出的那个', html.includes('「Phones」'), '')
  ok('**说明了还有没列出的**', html.includes('另有 4 个组也落后整体'), html.replace(/<[^>]+>/g, '|'))
  ok('没把没列出的组名报出来（报了却给不了数字是吊胃口）',
    !html.includes('Tables') && !html.includes('Binders'), '')
}

say('\n== ⑤ 行数少的组要标注 ==')
{
  const html = render(reportWith([point('稀组', 900, 100, 8, 0.9, 1)]))
  ok('标出了行数', html.includes('1 行'), html.replace(/<[^>]+>/g, '|'))
  ok('说明了样本少', html.includes('样本少'), '')
  // 对照：行数够的不标注
  const thick = render(reportWith([point('稠组', 900, 100, 8, 0.9, 300)]))
  ok('行数够的不标注', !thick.includes('样本少'), thick.replace(/<[^>]+>/g, '|'))
}

say('\n== ⑥ 没有拖累项时也要给一句结论 ==')
{
  // 列出的组都强于整体。这句负面结论有价值——它把"不用查分组"说出来了
  const html = render(reportWith([
    point('A', 500, 400, 0.25, 0.5, 50),
    point('B', 500, 600, -0.17, 0.5, 50),
  ]))
  ok('说出了"没有哪个组单独拖累整体"', html.includes('没有哪个组单独拖累整体'),
    html.replace(/<[^>]+>/g, '|').slice(-160))
  // B 同比 −17% 弱于整体 −14%，只是差距没到 5pp。**不能说它"强于整体"**——
  // 那会把"没到阈值"说成"方向相反"
  ok('没说"都强于整体"（不准确的概括）', !html.includes('强于整体'), '')
  ok('把 5 个百分点的判据说出来了', html.includes('5 个百分点'), '')
  ok('没有误报拖累项', !html.includes('拖累整体的是'), '')
}

say('\n== ⑦ 一条都列不出来时不渲染（不留空块）==')
{
  ok('points 为空是空串', render(reportWith([])) === '', '')
  ok('undefined 报告也是空串', render(undefined) === '', '')
}

say('\n== ⑧ 组名可点 → 下钻到这一组 ==')
{
  const report = reportWith([point('Corporate', 20524, 35571, -0.42, 0.245, 134)], ['Corporate'])
  const withDrill = renderToStaticMarkup(h(GroupYoYBlock, { report, onDrill: () => {} }))
  ok('传了回调就有 button', withDrill.includes('<button'), '')
  ok('不传回调就没有 button', !render(report).includes('<button'), '')
}

say('\n== ⑨ 真实样本 superstore：Sub-Category 的"另有 N 个" ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const report = groupYearOverYear(
    ds, ds.columns.indexOf('Sub-Category'), ds.columns.indexOf('Sales'), findMonthIndex(ds),
  )
  const html = render(report)
  ok('渲染出来了', html !== '', '')
  ok('维度是 Sub-Category', html.includes('Sub-Category'), '')
  ok('只列 3 组', report?.points.length === 3, String(report?.points.length))
  ok('拖累项有 5 个（没被 limit 截掉）', report?.laggards.length === 5, String(report?.laggards.length))
  ok('**说明了另有 4 个**', html.includes('另有 4 个组也落后整体'),
    html.replace(/<[^>]+>/g, '|').slice(-200))
  ok('行数都不少于 3（不标注样本少）', !html.includes('样本少'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
