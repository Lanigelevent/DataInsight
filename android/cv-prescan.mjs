/* CV 预备：从台账现读「标题里带引擎面」的活格，逐条给删除日的去向候选（只读，不落盘）。 */
import { JUDGMENTS, expectedIds, retiredIds } from './judgment-registry.mjs'

const re = /引擎|health|\/exec|payload|清场|台账|supervisor|pid|端口|node|zip|脱敏|诊断包/i
const live = JUDGMENTS.filter((j) => re.test(j.title || '') && !j.retired)
const rid = new Set(retiredIds())
const stillLive = live.filter((j) => !rid.has(j.id))
const exp = new Set(expectedIds())

console.log(`台账 ${JUDGMENTS.length} 条 · 期望集 ${exp.size} 条 · 标题命中引擎面 ${stillLive.length} 条`)
const byStep = {}
for (const j of stillLive) (byStep[j.step] = byStep[j.step] || []).push(j)
for (const s of Object.keys(byStep).sort((a, b) => Number(a) - Number(b))) {
  console.log(`\n[第 ${s} 步] ${byStep[s].length} 格`)
  for (const j of byStep[s]) {
    console.log(`  ${j.id} 在期望集=${exp.has(j.id) ? '是' : '否'} · ${String(j.title).slice(0, 46)}`)
  }
}
