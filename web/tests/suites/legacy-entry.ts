/* 两个剩余方向的回归测试 */
import { hasDistortedStats, distortedStatsHint, computeFullStats } from '@/shared/lib/dataset.ts'
import fs from 'node:fs'
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const cols = ['id','grp','value']
const mk = (over: any) => ({ id:'x', name:'x.csv', importedAt:1, categoryId:'', columns:cols,
  rows: Array.from({length:100},(_,i)=>[String(i), i%2?'a':'b', String(i)]),
  columnTypes:['number','text','number'], delimiter:',', ...over })

say('\n== 失真判定：截断 + 无全量统计 ==')
const legacy = mk({ truncated: true, sourceRows: 250000 })
ok('旧数据（截断、无 fullStats）判为失真', hasDistortedStats(legacy) === true)
ok('给出可操作的提示', /统计仅基于前 100 行（源文件 250,000 行），建议重新导入/.test(distortedStatsHint(legacy) ?? ''),
   distortedStatsHint(legacy))

say('\n== 不误判 ==')
const fresh = mk({ truncated: true, sourceRows: 250000, fullStats: computeFullStats(mk({})) })
ok('有新全量统计的不失真', hasDistortedStats(fresh) === false, '有 fullStats')
ok('没有提示', distortedStatsHint(fresh) === undefined)
const noTrunc = mk({ truncated: false })
ok('未截断的不失真', hasDistortedStats(noTrunc) === false)
ok('没有 sourceRows 字段的旧版数据不误判', hasDistortedStats(mk({})) === false)
ok('读不到本体不误判', hasDistortedStats(undefined) === false)

say('\n== 边界：sourceRows 等于 rows.length 不算截断 ==')
const equal = mk({ truncated: true, sourceRows: 100 })
ok('sourceRows = rows.length 不失真', hasDistortedStats(equal) === false)

say('\n== 全量统计仍能覆盖 25 万行口径 ==')
// 造 25000 行（超过 MAX_ROWS），验证 computeFullStats 抓住全部
import { MAX_ROWS } from '@/shared/lib/csv.ts'
const big = mk({ rows: Array.from({length:25000},(_,i)=>[String(i), i<MAX_ROWS?'a':'b', i<MAX_ROWS?'1':'9']) })
const st = computeFullStats(big as any)
ok('有效行数 25000', st.validRows === 25000, String(st.validRows))
ok('均值 5.8', Math.abs((st.columns.find(c=>c.name==='value')?.mean ?? 0) - 5.8) < 0.01,
   String(st.columns.find(c=>c.name==='value')?.mean))
ok('全量统计体积仍是 KB 级', JSON.stringify(st).length < 20000, `${JSON.stringify(st).length} 字节`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
