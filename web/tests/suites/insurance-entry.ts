/* token 限额保险测试：绝不允许 输入+输出 超出上下文窗口 */
import { outputCeilingFor, estimateTokens, planBriefBudget, profileDataset } from '@/shared/lib/ai-insight.ts'
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

say('\n== 天花板始终高于目标（不主动切断）==')
for (const chars of [500, 1200, 3000, 6000, 12000]) {
  const ceiling = outputCeilingFor(chars)
  ok(`目标 ${chars} 字 → 天花板 ${ceiling}`, ceiling > chars, `${(ceiling / Math.max(chars*0.67,1)).toFixed(1)}× token 余量`)
}

say('\n== 输入巨大时自动压低天花板，但请求仍能发出 ==')
const huge = 'x'.repeat(200000)  // 约 14 万 token
const c1 = outputCeilingFor(1200, huge)
ok('被压到 4096 而不是 0', c1 === 4096, String(c1))
ok('输入 + 输出仍超窗（此时必须续写补全）', estimateTokens(huge) + c1 > 100000, '续写会分多次补全')

const medium = 'x'.repeat(50000)  // 约 3.6 万 token
const c2 = outputCeilingFor(6000, medium)
ok('中等输入压到窗口余量内', estimateTokens(medium) + c2 <= 100000 * 0.95 + 1, `输入 ${estimateTokens(medium)} + 输出 ${c2} = ${estimateTokens(medium)+c2}`)
ok('且不低于 4096', c2 >= 4096, String(c2))

say('\n== 正常输入不受影响 ==')
const normal = 'x'.repeat(20000)  // 约 1.4 万 token
const c3 = outputCeilingFor(3000, normal)
ok('拿满目标 3 倍', c3 === 9000, String(c3))

say('\n== 预算 clamp（wide 曾超到 14732）==')
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const names = fs.readdirSync('tests/sample').filter(n=>n.endsWith('.csv')).map(n=>n.replace(/\.csv$/,''))
  .filter(n=>!/\b(semicolon|tsv)$/.test(n))
  .filter(n=>fs.readFileSync(`tests/sample/${n}.csv`,'utf8').split('\n').length>2)
let below=0, above=0
for (const name of names) {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  const ds = { id:name, name:name, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
  const b = planBriefBudget(ds as any)
  if (b.total < 5000) below++
  if (b.total > 15000) above++
}
ok('没有预算低于 5000', below === 0, `${below} 个`)
ok('没有预算高于 15000', above === 0, `${above} 个`)

say('\n== 有效数据才是基数 ==')
const withBlanks = {
  id:'x', name:'x.csv', importedAt:1, categoryId:'',
  columns:['a','b'],
  // 100 行里只有 20 行有效
  rows: [...Array.from({length:20},(_,i)=>[String(i),String(i*2)]), ...Array.from({length:80},()=>['',''])],
  columnTypes:['number','number'] as any, delimiter:',', truncated:false,
}
const p = profileDataset(withBlanks as any)
ok('有效行数 20（不是 100）', p.validRows === 20, String(p.validRows))
ok('有效列数 2', p.validColumns === 2, String(p.validColumns))
ok('密度 0.2', Math.abs(p.density - 0.2) < 0.01, p.density.toFixed(2))

// 同样 100 行但全有效
const allValid = { ...withBlanks, rows: Array.from({length:100},(_,i)=>[String(i),String(i*2)]) }
const p2 = profileDataset(allValid as any)
ok('全有效时 100 行', p2.validRows === 100, String(p2.validRows))
ok('预算随有效行数上升', planBriefBudget(allValid as any).total > planBriefBudget(withBlanks as any).total,
   `${planBriefBudget(allValid as any).total} > ${planBriefBudget(withBlanks as any).total}`)

say('\n== 重复表头行被剔除 ==')
const withHeaderEcho = {
  id:'x', name:'x.csv', importedAt:1, categoryId:'',
  columns:['name','value'],
  rows: [['a','1'],['name','value'],['b','2'],['name','value'],['c','3']],
  columnTypes:['text','number'] as any, delimiter:',', truncated:false,
}
const p3 = profileDataset(withHeaderEcho as any)
ok('3 行有效（剔掉 2 行重复表头）', p3.validRows === 3, String(p3.validRows))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
