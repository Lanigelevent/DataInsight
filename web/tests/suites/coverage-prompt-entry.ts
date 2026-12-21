const store = new Map<string,string>()
;(globalThis as any).window = { localStorage: { getItem:(k:string)=>store.has(k)?store.get(k)!:null, setItem:(k:string,v:string)=>store.set(k,String(v)), removeItem:(k:string)=>store.delete(k), clear:()=>store.clear(), key:(i:number)=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { insightMessages, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { INDUSTRIES } from '@/shared/lib/industries.ts'
import { realExamplesBlock, GENERAL_CASES, INDUSTRY_CASES, TYPE_CASES } from '@/shared/lib/report-cases.ts'
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

say('== 覆盖度 ==')
const cats = [...new Set(INDUSTRIES.map(i => i.category))]
const covered = cats.filter(c => INDUSTRY_CASES[c] !== undefined)
ok('行业大类全部覆盖（常用除外）', cats.filter(c => c !== '常用').every(c => INDUSTRY_CASES[c] !== undefined),
   `${covered.length}/${cats.length}：${covered.join('、')}`)
ok('常用类不单独注入（走通用范式）', INDUSTRY_CASES['常用'] === undefined, '')
// 4 条是常态；工程建筑 6 条是有意的——基坑监测的公开素材最完整，而那正是
// 参照报告所属的场景（12.3 万字的监测总结报告）。少的一条都不删。
ok('每个大类 3~6 条规则', Object.values(INDUSTRY_CASES).every(list => list.every(c => c.rules.length >= 3 && c.rules.length <= 6)),
   Object.entries(INDUSTRY_CASES).map(([k,v])=>`${k} ${v[0].rules.length}`).join('，'))
ok('每条都有来源标题与 http 链接', [...GENERAL_CASES, ...Object.values(INDUSTRY_CASES).flat(), ...Object.values(TYPE_CASES)]
  .every(c => c.url.startsWith('http') && c.source.length > 6), '')

say('\n== 逐个大类真能注入 ==')
for (const cat of cats.filter(c => c !== '常用')) {
  const block = realExamplesBlock({ industryCategory: cat, typeId: 'standard' })
  ok(`${cat} 注入`, block.length > 400 && block.includes('<real_examples>'), `${block.length} 字`)
}

say('\n== prompt 体量仍在上限内 ==')
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
let worst = 0, worstCat = ''
for (const ind of INDUSTRIES) {
  // 直接按行业算 system：用 insightMessages 需要 setIndustry，逐个设太慢，
  // 这里用案例块长度 + 固定基底近似即可——真正的断言在 quality/round3 里
  const block = realExamplesBlock({ industryCategory: ind.category, typeId: 'anomaly' })
  if (block.length > worst) { worst = block.length; worstCat = ind.category }
}
ok('最大的案例块不超 2000 字', worst < 2000, `${worst} 字（${worstCat}，含通用+行业+类型）`)

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
