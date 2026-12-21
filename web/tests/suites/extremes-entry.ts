/* 极值定位的口径优先级：全量定位 > 现场算 > **宁可没有**
 *
 * 为什么必须有这一层：`computeExtremes` 早就把「哪个对象、哪一期、第几行」
 * 算好了，但它只接进 brief。用户在 App 里看到的是「第 2698 行 22638」——
 * 定位了却没告诉他是哪一笔。
 *
 * 真正要守住的是第三条：**截断了又没有全量定位时返回 undefined**。
 * 拿截断后剩下的行去定位，会指向一个不是真正极值的行，与列统计里的全量
 * 最大值直接矛盾。用户看到「最大 22638」却在自己导入的表里找不到那一行，
 * 会以为 App 在编——自相矛盾比没有信息更糟。
 */
import fs from 'node:fs'

import { resolveExtremes } from '@/shared/lib/extremes'
import { parseDelimited, inferTypes } from '@/shared/lib/csv'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

function datasetOf(csv: string, patch: Partial<Dataset> = {}): Dataset {
  const t = parseDelimited(csv)
  return {
    id: 'p', name: 'p.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
    ...patch,
  } as unknown as Dataset
}

const SIX = '组,日期,值\nA,2018-01,10\nA,2018-02,90\nB,2018-01,30\nB,2018-02,20\n'

say('== ① 未截断 → 现场算 ==')
{
  const r = resolveExtremes(datasetOf(SIX), 0, 1)
  ok('取到了定位', r !== undefined, '')
  ok('来源是现场算', r?.source === 'live', r?.source)
  ok('口径行数 = 全部行', r?.scopeRows === 4, String(r?.scopeRows))
  ok('源行数同口径', r?.sourceRows === 4, String(r?.sourceRows))
  ok('定位到了最大值所在行', r?.pairs[0].max?.row === 2, String(r?.pairs[0].max?.row))
  ok('带上了对象名', r?.pairs[0].max?.group === 'A', r?.pairs[0].max?.group)
  ok('带上了日期原文', r?.pairs[0].max?.date === '2018-02', r?.pairs[0].max?.date)
}

say('\n== ② 截断 + 有全量定位 → 用全量的 ==')
{
  // 现场只剩 2 行（最大值 90 那一行已经丢了），全量定位说最大在源文件第 7 行
  const ds = datasetOf('组,日期,值\nA,2018-01,10\n', {
    sourceRows: 500,
    fullStats: {
      totalRows: 500, validRows: 480,
      extremes: [{ column: '值', max: { value: 90, row: 7, group: 'A', date: '2018-02' }, min: { value: 3, row: 12, group: 'B' } }],
    },
  } as unknown as Partial<Dataset>)
  const r = resolveExtremes(ds, 0, 1)
  ok('取到了定位', r !== undefined, '')
  ok('来源是全量', r?.source === 'full', r?.source)
  ok('**用的是全量那一行**（不是现场剩下的 10）', r?.pairs[0].max?.value === 90, String(r?.pairs[0].max?.value))
  ok('口径行数是全量有效行', r?.scopeRows === 480, String(r?.scopeRows))
  ok('源行数是 500（UI 要提示被截断）', r?.sourceRows === 500, String(r?.sourceRows))
}

say('\n== ③ 截断 + 没有全量定位 → **什么都不给** ==')
{
  // 这一条是本轮的理由：现场剩下的行里最大值是 90，而源文件里真正的最大值
  // 可能在已经被丢掉的行中。给出 90 就是给一个错答案，还与列统计矛盾。
  const ds = datasetOf('组,日期,值\nA,2018-01,10\nA,2018-02,90\n', { sourceRows: 500 })
  ok('返回 undefined', resolveExtremes(ds, 0, 1) === undefined, '')
  // sourceRows 恰好等于剩余行数 = 没截断，仍可现场算
  const notTruncated = datasetOf(SIX, { sourceRows: 4 })
  ok('sourceRows 等于剩余行数时不算截断', resolveExtremes(notTruncated, 0, 1)?.source === 'live', '')
  // 没有 sourceRows 字段（老数据）也不当截断
  ok('没有 sourceRows 字段时不猜', resolveExtremes(datasetOf(SIX), 0, 1)?.source === 'live', '')
}

say('\n== ④ 全量定位是空数组时不算"有" ==')
{
  const ds = datasetOf(SIX, {
    sourceRows: 500,
    fullStats: { totalRows: 500, validRows: 480, extremes: [] },
  } as unknown as Partial<Dataset>)
  // 空数组 = 没算出来，与没有是同一件事；此时数据又是截断的 → 仍然不给
  ok('空 extremes 不当成有', resolveExtremes(ds, 0, 1) === undefined, '')
  const fresh = datasetOf(SIX, {
    fullStats: { totalRows: 4, validRows: 4, extremes: [] },
  } as unknown as Partial<Dataset>)
  ok('未截断 + 空 extremes → 退回现场算', resolveExtremes(fresh, 0, 1)?.source === 'live', '')
}

say('\n== ⑤ 没有数值列可定位 ==')
{
  const text = datasetOf('组,日期,备注\nA,2018-01,晴\nB,2018-02,雨\n')
  ok('全是文本列 → undefined', resolveExtremes(text, 0, 1) === undefined, '')
}

say('\n== ⑥ 真实样本 superstore ==')
{
  const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv', 'utf8'))
  const ds = {
    id: 'ss', name: 'superstore.csv', importedAt: 1, categoryId: '', columns: t.columns, rows: t.rows,
    columnTypes: inferTypes(t.rows, t.columns.length), delimiter: ',', truncated: false,
  } as unknown as Dataset
  const r = resolveExtremes(ds, ds.columns.indexOf('Segment'), ds.columns.indexOf('Order Date'))
  ok('现场算', r?.source === 'live', r?.source)
  ok('口径是全量 9994 行', r?.scopeRows === 9994, String(r?.scopeRows))
  const sales = r?.pairs.find((p) => p.column === 'Sales')
  ok('Sales 最大 22638.48', sales?.max?.value === 22638.48, String(sales?.max?.value))
  ok('最大那行是 Home Office', sales?.max?.group === 'Home Office', sales?.max?.group)
  ok('日期是美式原文（规范化交给 UI）', sales?.max?.date === '3/18/2015', sales?.max?.date)
  ok('在第 2698 行', sales?.max?.row === 2698, String(sales?.max?.row))
  ok('最小 0.44 是 Consumer', sales?.min?.group === 'Consumer', sales?.min?.group)
  // 最多 6 列（MAX_STORED_EXTREMES）：UI 再截到 3
  ok('列数受上限约束', (r?.pairs.length ?? 0) <= 6, String(r?.pairs.length))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
