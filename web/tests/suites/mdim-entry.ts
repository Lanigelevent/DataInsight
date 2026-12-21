/* 月度 × 维度段：真实取值 + 体量 + 组间月份窗口一致 */
import fs from 'node:fs'
import { parseDelimited, inferTypes } from '@/shared/lib/csv.ts'
import { buildDatasetBrief } from '@/shared/lib/ai-insight.ts'
const store = new Map()
;(globalThis as any).window = { localStorage: { getItem: k => store.get(k) ?? null, setItem: (k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k), clear:()=>store.clear(), key:i=>[...store.keys()][i], get length(){return store.size} } }
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

let pass = 0, fail = 0
const ok = (l, c, d = '') => { if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) } else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) } }

const load = (name: string) => {
  const t = parseDelimited(fs.readFileSync(`tests/sample/${name}.csv`,'utf8'))
  return { id:name, name:`${name}.csv`, importedAt:1, categoryId:'', columns:t.columns, rows:t.rows, columnTypes:inferTypes(t.rows,t.columns.length), delimiter:',', truncated:false } as any
}

const brief = buildDatasetBrief(load('superstore'))
say('\n== 月度 × 维度段：superstore ==')
const heads = brief.split('\n').filter(l => l.includes('分组的月度走势'))
ok('出现了月度走势段', heads.length > 0, heads.join(' | ').slice(0,120))
ok('最多 2 个维度', heads.length <= 2, `${heads.length} 个`)
ok('标题说明取了最近 N 个月', heads.every(h => /取最近 \d+ 个月/.test(h)), '')

// 体量：月度条目数（组 × 月）必须受控，不能像年度段那样自己涨到 3 万字。
// 口径是**单维度**不超 60（MONTH_DIM_MAX_CELLS 是每维度的上限），
// 同时给总量上界——它 = 维度数 × 单维度上限，防止维度数被调大后静默翻倍。
const lines = brief.split('\n')
const CELLS = 60, DIMS = 2
let monthChars = 0, cells = 0, worstDim = 0
lines.forEach((line, i) => {
  if (/分组的月度走势/.test(line)) {
    let dimCells = 0
    for (let j = i + 1; j < lines.length && lines[j].startsWith('- '); j += 1) {
      monthChars += lines[j].length
      const n = (lines[j].match(/\d{4}-\d{2}/g) ?? []).length
      cells += n
      dimCells += n
    }
    worstDim = Math.max(worstDim, dimCells)
  }
})
ok('月度段体量在 4,000 字内', monthChars < 4000, `${monthChars} 字`)
ok('单维度条目数（组 × 月）不超 60', worstDim <= CELLS, `最多 ${worstDim} 条目/维度`)
ok('总量不超 维度数 × 单维度上限', cells <= CELLS * DIMS, `${cells} ≤ ${CELLS * DIMS}`)

// 组间月份窗口一致：同一段里各组的月份集合必须相同，否则读表会读错
const segs: string[][] = []
lines.forEach((line, i) => {
  if (/分组的月度走势/.test(line)) {
    const rows: string[] = []
    for (let j = i + 1; j < lines.length && lines[j].startsWith('- '); j += 1) rows.push(lines[j])
    segs.push(rows)
  }
})
for (const [si, rows] of segs.entries()) {
  const sets = rows.map(r => (r.match(/\d{4}-\d{2}/g) ?? []).join(','))
  const same = new Set(sets).size === 1
  ok(`第 ${si + 1} 段各组月份窗口一致`, same, same ? `${(sets[0].match(/,/g) ?? []).length + 1} 个月` : '不一致')
  ok(`第 ${si + 1} 段月份格式统一 YYYY-MM`, sets.every(s => !/\d{4}-\d{1}[^\d]/.test(s)), '')
}

say('\n== 与全量月度段的分工 ==')
ok('全量按月汇总段仍在（无分组）', brief.includes('按月汇总'), '')
ok('月度段带分组维度名', /按「[^」]+」分组的月度走势/.test(brief), '')

say('\n== 各样本不炸 ==')
for (const name of fs.readdirSync('tests/sample').filter(f => f.endsWith('.csv')).map(f => f.replace(/\.csv$/,''))) {
  try {
    const b = buildDatasetBrief(load(name))
    const seg: string[] = []
    b.split('\n').forEach((line, i, arr) => {
      if (/分组的月度走势/.test(line)) for (let j = i + 1; j < arr.length && arr[j].startsWith('- '); j += 1) seg.push(arr[j])
    })
    const chars = seg.reduce((t, l) => t + l.length, 0)
    ok(`${name}：月度段 ${chars} 字`, chars < 4000, `总 brief ${b.length} 字`)
  } catch (e) { ok(`${name} 不抛错`, false, String(e).slice(0,80)) }
}

say('\n== 校验器：跨月方向说反能抓到 ==')
import { verifyReport } from '@/shared/lib/report-verify.ts'
const sup = load('superstore')
const supBrief = buildDatasetBrief(sup)
const V = (body: string) => verifyReport(body, supBrief)
const directionOf = (body: string) => {
  const r = V(body)
  return r.relations.filter(i => i.claimed.includes('低于') || i.claimed.includes('高于') || i.claimed.includes('领先') || i.claimed.includes('落后'))
}
// 先确认月度段里到底有哪些组、哪些月，句子要按真实数据写
const monthLines = supBrief.split('\n').filter(l => /^- [^：]+：.*\d{4}-\d{2}/.test(l))
say('  月度段样例行:', monthLines.slice(0, 2).map(l => l.slice(0, 70)))

// 取第一段第一个组，用它相邻两个月的真实值构造「说反」与「说对」的句子
const firstRow = /^- ([^：]+)：((?:\d{4}-\d{2} [\d,.]+、)*\d{4}-\d{2} [\d,.]+)/.exec(monthLines[0] ?? '')
if (firstRow) {
  const grp = firstRow[1]
  const pairs = [...firstRow[2].matchAll(/(\d{4}-\d{2}) ([\d,.]+)/g)]
  const [m1, m2] = [pairs[0], pairs[1]]
  const v1 = Number(m1[2].replace(/,/g, '')), v2 = Number(m2[2].replace(/,/g, ''))
  say(`  用 ${grp}：${m1[1]} = ${v1}、${m2[1]} = ${v2}`)
  // 说反：v1 实际低于 v2，句子里说「高于」
  const flipped = v1 < v2 ? '高于' : '低于'
  const correct = v1 < v2 ? '低于' : '高于'
  const wrongBody = `## 月度\n\n${grp} ${m1[1]} 的销售额${flipped} ${m2[1]}，说明该组在恶化。`
  const rightBody = `## 月度\n\n${grp} ${m1[1]} 的销售额${correct} ${m2[1]}，说明该组在改善。`
  ok(`跨月方向说反被抓到（${grp} ${m1[1]} ${flipped} ${m2[1]}）`,
     directionOf(wrongBody).length > 0, directionOf(wrongBody).map(i => i.claimed).join(' / ') || '没抓到')
  ok('跨月方向说对不误报', directionOf(rightBody).length === 0,
     directionOf(rightBody).map(i => i.claimed).join(' / ') || '')
  // 省略写法：后半句只留月份
  const omitBody = `## 月度\n\n${grp} ${m1[1]} 的销售额${flipped} ${m2[1]} 的销售额。`
  ok('省略组名的跨月写法也能抓', directionOf(omitBody).length > 0, '')
  // 期在同侧：不收窄就查不了
  const sameSideBody = `## 月度\n\n${m1[1]} 的 ${grp}${flipped} ${m2[1]}。`
  ok('期写在同侧的写法也能抓', directionOf(sameSideBody).length > 0, '')
} else {
  ok('拿到月度段首行', false, '没解析到')
}

say('\n== 月度提取不污染合计数 ==')
// 「- Consumer：2016-01 266,096.88」若被当成值，Consumer 会被覆盖成 2016，
// 之后「Consumer 的销售额低于 Corporate」会拿 2016 去比合计数 → 误报。
// 双向验：真实方向不误报、说反能抓到。两条都过才说明 Consumer 拿到的是
// 合计数 1,161,401.34 而不是被月度行咬成的 2016——后者会让"高于"变成"低于"。
const rightDir = verifyReport('## 分组\n\nConsumer 的销售额高于 Corporate。', supBrief)
const wrongDir = verifyReport('## 分组\n\nConsumer 的销售额低于 Corporate。', supBrief)
const dirOf = (r: any) => r.relations.filter((i: any) => i.claimed.includes('低于') || i.claimed.includes('高于'))
ok('真实方向不误报（说明没被年月污染）', dirOf(rightDir).length === 0,
   dirOf(rightDir).map((i: any) => i.expected).join(' / ') || '')
ok('说反仍然抓得到（合计数校验照旧）', dirOf(wrongDir).length > 0,
   dirOf(wrongDir).map((i: any) => i.expected).join(' / ') || '')

// 全期合计的方向校验照旧能查（月度提取不能把它挤掉）
const sumBrief = buildDatasetBrief(sup)
const segLine = sumBrief.split('\n').find(l => /^按「Segment」分组求和/.test(l)) ?? ''
say('  分组段样例行:', segLine.slice(0, 60))

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
