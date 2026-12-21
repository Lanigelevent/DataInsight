/* 分组同比：整体在涨，但哪个组在跌？
 *
 * 补的是 UI 上的断线：分组对比卡给全期合计（答不了「这个组最近怎么样」），
 * 同比块给整体同比（答不了「是谁拖累的」）。两问的答案拼起来才指向动作——
 * superstore 2018-12 整体同比 −13.6%，实际是 Corporate −42.3% 拖的，
 * Consumer 与 Home Office 都在涨。不拆开看就会去查整体。
 *
 * 测试重点在四条纪律：
 *   ① **按月份字符串对齐**，不按数组位置（缺月的组按位置取会拿到错的月份）
 *   ② **「拖累」是相对的**：判据是落后整体 ≥5pp，不是同比为负
 *   ③ **行数跟着结果出去**：不偷偷过滤，让读的人自己判断
 *   ④ **与 yearOverYear 同一个整体**：日期列、精度、期间三样都对得上
 */
import fs from 'node:fs'

import { findMonthIndex, groupYearOverYear, LAGGARD_GAP, MIN_ROWS_FOR_CHANGE } from '@/shared/lib/group-yoy'
import { yearOverYear } from '@/shared/lib/yoy'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/** 用 CSV 造数据集：列的推断交给工程自己的 inferTypes，与导入路径一致 */
function datasetOf(csv: string): Dataset {
  const t = parseDelimited(csv)
  return {
    id: 'p', name: 'p.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
}

say('== ① 按月份字符串对齐，不按数组位置 ==')
{
  // C 只有 2017-12 与 2018-12 两期，中间全缺。
  // 按数组位置取「去年同期」（months[length-13]）会越界，或退化成
  // months[0] 之前的值；按月份回推 12 个月查 Map 才是 2017-12 的 20。
  const ds = datasetOf(
    '组,日期,值\n' +
    'C,2017-12,20\n' +
    'C,2018-12,200\n' +
    'D,2017-06,10\n' +
    'D,2017-12,20\n' +
    'D,2018-12,300\n',
  )
  const r = groupYearOverYear(ds, 0, 2, 1)
  ok('取到了最近一期与去年同期', r?.period === '2018-12' && r?.previousPeriod === '2017-12',
    `${r?.period} / ${r?.previousPeriod}`)
  const c = r?.points.find((p) => p.label === 'C')
  ok('C 的去年同期是 2017-12 的 20（不是数组里的别的月）', c?.previous === 20, String(c?.previous))
  ok('C 同比 +900%', c?.change === 9, String(c?.change))
  // D 有三期，按位置取会落到 2017-06 的 10（+2900%），按月份取是 20（+1400%）
  const d = r?.points.find((p) => p.label === 'D')
  ok('D 的去年同期也是 20（缺月不影响对齐）', d?.previous === 20, String(d?.previous))
  ok('D 同比 +1400%', d?.change === 14, String(d?.change))
}

say('\n== ② 只有一期的组进不来（不造「从 0 增长」）==')
{
  const ds = datasetOf(
    '组,日期,值\n' +
    '老组,2017-12,100\n' +
    '老组,2018-12,200\n' +
    '新组,2018-12,999\n',
  )
  const r = groupYearOverYear(ds, 0, 2, 1)
  ok('老组在', r?.points.some((p) => p.label === '老组') === true, '')
  ok('**新组不在**（没有去年同期就不可比）', r?.points.some((p) => p.label === '新组') === false,
    r?.points.map((p) => p.label).join(','))
  // 但**整体是全量口径**：新组那 999 仍计入整体（200 + 999 = 1199 vs 100）。
  // 这不是不一致——「整体」回答的是这份数据整体如何，「列出的组」只是其中
  // 可比的那几个。把新组从整体里剔掉才是造假（那会让整体对不上别的卡片）。
  ok('整体按全量算（含只有一期的新组）', r?.overall === 10.99, String(r?.overall))
}

say('\n== ③ 「拖累」是相对的，不是同比为负 ==')
{
  // 整体 −20%；X −8%（强于整体，不是拖累）、Y −30%（落后 10pp，是拖累）
  // **每组每期 3 行**：本组验的是「拖累是相对的」，与行数门槛是两件事。
  // 第一版每组 1 行，撞上 MIN_ROWS_FOR_CHANGE 后 laggards 直接清空——
  // 测的就不是"相对量"而是"门槛"了。每行同值 ×3：总量翻倍关系不变、同比不变。
  const ds = datasetOf(
    '组,日期,值\n' +
    'X,2017-12,100\nX,2017-12,100\nX,2017-12,100\nX,2018-12,92\nX,2018-12,92\nX,2018-12,92\n' +
    'Y,2017-12,100\nY,2017-12,100\nY,2017-12,100\nY,2018-12,70\nY,2018-12,70\nY,2018-12,70\n' +
    'Z,2017-12,300\nZ,2017-12,300\nZ,2017-12,300\nZ,2018-12,238\nZ,2018-12,238\nZ,2018-12,238\n',
  )
  const r = groupYearOverYear(ds, 0, 2, 1)
  ok('整体 −20%', r?.overall === -0.2, String(r?.overall))
  ok('X 同比 −8%', r?.points.find((p) => p.label === 'X')?.change === -0.08, '')
  ok('**X 不是拖累**（它强于整体）', r?.laggards.includes('X') === false, r?.laggards.join(','))
  ok('Y 是拖累（落后整体 10pp）', r?.laggards.includes('Y') === true, r?.laggards.join(','))
  ok('Z 恰好持平整体，不是拖累', r?.laggards.includes('Z') === false, r?.laggards.join(','))
  ok('阈值就是 5 个百分点', LAGGARD_GAP === 0.05, String(LAGGARD_GAP))
}

say('\n== ④ 行数跟着结果出去（不过滤，让读的人自己判断）==')
{
  // 稀组在最近一期只有 1 行，稠组有 3 行。两者都进 points，行数不同
  const ds = datasetOf(
    '组,日期,值\n' +
    '稠,2017-12,100\n稠,2018-12,60\n稠,2018-12,30\n稠,2018-12,10\n' +
    '稀,2017-12,100\n稀,2018-12,900\n',
  )
  const r = groupYearOverYear(ds, 0, 2, 1)
  const thin = r?.points.find((p) => p.label === '稀')
  const thick = r?.points.find((p) => p.label === '稠')
  ok('稀组在（没被偷偷过滤掉）', thin !== undefined, '')
  ok('稀组行数是 1', thin?.rows === 1, String(thin?.rows))
  ok('稠组行数是 3', thick?.rows === 3, String(thick?.rows))
  // 稀组同比 +800%，数字很大但只有一行——行数就是让人起疑的线索
  ok('稀组同比照算', thin?.change === 8, String(thin?.change))
}

say('\n== ⑤ 与 yearOverYear 是同一个整体 ==')
{
  // 一致性是硬要求：页面上两个数挨着显示，对不上就没有任何线索解释。
  // **每期必须 ≥20 行**：yoy.ts 有 MIN_ROWS 门槛（行数太少不算同比），
  // 第一版只写了 6 行，yoy.ts 的 change 是 undefined，这条断言直接空跑。
  // 门槛差异本身在 ⑤b 单独钉住。
  const rows: string[] = ['组,日期,值']
  for (const [label, cur] of [['A', 140], ['B', 160], ['C', 300]] as [string, number][]) {
    for (let i = 0; i < 20; i += 1) rows.push(`${label},2017-12,${label === 'C' ? 300 : 100}`)
    for (let i = 0; i < 20; i += 1) rows.push(`${label},2018-12,${cur}`)
  }
  const ds = datasetOf(rows.join('\n'))
  const y = yearOverYear(ds)
  const g = groupYearOverYear(ds, 0, 2, 1)
  ok('期间一致', y?.points[y.points.length - 1]?.month === g?.period,
    `${y?.points[y.points.length - 1]?.month} / ${g?.period}`)
  ok('**整体同比一致**（同一精度）', y?.points[y.points.length - 1]?.change === g?.overall,
    `${y?.points[y.points.length - 1]?.change} / ${g?.overall}`)
  ok('整体都是 +20%', g?.overall === 0.2, String(g?.overall))
  ok('指标名一致', y?.metric === g?.metric, `${y?.metric} / ${g?.metric}`)
}

say('\n== ⑤b 行数门槛的差异是**被声明**的，不是意外 ==')
{
  // yoy.ts 有 MIN_ROWS = 20：整体行数太少时它**不给** change。
  // group-yoy 用更低的门槛 MIN_ROWS_FOR_CHANGE = 3——分组的行数天生是整体的
  // 子集，套 20 会把大多数分组挡掉；而这里判「拖累」用的是
  // **落后整体 5 个百分点**这个相对量，不是绝对同比，抗噪方式不同。
  //
  // **两条渠道，别混为一谈**（2026-10-23 审查修）：
  //  · points[] 全给，含 rows 字段——少行数的线索交给读者，不藏结果（见 ④ 组）
  //  · laggards 是**结论**，排除 rows < 3 的组——结论不能建立在 1 行样本上
  // 原实现把 MIN_ROWS_FOR_CHANGE 声明了却从没用过，于是出现自相矛盾的一句话：
  // 同一行上面标「Langley（1 行，样本少）」，下面的结论句却说「拖累整体的是「Langley」」。
  // 实测复现见 ⑤c 组。
  const ds = datasetOf(
    '组,日期,值\n' +
    'A,2017-12,100\nA,2018-12,140\n' +
    'B,2017-12,100\nB,2018-12,160\n',
  )
  const y = yearOverYear(ds)
  const g = groupYearOverYear(ds, 0, 2, 1)
  ok('行数少时 yoy.ts 不给 change', y?.points[y.points.length - 1]?.change === undefined,
    String(y?.points[y.points.length - 1]?.change))
  ok('行数少时 group-yoy 照给', g?.overall === 0.5, String(g?.overall))
  ok('但行数摆在 points 里', g?.points.every((p) => p.rows === 1), g?.points.map((p) => String(p.rows)).join(','))
}

say('\n== ⑤c 薄组不进「拖累项」，但仍在 points 里（不藏结果） ==')
{
  // 这个组合是审查时在真实样本上撞到的：salary.csv 的 Langley 最近一期只有
  // 1 行，算出 −5.0% 就进了拖累项。修复后它留在 points（带 rows=1，UI 标"样本少"），
  // 但不再进 laggards。
  const ds = datasetOf(
    '组,日期,值\n' +
    // 厚组：两期各 3 行，同比 +10%
    '厚,2017-12,100\n厚,2017-12,100\n厚,2017-12,100\n' +
    '厚,2018-12,110\n厚,2018-12,110\n厚,2018-12,110\n' +
    // 薄组：两期各 1 行，同比 −50%（远低于整体，本该是最强拖累）
    '薄,2017-12,1000\n薄,2018-12,500\n',
  )
  const r = groupYearOverYear(ds, 0, 2, 1)
  const thin = r?.points.find((p) => p.label === '薄')
  const thick = r?.points.find((p) => p.label === '厚')
  ok('**薄组仍在 points 里**（没被藏掉）', thin !== undefined, '')
  ok('薄组的同比照算（信息不删）', thin?.change === -0.5, String(thin?.change))
  ok('薄组行数是 1', thin?.rows === 1, String(thin?.rows))
  ok('**薄组不进「拖累项」**（结论不建立在 1 行上）',
    r?.laggards.includes('薄') === false, r?.laggards.join(','))
  ok('厚组照常参与判定（不是一刀切排除）',
    thick?.rows === 3 && thick !== undefined, String(thick?.rows))
  ok('门槛就是 3', MIN_ROWS_FOR_CHANGE === 3, String(MIN_ROWS_FOR_CHANGE))
}

say('\n== ⑥ limit 只截展示，不截「拖累」统计 ==')
{
  // 5 个组，limit=3。laggards 仍要算全部 5 个——
  // 否则 UI 上会说「列出的 3 组都强于整体」，而实际有两个没列出的组在拖累
  // 三个大组同比 +10%（强于整体），两个小组同比 −80%。
  // 第一版把大组也写成「恰好 −5.7pp」，于是它们全成了 laggard，
  // 「未列出的拖累项」这一条就没验到东西
  // **每组每期 3 行**（不是 1 行）。第一版每组只给 1 行，撞上了
  // MIN_ROWS_FOR_CHANGE 那条独立规则——本组要验的是"limit 只截展示"，
  // 却因为行数不足把 laggards 清空了，测的其实是另一件事。
  // 每行放同一个值 ×3：总量翻三倍、所有比例与同比不变，只有行数变了。
  const rows: string[] = ['组,日期,值']
  for (const [label, prev] of [['大1', 900], ['大2', 800], ['大3', 700], ['小4', 100], ['小5', 90]] as [string, number][]) {
    const cur = label === '小4' || label === '小5' ? prev / 5 : prev * 1.1
    for (let i = 0; i < 3; i += 1) {
      rows.push(`${label},2017-12,${prev}`)
      rows.push(`${label},2018-12,${cur}`)
    }
  }
  const r = groupYearOverYear(datasetOf(rows.join('\n')), 0, 2, 1, 3)
  ok('只列 3 组', r?.points.length === 3, String(r?.points.length))
  ok('按最近一期体量排（大1 在前）', r?.points[0].label === '大1', r?.points.map((p) => p.label).join(','))
  ok('**没列出的拖累项也算进来了**', r?.laggards.includes('小4') && r?.laggards.includes('小5'),
    r?.laggards.join(','))
}

say('\n== ⑦ 不可比 / 缺列时返回 undefined（调用方据此不渲染）==')
{
  const noDate = datasetOf('组,值\nA,1\nB,2\n')
  ok('没有日期列', groupYearOverYear(noDate, 0, 1, -1) === undefined, '')
  const oneMonth = datasetOf('组,日期,值\nA,2018-12,1\nB,2018-12,2\n')
  ok('只有一个月（没有去年同期）', groupYearOverYear(oneMonth, 0, 2, 1) === undefined, '')
  const zeroPrev = datasetOf('组,日期,值\nA,2017-12,0\nA,2018-12,5\nB,2017-12,0\nB,2018-12,5\n')
  ok('去年同期全体为 0（同比无定义）', groupYearOverYear(zeroPrev, 0, 2, 1) === undefined, '')
  const bad = datasetOf('组,日期,值\nA,2017-12,1\nA,2018-12,2\n')
  ok('分组列越界', groupYearOverYear(bad, 99, 2, 1) === undefined, '')
  ok('数值列越界', groupYearOverYear(bad, 0, 99, 1) === undefined, '')
  ok('日期列越界', groupYearOverYear(bad, 0, 2, 99) === undefined, '')
}

say('\n== ⑧ 占比是「最近一期占全体」，不是全期占比 ==')
{
  const ds = datasetOf(
    '组,日期,值\n' +
    'A,2017-12,1000\nA,2018-12,50\n' +
    'B,2017-12,10\nB,2018-12,950\n',
  )
  const r = groupYearOverYear(ds, 0, 2, 1)
  ok('A 占最近一期的 5%', r?.points.find((p) => p.label === 'A')?.share === 0.05,
    String(r?.points.find((p) => p.label === 'A')?.share))
  ok('B 占 95%', r?.points.find((p) => p.label === 'B')?.share === 0.95,
    String(r?.points.find((p) => p.label === 'B')?.share))
  ok('两者相加为 1', (r?.points.reduce((s, p) => s + p.share, 0) ?? 0) === 1, '')
}

say('\n== ⑨ 真实样本 superstore：拖累项是哪个组 ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const r = groupYearOverYear(
    ds, ds.columns.indexOf('Segment'), ds.columns.indexOf('Sales'), findMonthIndex(ds),
  )
  ok('期间是 2018-12', r?.period === '2018-12', r?.period)
  ok('整体同比 −13.6%', r?.overall === -0.14, String(r?.overall))
  ok('拖累项只有 Corporate', r?.laggards.length === 1 && r?.laggards[0] === 'Corporate', r?.laggards.join(','))
  ok('Consumer 与 Home Office 都在涨（不是全面下滑）',
    (r?.points.find((p) => p.label === 'Consumer')?.change ?? 0) > 0 &&
    (r?.points.find((p) => p.label === 'Home Office')?.change ?? 0) > 0, '')
  ok('Corporate 同比 −42.3%', r?.points.find((p) => p.label === 'Corporate')?.change === -0.42,
    String(r?.points.find((p) => p.label === 'Corporate')?.change))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
