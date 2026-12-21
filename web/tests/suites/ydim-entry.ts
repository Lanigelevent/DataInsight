import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
setIndustry('ecommerce'); setReportStyle('professional'); setReportType('deepdive')
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds:any = { id:'s', name:'s.csv', importedAt:1, columns:t.columns, rows:t.rows,
  columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false }
const brief = buildDatasetBrief(ds)
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

say('== brief 出现了「年度 × 维度」段 ==')
const seg = brief.split('\n')
const heads = seg.filter(l => l.includes('分组的年度走势'))
ok('有年度×维度段标题', heads.length >= 1, heads.map(h=>h.slice(0,34)).join('；'))
const rows = seg.filter(l => /：\d{4} 年 [\d,.]+、/.test(l))
ok('段内是「组：各年值」形态', rows.length >= 4, `${rows.length} 行`)
say('  样例：' + (rows[0] ?? '').slice(0, 120))

say('\n== 第 9 章的「答不了的问题」现在能答了 ==')
// Furniture 在哪些年最差 —— 这是第 9 章原文列出的那条
const furn = rows.find(l => l.startsWith('- Furniture'))
ok('能拿到 Furniture 的分年数据', furn !== undefined, furn ? furn.slice(0, 100) : '')
const tech = rows.find(l => l.startsWith('- Technology'))
ok('能拿到 Technology 的分年数据', tech !== undefined, tech ? tech.slice(0, 100) : '')

say('\n== 跨年方向现在能校验 ==')
// 从真实数据取两个年份比：Technology 2018 应远低于 2015
const nums = (s: string) => [...s.matchAll(/(\d{4}) 年 ([\d,.]+)/g)].map(m => ({ y: m[1], v: Number(m[2].replace(/,/g,'')) }))
const tn = tech ? nums(tech) : []
say('  Technology 各年：' + tn.map(x=>`${x.y}=${x.v}`).join(' '))
if (tn.length >= 2) {
  const first = tn[0], last = tn[tn.length-1]
  const truth = first.v > last.v ? '下降' : '上升'
  // 说反的句子
  const wrongWord = truth === '下降' ? '高于' : '低于'
  const r1 = verifyReport(`## 走势\n\nTechnology ${last.y} 年的销售额${wrongWord} ${first.y} 年，业务在增长。`, brief)
  ok('跨年方向说反被抓出', r1.relations.length > 0, r1.relations.map(x=>x.claimed).join('；') || '没抓到')
  // 说对的句子
  const rightWord = truth === '下降' ? '低于' : '高于'
  const r2 = verifyReport(`## 走势\n\nTechnology ${last.y} 年的销售额${rightWord} ${first.y} 年，业务在回落。`, brief)
  ok('跨年方向正确不误报', r2.relations.length === 0, r2.relations.map(x=>x.claimed).join('；') || '0 处')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
