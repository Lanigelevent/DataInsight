/* CT-1-f 删除日的锚点清单（可重复生成，不手抄）：
 * 每一行是「哪把尺、第几行、读的是哪件退役面/测试件、删除日要怎么处置」。
 * 用法：node android/ct1f-anchor-manifest.mjs   （只读，不改任何文件）
 * 为什么要点名到行：55 处锚点是**机械活**，最容易出的事故是"改漏一处 ⇒ 那条判据恒绿"——
 * 有了清单，下一班可以逐条改并把这条命令重跑一遍当对账。 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const AND = new URL('.', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const probe = readFileSync(join(AND, 'ci-probe.mjs'), 'utf8').split('\n')
const ledger = JSON.parse(readFileSync(join(AND, 'engine-retirement.json'), 'utf8'))

const retiring = new Map()
for (const s of ledger.surfaces) retiring.set(s.file.split('/').pop(), s.id)
for (const t of ledger.surfaces.flatMap((s) => s.jvmTests || [])) retiring.set(t.split('/').pop(), '(测试件) ' + t)

const facets = []
probe.forEach((l, i) => {
  const m = /^    id: '([a-z0-9-]+)',/.exec(l)
  if (m) facets.push({ id: m[1], start: i })
})
facets.forEach((f, k) => { f.end = k + 1 < facets.length ? facets[k + 1].start : probe.length })

const rows = []
for (const f of facets) {
  const body = probe.slice(f.start, f.end).join('\n')
  const sites = []
  probe.forEach((l, i) => {
    if (i < f.start || i >= f.end) return
    for (const [name, id] of retiring) {
      if (l.includes(name) || l.includes(`'${name}`)) sites.push({ line: i + 1, name, id })
    }
  })
  const uniq = []
  const seen = new Set()
  for (const s of sites) { const k = s.line + '|' + s.name; if (!seen.has(k)) { seen.add(k); uniq.push(s) } }
  for (const s of uniq) rows.push(`| \`${f.id}\` | ${s.line} | ${s.name} （${retiring.get(s.name)}） | 删除日：整条退役或在同一批改指本机持有者（§3.1 表就是处置表） |`)
}

console.log(`| facet | ci-probe 行号 | 读的是哪件退役面/测试件 | 删除日的处置 |`)
console.log('|---|---|---|---|')
for (const r of rows) console.log(r)
console.log(`\n现读合计：${rows.length} 处锚点，分布在 ${new Set(rows.map((r) => r.split('`')[1])).size} 把尺上。`)
