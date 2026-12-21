/* 转置宽表（列名即日期）的回归测试 */
import { monthlyFromColumnNames } from '@/shared/lib/ai-insight.ts'
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

// 构造转置宽表：3 个监测点 × 14 个日期列（2021-01 到 2021-02 + 2021-03）
const cols = ['点号', '备注', '2021-01-05', '2021-01-15', '2021-01-25', '2021-02-05', '2021-02-15',
  '2021-03-05', '2021-03-15', '2021-04-05', '2021-04-15', '2021-05-05', '2021-05-15', '2021-06-05', '2021-06-15']
const rows = [
  ['P1', '正常', '10', '12', '14', '16', '18', '20', '22', '24', '26', '28', '30', '32', '34'],
  ['P2', '关注', '11', '13', '15', '17', '19', '21', '23', '25', '27', '29', '31', '33', '35'],
  ['P3', '正常', '12', '14', '16', '18', '20', '22', '24', '26', '28', '30', '32', '34', '36'],
]
const ds: any = { id:'t', name:'t.xlsx', importedAt:1, categoryId:'', columns: cols, rows,
  columnTypes: cols.map(() => 'number'), delimiter: ',', truncated: false }

say('\n== 列名即时间轴的月度序列 ==')
const series = monthlyFromColumnNames(ds, 36)
ok('识别出 6 个月', series?.length === 6, JSON.stringify(series?.map(p => p.label)))
ok('2021-01 均值 = 117/9 = 13', Math.abs((series?.[0].sum ?? 0) - 13) < 1e-9, String(series?.[0].sum))
ok('2021-06 均值 = (32+34 + 33+35 + 34+36)/6 = 34', Math.abs((series?.[5].sum ?? 0) - 34) < 1e-9, String(series?.[5].sum))
// count = 参与累计的观测数（3 个监测点 x 3 个日期 = 9），比列数更能说明样本量
ok('count 是观测数', series?.[0].count === 9 && series?.[5].count === 6, `${series?.[0].count}/${series?.[5].count}`)

say('\n== 边界 ==')
ok('日期列不足 12 个时返回 undefined', monthlyFromColumnNames({ ...ds, columns: cols.slice(0, 5), rows: rows.map(r => r.slice(0,5)) }, 36) === undefined)
ok('普通宽表（列名不是日期）返回 undefined', monthlyFromColumnNames({ ...ds, columns: ['a','b','c'], rows: [['1','2','3']] }, 36) === undefined)
ok('pointLimit 生效', (monthlyFromColumnNames(ds, 3)?.length ?? 0) === 3, String(monthlyFromColumnNames(ds, 3)?.length))

say('\n== 空值与脏数据 ==')
const dirty = { ...ds, rows: [['P1', 'x', '10', '', 'abc', '16', '18', '20', '22', '24', '26', '28', '30', '32', '34']] }
const s2 = monthlyFromColumnNames(dirty, 36)
ok('空串与非数值被跳过，不产生 NaN', s2?.every(p => Number.isFinite(p.sum)) === true, JSON.stringify(s2?.map(p=>p.sum)))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
