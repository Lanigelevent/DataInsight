/* 盘点：expect / stillGreen 里点名已整条退役 facet 的变异（锚点有效但靶尺不存在 ⇒ 必然"没有变红"）。
 * 只读，不改盘。顺带核主树干净。 */
import { readFileSync } from 'node:fs'

const P = 'android/ci-probe.mjs'
const L = readFileSync(P, 'utf8').split('\n')
/* 已整条退役的 facet。批 CU（2026-11-15）追加两把：payload 面退役后它们量的对象
 * （app.zip / 入库标记 / 打包范围口径）都不在场了。名单要随每次退役同批加，
 * 否则这支盘点会对着新退役的尺给假绿——下面那条通用兜底就是为这一点补的。 */
const RETIRED = ['probe-watchdog', 'engine-cycle-safety', 'cycle-evidence',
  'payload-single-source', 'payload-marker']

/* 现读活尺名单（CHECKS 数组里的 id） */
const cS = L.findIndex((l) => l.startsWith('const CHECKS = ['))
const cE = L.findIndex((l, i) => i > cS && l === ']')
const live = new Set()
for (let i = cS; i < cE; i++) { const m = L[i].match(/^    id: '([a-z0-9-]+)',/) ; if (m) live.add(m[1]) }
console.log(`活尺 ${live.size} 把；退役 ${RETIRED.length} 把是否真的不在名单里：${RETIRED.map((r) => `${r}=${live.has(r)}`).join(' ')}`)

const s = L.findIndex((l) => l === '  const mutations = [')
let e = -1
for (let i = s + 1; i < L.length; i++) if (L[i] === '  ]') { e = i; break }
const entries = []
let cur = null
for (let i = s + 1; i < e; i++) {
  if (L[i] === '    {' && cur === null) { cur = { a: i + 1, lines: [] }; continue }
  if (cur) { cur.lines.push(L[i]); if (L[i] === '    },' || L[i] === '    }') { cur.b = i + 1; entries.push(cur); cur = null } }
}
const hits = []
for (const en of entries) {
  const body = en.lines.join('\n')
  const name = (/name: '([^']*)'/.exec(body) || [])[1] || '(无名)'
  const exp = (/expect: (\[[^\]]*\]|'[^']*')/.exec(body) || [])[1] || ''
  const sg = (/stillGreen: (\[[^\]]*\])/.exec(body) || [])[1] || ''
  const bad = RETIRED.filter((r) => exp.includes(`'${r}'`) || sg.includes(`'${r}'`))
  /* 通用兜底：expect **与 stillGreen** 里任何不在活尺名单上的名字都要报。
   * 原来只查 expect，于是"stillGreen 指着一把已退役的尺"只能靠上面那份手抄名单发现——
   * 名单漏加一把就是假绿（批 CU 退役两把时现读发现的缺口）。 */
  const names = (t) => [...t.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1])
  const unknown = [...new Set([...names(exp), ...names(sg)])].filter((x) => !live.has(x))
  if (bad.length || unknown.length) hits.push({ en, name, exp, sg, bad, unknown })
}
console.log(`\n切出 ${entries.length} 支；expect/stillGreen 有问题的 ${hits.length} 支：`)
for (const h of hits) {
  console.log(`\n[${h.en.a}..${h.en.b}] ${h.name}`)
  console.log(`   expect: ${h.exp}   stillGreen: ${h.sg || '(无)'}`)
  console.log(`   退役尺: ${h.bad.join(',') || '无'}   不在活名单: ${h.unknown.join(',') || '无'}`)
  const ap = h.en.lines.find((l) => l.includes('patch(dir,'))
  if (ap) console.log(`   靶: ${ap.trim().slice(0, 130)}`)
}