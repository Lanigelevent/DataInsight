/* 真实校验覆盖率：有多少数字因整行豁免而根本没进入检查？ */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
const t = parseDelimited(fs.readFileSync('tests/sample/superstore.csv','utf8'))
const ds = { id:'s', name:'superstore.csv', importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
const brief = buildDatasetBrief(ds)

// 与 verifyReport 同一套豁免判据
const cnt = (l: string) => { const p = /[+-]?\d[\d,]*(?:\.\d+)?\s*(万|亿|千|百万|%|％)?/g; let n=0; for (let m=p.exec(l); m!==null; m=p.exec(l)) { if (m.index>0 && /[\d/\-]/.test(l[m.index-1])) continue; n++ } return n }
const isHypothetical = (l: string) => /假设|若该|如果是|假如|例如|比如|打个比方|设 .{0,8} 为|待查/.test(l) && cnt(l) <= 2
const isFormatExample = (l: string) => /写法|书写|混着|两种.{0,8}(负号|格式|写法|符号)|解析不出|非数值|文本型|千分位|百分号|记为|写作/.test(l)
const extractNumbers = (text: string) => {
  const out: {raw:string}[] = []
  const p = /[+-]?\d[\d,]*(?:\.\d+)?\s*(万|亿|千|百万|%|％)?/g
  for (let m = p.exec(text); m !== null; m = p.exec(text)) {
    const before = m.index > 0 ? text[m.index-1] : ''
    if (/[\d/\-]/.test(before)) continue
    out.push({ raw: m[0] })
  }
  return out
}

let totalLines = 0, exemptLines = 0, totalNums = 0, exemptNums = 0, checked = 0
const exemptByWord = new Map<string, number>()
for (const file of fs.readdirSync('tests/reports').filter(f => f.endsWith('.md'))) {
  const text = fs.readFileSync(`tests/reports/${file}`, 'utf8')
  for (const section of text.split(/(?=## [A-C]\d\.)/).filter(s => /^## [A-C]\d\./.test(s))) {
    const body = section.split('> **自审备注**')[0]
    for (const raw of body.split(/\r\n|\r|\n/)) {
      const line = raw.trim()
      if (line === '' || /^#{1,6}\s/.test(line) || /^\|?[\s:|-]+\|?$/.test(line)) continue
      totalLines += 1
      const nums = extractNumbers(line)
      totalNums += nums.length
      const hyp = isHypothetical(line), fmt = isFormatExample(line)
      if (hyp || fmt) {
        exemptLines += 1
        exemptNums += nums.length
        for (const w of ['假设','若该','如果是','假如','例如','比如','待查','写法','格式','形态','混着','解析不出','非数值','文本型','千分位','百分号','记为','写作']) {
          if (line.includes(w)) exemptByWord.set(w, (exemptByWord.get(w) ?? 0) + nums.length)
        }
      }
    }
    checked += verifyReport(body, brief).checked
  }
}
say(`正文行数：${totalLines}`)
say(`其中被整行豁免：${exemptLines} 行（${((exemptLines/totalLines)*100).toFixed(1)}%）`)
say(`数字总数：${totalNums}`)
say(`因整行豁免而未校验：${exemptNums} 个（${((exemptNums/totalNums)*100).toFixed(1)}%）`)
say(`verifyReport 实际核对：${checked} 个`)
say(`\n豁免词各放过了多少数字：`)
say('  ' + [...exemptByWord.entries()].sort((a,b)=>b[1]-a[1]).map(([w,c])=>`「${w}」${c}`).join('、'))
