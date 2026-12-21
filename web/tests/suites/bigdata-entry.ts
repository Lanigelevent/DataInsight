/* 超大数据集测试：证明统计反映全部行，而不是只反映留下来的前 N 行 */
import fs from 'node:fs'
import { parseDelimited, inferTypes, MAX_ROWS, limitRows } from '@/shared/lib/csv.ts'
import { computeFullStats } from '@/shared/lib/dataset.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

// 造一个 25000 行的表：前 10000 行 value 全为 1，后 15000 行 value 全为 9
// 真实均值 = (10000×1 + 15000×9) / 25000 = 5.8
const rows: string[][] = []
for (let i = 0; i < 25000; i++) {
  rows.push([String(i), i < MAX_ROWS ? 'low' : 'high', i < MAX_ROWS ? '1' : '9'])
}
const big = {
  id:'big', name:'big.csv', importedAt:1, categoryId:'',
  columns:['id','grp','value'], rows, columnTypes:['number','text','number'] as any, delimiter:',', truncated:true,
}

say(`\n== 造一个 25000 行的表（前 ${MAX_ROWS} 行 value=1，后 15000 行 value=9）==`)
ok('源文件 25000 行', rows.length === 25000, String(rows.length))
const truncated = limitRows({ columns: big.columns, rows, columnTypes: big.columnTypes, delimiter: ',' })
ok(`limitRows 截到 ${MAX_ROWS} 行`, truncated.rows.length === MAX_ROWS, String(truncated.rows.length))

say('\n== 全量统计抓住被截断丢掉的信息 ==')
const full = computeFullStats(big as any)
ok('有效行数记的是 25000', full.validRows === 25000, String(full.validRows))
ok('总行数 25000', full.totalRows === 25000, String(full.totalRows))
const valueStat = full.columns.find(c => c.name === 'value')!
ok('均值是 5.8（全量口径）', Math.abs((valueStat.mean ?? 0) - 5.8) < 0.01, String(valueStat.mean))
ok('合计是 145000', Math.abs((valueStat.sum ?? 0) - 145000) < 1, String(valueStat.sum))
ok('分组抓到 low/high 两组', full.grouped?.items.length === 2, JSON.stringify(full.grouped?.items.map(i=>i.label)))
ok('high 组合计 135000', full.grouped?.items.find(i=>i.label==='high')?.value === 135000, String(full.grouped?.items.find(i=>i.label==='high')?.value))

say('\n== 摘要用全量口径，而不是截断后的口径 ==')
const withFull = { ...big, rows: truncated.rows, fullStats: full }
const briefFull = buildDatasetBrief(withFull as any)
ok('摘要说统计基于全部 25000 个有效行', briefFull.includes('全部 25,000 个有效行'), briefFull.match(/源文件 [\d,]+ 行[^）]*/)?.[0] ?? '未找到')
ok('摘要里的均值是 5.8', briefFull.includes('5.8'), briefFull.split('\n').find(l=>l.includes('value') && l.includes('均值'))?.slice(0,120))
ok('摘要里的合计是 145,000', briefFull.includes('145,000'))

// 对照：没有 fullStats 时（旧行为），摘要只反映前 10000 行
const briefTruncated = buildDatasetBrief({ ...big, rows: truncated.rows } as any)
ok('没有 fullStats 时均值是 1（旧行为的失真）', briefTruncated.includes('均值 1，') || /均值 1[，,]/.test(briefTruncated), briefTruncated.split('\n').find(l=>l.includes('value') && l.includes('均值'))?.slice(0,120))
ok('有 fullStats 后均值不再是 1', !/均值 1[，,]/.test(briefFull.split('\n').find(l=>l.includes('value') && l.includes('均值')) ?? ''))

say('\n== 未截断的文件不受影响 ==')
const small = { id:'s', name:'s.csv', importedAt:1, categoryId:'', columns:['id','grp','value'],
  rows: Array.from({length:100},(_,i)=>[String(i), i%2?'a':'b', String(i)]),
  columnTypes:['number','text','number'] as any, delimiter:',', truncated:false }
const fs2 = computeFullStats(small as any)
ok('有效行数 100', fs2.validRows === 100, String(fs2.validRows))
ok('不出现"已截断"提示', !buildDatasetBrief({ ...small, fullStats: fs2 } as any).includes('已截断至'))

say('\n== 全量统计体积可控（要存进 localStorage）==')
const size = JSON.stringify(full).length
ok('25000 行的全量统计只有几 KB', size < 20000, `${size} 字节`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
