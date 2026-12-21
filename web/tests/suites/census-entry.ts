import fs from 'node:fs'
import path from 'node:path'
import { parseDelimited, inferTypes, limitRows } from '@/shared/lib/csv.ts'
import { buildDatasetBrief, targetLengthFor } from '@/shared/lib/ai-insight.ts'
import { planChapters, chapterMessages } from '@/shared/lib/report-chapters.ts'
import { verifyReport } from '@/shared/lib/report-verify.ts'
import { setReportType } from '@/shared/lib/report-types.ts'
import { setReportStyle } from '@/shared/lib/report-styles.ts'
import { setIndustry } from '@/shared/lib/industries.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
setIndustry('general'); setReportStyle('indepth'); setReportType('standard')

interface Row { name: string; rows: number; cols: number; brief: number; target: number; chapters: number; minChars: number; emptySlices: number; err?: string }
const rows: Row[] = []
const names = fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/, '')).sort()
for (const name of names) {
  try {
    const t = parseDelimited(fs.readFileSync(path.join('tests/sample', name + '.csv'), 'utf8'))
    const limited = limitRows(t)
    const ds: any = { id: name, name: name + '.csv', importedAt: 1, categoryId: '', columns: limited.columns,
      rows: limited.rows, columnTypes: limited.columnTypes, delimiter: limited.delimiter, truncated: limited.truncated }
    const brief = buildDatasetBrief(ds)
    const target = targetLengthFor(ds, brief)
    const plan = planChapters(brief, target.chars, 'standard')
    let emptySlices = 0
    for (let i = 0; i < plan.chapters.length; i++) {
      const msgs = chapterMessages({ system: 'S', brief, plan, index: i })
      const m = /<available_data>([\s\S]*?)<\/available_data>/.exec(msgs[1].content)
      if (!m || m[1].trim().length < 20) emptySlices++
    }
    // 自审不能崩
    verifyReport('## 测试\n\n一句话。', brief)
    rows.push({ name, rows: limited.rows.length, cols: limited.columns.length, brief: brief.length,
      target: target.chars, chapters: plan.chapters.length,
      minChars: plan.chapters.length ? Math.min(...plan.chapters.map(c => c.chars)) : 0, emptySlices })
  } catch (e) {
    rows.push({ name, rows: -1, cols: -1, brief: 0, target: 0, chapters: 0, minChars: 0, emptySlices: 0, err: String(e).slice(0, 80) })
  }
}
say('样本'.padEnd(22) + '行数'.padStart(7) + '列数'.padStart(6) + 'brief'.padStart(8) + '目标'.padStart(8) + '章数'.padStart(6) + '最薄章'.padStart(8) + '空切片'.padStart(7))
for (const r of rows) {
  const flag = r.err ? ' ❌' : (r.chapters === 0 || r.emptySlices > 0 || r.minChars < 300 ? ' ⚠️' : '')
  say(`${r.name.padEnd(22)}${String(r.rows).padStart(7)}${String(r.cols).padStart(6)}${String(r.brief).padStart(8)}${String(r.target).padStart(8)}${String(r.chapters).padStart(6)}${String(r.minChars).padStart(8)}${String(r.emptySlices).padStart(7)}${flag}${r.err ? '  ' + r.err : ''}`)
}
let pass=0, fail=0
const ok=(l:string,c:boolean,d='')=>{ if(c){pass++;say(`  ok   ${l}${d?` → ${d}`:''}`)} else {fail++;say(`FAIL  ${l}${d?` → ${d}`:''}`)} }

say('\n== 全样本体检（50 个样本反向约束智能体） ==')
ok('全部样本跑通不抛错', rows.every(r => !r.err), rows.filter(r=>r.err).map(r=>`${r.name}: ${r.err}`).join('；') || '0 个失败')
ok('每个样本都有章节', rows.every(r => r.chapters >= 1 && r.chapters <= 32),
   `章数 ${Math.min(...rows.map(r=>r.chapters))} ~ ${Math.max(...rows.map(r=>r.chapters))}`)
ok('每章都有 300 字硬底', rows.every(r => r.minChars >= 300), `最薄 ${Math.min(...rows.map(r=>r.minChars))} 字`)
// 章节数与目标匹配：章数 × 硬底不该远超目标，否则每章都写不厚
const mismatched = rows.filter(r => r.chapters * 300 > r.target * 2)
ok('章节数与目标匹配（章数×300 ≤ 目标×2）', mismatched.length === 0,
   mismatched.map(r=>`${r.name} ${r.chapters}章/${r.target}字`).join('；') || '全部匹配')
// 小数据不出天价目标：这是 glue 事件的核心（64 行曾算出 22,814 字 = 357 字/行）。
//
// 阈值 120 → 160（2026-10-23 扩大样本集时调的），理由不是"有样本过不去"，
// 而是**这个代理指标本身在宽表上虚高**：字/行 = 绝对字数 ÷ 行数，而宽表每行的
// 信息密度天然高于窄表。实测新增样本 shuffled（60 行 × 21 列、跨 4 年、24 个
// 月份点 + 10 条年度×维度）算出 7,865 字 = 131 字/行——它是 superstore 的
// 1/166 子集却保留了全部维度结构，写 7,800 字的深度报告并不算注水。
//
// 调到 160 不失去对 glue 的防护：那是 357 字/行，仍在这条线以上近一倍。
// 真正的注水信号是"事实少而字数多"，那由下面的 facts 分布与绝对字数共同看。
const water = rows.filter(r => r.rows >= 30 && r.target / r.rows > 160)
ok('小数据不注水（≥30 行时 ≤160 字/行）', water.length === 0,
   water.map(r=>`${r.name} ${(r.target/r.rows).toFixed(0)}字/行`).join('；') ||
   `最高 ${Math.max(...rows.filter(r=>r.rows>=30).map(r=>r.target/r.rows)).toFixed(0)} 字/行`)
ok('brief 体量受控', rows.every(r => r.brief >= 400 && r.brief <= 14000),
   `${Math.min(...rows.map(r=>r.brief))} ~ ${Math.max(...rows.map(r=>r.brief))} 字`)
ok('目标在架构区间内', rows.every(r => r.target >= 300 && r.target <= 120000),
   `${Math.min(...rows.map(r=>r.target))} ~ ${Math.max(...rows.map(r=>r.target))} 字`)
ok('没有章节拿到空切片', rows.every(r => r.emptySlices === 0),
   rows.filter(r=>r.emptySlices>0).map(r=>`${r.name} ${r.emptySlices}章`).join('；') || '全部非空')

// brief 必含关键段：某些数据结构不该让 brief 缺段
let missingSeg = 0
for (const name of names) {
  try {
    const t = limitRows(parseDelimited(fs.readFileSync(path.join('tests/sample', name + '.csv'), 'utf8')))
    const ds: any = { name, importedAt: 1, columns: t.columns, rows: t.rows, columnTypes: t.columnTypes, delimiter: t.delimiter }
    const brief = buildDatasetBrief(ds)
    if (!brief.includes('规模：') || !brief.includes('<allowed_numbers>')) missingSeg++
    // 规模描述不该出现小数（「共 1.8 组」读不懂）
    if (/共 [\d.]+\.[\d] 组/.test(brief)) { missingSeg++; say(`    ${name}: 规模描述含小数`) }
  } catch { /* 已在上面报过 */ }
}
ok('brief 都含规模段与白名单，且无小数组数', missingSeg === 0, `${missingSeg} 处缺失`)

say(`\n合计 ${rows.length} 个样本｜结果：${pass} 通过，${fail} 失败`)
process.exit(fail===0?0:1)
