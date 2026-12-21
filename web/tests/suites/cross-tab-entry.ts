/* 维度交叉 + 行均：哪个格子大，和哪个格子"每一行更值钱"，不是同一件事
 *
 * 补的是第八个断线。`crossTabulate` 早算好了两个维度的交叉格子并接进了 brief
 * （生成报告时模型看得见），注释把理由写得很清楚：两个维度各自分组只能讲
 * 单维度的结论，而"哪个区域卖得多"和"哪个区域卖得好"往往不是同一批格子。
 * App 里却只有单维度的分组对比卡——看不到"哪个格子既大又划算"，
 * 更看不到**这两个答案是不是同一批格子**。
 *
 * 测试重点：
 *   ① **叫"行均"，不叫"客单价"**——count 是行数，不是订单数也不是客户数
 *   ② 「行数最多」与「行均最高」的对比必须说出来；**是同一个时也要说**
 *   ③ 行均最高的格子要过行数门槛（否则一个 1 行的格子永远第一）
 *   ④ 一条格子都没有 → undefined（调用方据此不渲染）
 */
import fs from 'node:fs'

import { crossTabulateWithYield, MIN_ROWS_FOR_YIELD, pickSecondDimension } from '@/shared/lib/cross-tab'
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

say('== ① 行均 = 格子合计 ÷ 格子行数 ==')
{
  // 甲×X：3 行合计 300（行均 100）；甲×Y：1 行合计 900（行均 900）
  const ds = datasetOf(
    '甲,乙,值\n' +
    'X,A,100\nX,A,100\nX,A,100\n' +
    'Y,B,900\n',
  )
  const r = crossTabulateWithYield(ds, 0, 1, 2)
  ok('取到了报告', r !== undefined, '')
  ok('两列名带出去', r?.aColumn === '甲' && r?.bColumn === '乙', `${r?.aColumn} / ${r?.bColumn}`)
  ok('指标名带出去', r?.metric === '值', r?.metric)
  const xy = r?.cells.find((c) => c.a === 'X' && c.b === 'A')
  ok('X×A 行均 100', xy?.yield === 100, String(xy?.yield))
  ok('X×A 行数是 3', xy?.count === 3, String(xy?.count))
  // 按行数排：X×A（3 行）在 Y×B（1 行）之前
  ok('**按行数排**（不是按合计）', r?.cells[0].a === 'X', r?.cells.map((c) => `${c.a}×${c.b}`).join(','))
  ok('全体行均 300（1200 ÷ 4 行）', r?.baseline === 300, String(r?.baseline))
  ok('统计行数是 4', r?.rows === 4, String(r?.rows))
}

say('\n== ② 行数最多的格子 ≠ 行均最高的格子 ==')
{
  // 薄利多销 vs 少量大单：这是本模块存在的理由。
  // **两边都要 ≥5 行**——第一版给"大单"只 1 行，它被 MIN_ROWS_FOR_YIELD
  // 挡在"行均最高"之外，于是断言红的原因是数据不合纪律，不是实现错了
  const rows: string[] = ['甲,乙,值']
  for (let i = 0; i < 10; i += 1) rows.push('薄利,A,10')   // 10 行合计 100，行均 10
  for (let i = 0; i < 5; i += 1) rows.push('大单,B,100')   // 5 行合计 500，行均 100
  const r = crossTabulateWithYield(datasetOf(rows.join('\n')), 0, 1, 2)
  ok('行数最多的是薄利×A（10 行）', r?.busiest?.a === '薄利', r?.busiest?.a)
  ok('**行均最高的是大单×B**（5 行也够门槛）', r?.bestYield?.a === '大单', r?.bestYield?.a)
  ok('两者确实不是同一个格子', r?.busiest?.a !== r?.bestYield?.a, '')
  ok('薄利行均 10', r?.cells.find((c) => c.a === '薄利')?.yield === 10, '')
  ok('大单行均 100', r?.cells.find((c) => c.a === '大单')?.yield === 100, '')
}

say('\n== ③ 行均最高要过行数门槛（噪声不是洞察）==')
{
  // 一个 1 行的格子合计 9999：不过门槛的话它永远是"行均最高"
  const ds = datasetOf(
    '甲,乙,值\n' +
    '稳,A,100\n稳,A,100\n稳,A,100\n稳,A,100\n稳,A,100\n稳,A,100\n' +  // 6 行，行均 100
    '噪,B,9999\n',                                                      // 1 行，行均 9999
  )
  const r = crossTabulateWithYield(ds, 0, 1, 2)
  ok('门槛是 5 行', MIN_ROWS_FOR_YIELD === 5, String(MIN_ROWS_FOR_YIELD))
  ok('**行均最高不是那个 1 行的格子**', r?.bestYield?.a === '稳', r?.bestYield?.a)
  // 但它仍出现在格子里（按行数排时它在就列）——不隐瞒存在
  ok('1 行的格子仍在列表里（不隐瞒）', r?.cells.some((c) => c.a === '噪') === true,
    r?.cells.map((c) => c.a).join(','))
  ok('行数最多的仍是稳×A', r?.busiest?.a === '稳', r?.busiest?.a)
}

say('\n== ④ 一条格子都没有 → undefined ==')
{
  const noNum = datasetOf('甲,乙,备注\nX,A,晴\nY,B,雨\n')
  ok('没有数值列 → undefined', crossTabulateWithYield(noNum, 0, 1, 2) === undefined, '')
  const bad = datasetOf('甲,乙,值\nX,A,1\n')
  ok('第一列越界', crossTabulateWithYield(bad, 99, 1, 2) === undefined, '')
  ok('两维不能同一列', crossTabulateWithYield(bad, 0, 0, 2) === undefined, '')
  ok('维度不能与指标同列', crossTabulateWithYield(bad, 0, 1, 0) === undefined, '')
  ok('空表 → undefined', crossTabulateWithYield(datasetOf('甲,乙,值\n'), 0, 1, 2) === undefined, '')
}

say('\n== ⑤ topN 只截展示 ==')
{
  const rows: string[] = ['甲,乙,值']
  for (let i = 0; i < 10; i += 1) {
    for (let j = 0; j < 10 - i; j += 1) rows.push(`G${i},H${i},${100 - i}`)
  }
  const r = crossTabulateWithYield(datasetOf(rows.join('\n')), 0, 1, 2, 3)
  ok('只列 3 个格子', r?.cells.length === 3, String(r?.cells.length))
  ok('默认是 6 个', crossTabulateWithYield(datasetOf(rows.join('\n')), 0, 1, 2)?.cells.length === 6,
    String(crossTabulateWithYield(datasetOf(rows.join('\n')), 0, 1, 2)?.cells.length))
}

say('\n== ⑥ 第二维度的挑选 ==')
{
  // 主分组列 Segment；Region 基数 4、Category 基数 3、Sub-Category 基数 17
  const ds = datasetOf(
    '分组,Region,Category,Sub,值\n' +
    'C,东,A,子1,10\nC,东,A,子2,10\nH,西,B,子3,10\nH,西,B,子4,10\nO,东,C,子5,10\nO,东,C,子6,10\n',
  )
  ok('跳过主分组列自己', pickSecondDimension(ds, 0) === 1, String(pickSecondDimension(ds, 0)))
  ok('基数 1 的列不当维度',
    pickSecondDimension(datasetOf('甲,乙,值\nX,同,1\nX,同,1\nY,同,1\n'), 0) === -1,
    String(pickSecondDimension(datasetOf('甲,乙,值\nX,同,1\nX,同,1\nY,同,1\n'), 0)))
  // 基数超上限（唯一值列，像自增 ID）：第一版只给了 3 个不同值，
  // 落在 [2,24] 区间内于是被选中，断言红的原因是数据没造够
  const wide: string[] = ['甲,乙,值']
  for (let i = 0; i < 30; i += 1) wide.push(`X,v${i},1`)
  ok('基数超上限（30 个唯一值）不当维度',
    pickSecondDimension(datasetOf(wide.join('\n')), 0) === -1,
    String(pickSecondDimension(datasetOf(wide.join('\n')), 0)))
  ok('没有可用列时返回 -1', pickSecondDimension(datasetOf('甲,值\nX,1\nY,2\n'), 0) === -1, '')
}

say('\n== ⑦ 真实样本 superstore：Region × Segment ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const r = crossTabulateWithYield(ds, ds.columns.indexOf('Region'), ds.columns.indexOf('Segment'), ds.columns.indexOf('Sales'))
  ok('取到了报告', r !== undefined, '')
  ok('第一维是 Region', r?.aColumn === 'Region', r?.aColumn)
  ok('第二维是 Segment', r?.bColumn === 'Segment', r?.bColumn)
  ok('指标是 Sales', r?.metric === 'Sales', r?.metric)
  ok('按行数排，第一格是 West × Consumer', r?.cells[0].a === 'West' && r?.cells[0].b === 'Consumer',
    r?.cells[0] && `${r.cells[0].a} × ${r.cells[0].b}`)
  ok('每个格子都带行数与行均',
    r?.cells.every((c) => c.count > 0 && Number.isFinite(c.yield)) === true, '')
  ok('全体行均是 Sales ÷ 9994', r?.baseline !== undefined && r?.baseline > 0, String(r?.baseline))
  ok('统计行数 9994', r?.rows === 9994, String(r?.rows))
  ok('行数最多与行均最高都给出来了', r?.busiest !== undefined && r?.bestYield !== undefined, '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
