/* 量：expect device-guard 的变异里，涉及"两档路径词表"的 vs 钉其它安全性质的。只读。 */
import { readFileSync } from 'node:fs'
const L = readFileSync('android/ci-probe.mjs', 'utf8').split('\n')
const s = L.findIndex((l) => l === '  const mutations = [')
let e = -1
for (let i = s + 1; i < L.length; i++) if (L[i] === '  ]') { e = i; break }
const entries = []
let cur = null
for (let i = s + 1; i < e; i++) {
  if (L[i] === '    {' && cur === null) { cur = { a: i + 1, lines: [] }; continue }
  if (cur) { cur.lines.push(L[i]); if (L[i] === '    },' || L[i] === '    }') { cur.b = i + 1; entries.push(cur); cur = null } }
}
const PATH = /parseAnalysisPath|ANALYSIS_PATH_SLUGS|reconcileModelObservation|analysis\.path|analysisPath|appPath/
const MODEL = /assertModelIsolation|studio\/status|allowModel|studioProbe/
let dg = 0, path = 0, model = 0, other = 0
const pathList = [], modelList = []
for (const en of entries) {
  const body = en.lines.join('\n')
  if (!/expect:.*'device-guard'/.test(body) && !/expect: \[[^\]]*'device-guard'/.test(body)) continue
  dg++
  const name = (/name: '([^']*)'/.exec(body) || [])[1] || ''
  if (PATH.test(body)) { path++; pathList.push(`[${en.a}] ${name}`) }
  else if (MODEL.test(body)) { model++; modelList.push(`[${en.a}] ${name}`) }
  else other++
}
console.log(`expect device-guard 共 ${dg} 支`)
console.log(`  涉及两档路径词表（要退役/重指）：${path}`)
console.log(`  涉及模型闸但不涉路径（契约换源后可能保留）：${model}`)
console.log(`  钉其它安全性质（原样保留）：${other}`)
console.log('\n--- 路径词表那几支 ---')
pathList.forEach((x) => console.log('  ' + x))
console.log('\n--- 模型闸那几支 ---')
modelList.forEach((x) => console.log('  ' + x))
/* 固定输入里涉及三件的 */
const fixed = L.map((l, i) => ({ l, i })).filter((x) => /call: \(g\) => g\.(parseAnalysisPath|reconcileModelObservation|assertModelIsolation)/.test(x.l))
console.log(`\n固定输入 call 三件的条数：${fixed.length}`)
const byFn = {}
for (const f of fixed) { const m = /g\.(\w+)/.exec(f.l); byFn[m[1]] = (byFn[m[1]] || 0) + 1 }
console.log(JSON.stringify(byFn))