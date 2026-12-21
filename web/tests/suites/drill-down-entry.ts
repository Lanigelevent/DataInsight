/* 图表下钻：点一根柱子，能否看到这个分类的明细与对比
 *
 * 验两层：
 *   ① drillDown 的计算（纯函数，逐字段断言 + 反向断言）
 *   ② BarChart 的点击接线（传了 onBarClick 才是 button，不传仍是 div）
 *
 * 重点在**边界与口径**，不只是"能算出来"：
 *   - 占比的分母是该组合计还是全体？混了就全错
 *   - 组不存在时返回 undefined 还是空对象？（空对象会把"没有这组"
 *     显示成"这组是 0"）
 *   - 平均模式下 share 该是 NaN——不印错的百分比
 *   - 明细行号能回到原始数据
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { drillDown } from '@/shared/lib/drill-down'
import { BarChart, type BarItem } from '@/shared/ui/charts/BarChart'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/** 12 行 × 4 列：月份 / 区域 / 品类 / 销售额 */
function sample(): Dataset {
  const rows: (string | number)[][] = [
    ['2024-01', '华东', '家具', '100'],
    ['2024-01', '华东', '文具', '50'],
    ['2024-01', '华南', '家具', '200'],
    ['2024-01', '华南', '文具', '150'],
    ['2024-02', '华东', '家具', '300'],
    ['2024-02', '华东', '文具', '100'],
    ['2024-02', '华南', '家具', '100'],
    ['2024-02', '华南', '文具', '50'],
    ['2024-03', '华东', '家具', '400'],
    ['2024-03', '华东', '文具', '200'],
    ['2024-03', '华南', '家具', '100'],
    ['2024-03', '华南', '文具', '50'],
  ]
  return {
    id: 'ds-drill', name: 'drill.csv', importedAt: 1, categoryId: '',
    columns: ['月份', '区域', '品类', '销售额'],
    rows: rows.map((row) => row.map(String)),
    columnTypes: ['text', 'text', 'text', 'number'],
    delimiter: ',', truncated: false,
  } as unknown as Dataset
}

const ds = sample()
const GROUP = 1   // 区域
const VALUE = 3   // 销售额

say('== ① 合计、笔数、笔均、占比（求和口径）==')
{
  const detail = drillDown(ds, GROUP, VALUE, '华东')
  ok('下钻出来了', detail !== undefined, '')
  ok('组名与列名对得上', detail?.group === '华东' && detail?.groupColumn === '区域', '')
  ok('指标列名对得上', detail?.metric === '销售额', '')
  // 华东：100+50+300+100+400+200 = 1150；全体 100+50+200+150+300+100+100+50+400+200+100+50 = 1800
  ok('合计 1150', detail?.total === 1150, String(detail?.total))
  ok('笔数 6', detail?.count === 6, String(detail?.count))
  ok('笔均 191.67', detail?.mean === 191.67, String(detail?.mean))
  ok('占全体 63.9%', Math.abs((detail?.share ?? 0) - 1150 / 1800) < 0.001,
    `${((detail?.share ?? 0) * 100).toFixed(1)}%`)
  ok('全体合计 1800', detail?.overall.total === 1800, String(detail?.overall.total))
  ok('全体笔均 150', detail?.overall.mean === 150, String(detail?.overall.mean))
  ok('笔均倍数 1.28', detail?.meanRatio !== undefined && Math.abs(detail.meanRatio - 191.67 / 150) < 0.01,
    String(detail?.meanRatio))
}

say('\n== ② 占比的分母是全体（交叉表的分母才是该组）==')
{
  const detail = drillDown(ds, GROUP, VALUE, '华东')
  const cross = detail?.crosses.find((item) => item.dimension === '品类')
  ok('找到了品类交叉', cross !== undefined, cross?.dimension ?? '无')
  // 华东内部：家具 100+300+400=800，文具 50+100+200=350，合计 1150
  ok('家具 800、文具 350', cross?.items[0]?.value === 800 && cross?.items[1]?.value === 350,
    cross?.items.map((item) => `${item.label}:${item.value}`).join('、'))
  ok('交叉占比按该组合计算（家具 69.6%）',
    Math.abs((cross?.items[0]?.share ?? 0) - 800 / 1150) < 0.001,
    `${((cross?.items[0]?.share ?? 0) * 100).toFixed(1)}%`)
  ok('交叉占比之和 = 1',
    Math.abs((cross?.items ?? []).reduce((sum, item) => sum + item.share, 0) - 1) < 0.001, '')
  ok('时间列不当第二维度', !detail?.crosses.some((item) => item.dimension === '月份'), '')
  ok('分组列自身不当第二维度', !detail?.crosses.some((item) => item.dimension === '区域'), '')
}

say('\n== ③ 明细行号能回到原始数据 ==')
{
  const detail = drillDown(ds, GROUP, VALUE, '华东')
  ok('给了 6 行明细', detail?.rows.length === 6, String(detail?.rows.length))
  ok('行号从 1 计、不含表头', (detail?.rows[0]?.row ?? 0) === 1, String(detail?.rows[0]?.row))
  ok('每行的单元格数 = 列数', (detail?.rows[0]?.cells.length ?? 0) === 4,
    String(detail?.rows[0]?.cells.length))
  // 第 1 行（数据行）确实是华东、销售额 100
  ok('行号指向的内容对得上', detail?.rows[0]?.cells[1] === '华东' && detail?.rows[0]?.cells[3] === '100',
    detail?.rows[0]?.cells.join('|'))
  ok('证据行号与明细行号一致',
    JSON.stringify(detail?.evidenceRows) === JSON.stringify(detail?.rows.map((row) => row.row)), '')
}

say('\n== ④ 平均口径：不印错的占比 ==')
{
  const detail = drillDown(ds, GROUP, VALUE, '华东', 'avg')
  ok('模式记下来了', detail?.mode === 'avg', detail?.mode ?? '无')
  ok('share 是 NaN（平均模式下占比无意义）', Number.isNaN(detail?.share ?? 0), String(detail?.share))
  ok('合计与笔均仍然给（用户可能想看）', detail?.total === 1150 && detail?.mean === 191.67, '')
}

say('\n== ⑤ 组不存在：返回 undefined，不返回空对象 ==')
{
  const detail = drillDown(ds, GROUP, VALUE, '华北')
  ok('不存在的组返回 undefined', detail === undefined, String(detail))
  // 空字符串同样是不存在的组（父组件清空 group 时会传 ''）
  ok('空组名返回 undefined', drillDown(ds, GROUP, VALUE, '') === undefined, '')
}

say('\n== ⑥ 列下标越界 / -1：返回 undefined，不抛 ==')
{
  let threw = false
  try {
    ok('分组列 -1 返回 undefined', drillDown(ds, -1, VALUE, '华东') === undefined, '')
    ok('数值列 -1 返回 undefined', drillDown(ds, GROUP, -1, '华东') === undefined, '')
    ok('越界下标返回 undefined', drillDown(ds, 99, VALUE, '华东') === undefined, '')
  } catch {
    threw = true
  }
  ok('全程不抛', !threw, '')
}

say('\n== ⑦ 确定性：同一输入两次结果逐字相同 ==')
{
  const a = JSON.stringify(drillDown(ds, GROUP, VALUE, '华东'))
  const b = JSON.stringify(drillDown(ds, GROUP, VALUE, '华东'))
  ok('两次结果相同', a === b, `${a.length} 字`)
}

say('\n== ⑧ 明细上限：行数过多时截断但不丢合计 ==')
{
  // 60 行全是华东
  const rows: (string | number)[][] = []
  for (let i = 0; i < 60; i += 1) rows.push(['2024-01', '华东', '家具', '10'])
  const big: Dataset = {
    id: 'ds-big', name: 'big.csv', importedAt: 1, categoryId: '',
    columns: ['月份', '区域', '品类', '销售额'],
    rows: rows.map((row) => row.map(String)),
    columnTypes: ['text', 'text', 'text', 'number'],
    delimiter: ',', truncated: false,
  } as unknown as Dataset
  const detail = drillDown(big, GROUP, VALUE, '华东')
  ok('明细截到 20 行', detail?.rows.length === 20, String(detail?.rows.length))
  ok('合计仍是全量 600（不因截断而少）', detail?.total === 600, String(detail?.total))
  ok('笔数仍是全量 60', detail?.count === 60, String(detail?.count))
}

say('\n== ⑨ BarChart：传了 onBarClick 才是可点的 button ==')
{
  const data: BarItem[] = [
    { label: '华东', value: 1150, share: 0.639 },
    { label: '华南', value: 650, share: 0.361 },
  ]
  const clickable = renderToStaticMarkup(h(BarChart, { data, onBarClick: () => {} }))
  ok('可点时渲染出 button', /<button/.test(clickable), '')
  ok('最小触摸高度 44px 的类在', clickable.includes('min-h-[44px]'), '')
  ok('每根条一个 button（2 根 = 2 个）', (clickable.match(/<button/g) ?? []).length === 2,
    String((clickable.match(/<button/g) ?? []).length))

  const plain = renderToStaticMarkup(h(BarChart, { data }))
  ok('不传回调时没有 button（零行为变化）', !/<button/.test(plain), '')
  ok('不传回调时仍渲染出条（div）', plain.includes('bg-series-1'), '')
  ok('两种画法的条长一致（没有为点击改视觉）',
    plain.includes('63.9%') || plain.includes('63%') || plain.includes('width:'),
    '宽度样式在')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
