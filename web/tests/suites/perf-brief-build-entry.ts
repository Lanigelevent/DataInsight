import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
say('构建 brief…')
const brief = buildDatasetBrief(ds as any)
say('brief 长度', brief.length)
const text = fs.readFileSync('tests/reports/reports-batch1.md','utf8')
const sections = text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))
const body = sections[0].split('> **自审备注**')[0]
say('报告长度', body.length, '开始校验…')
const start = Date.now()
let r
try { r = verifyReport(body, brief) } catch (e) { say('捕获异常:', e instanceof Error ? e.constructor.name + ': ' + e.message.slice(0,200) : e) ; process.exit(9) }
say(`完成 ${Date.now()-start}ms：核对 ${r.checked}，无依据 ${r.unsourced.length}，算式 ${r.formula.length}，算错 ${r.arithmetic.length}`)
