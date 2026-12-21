/* 保存路径的性能成本：追问 / 生成 / 改名都走 saveProject，
 * 而它每跑一次就要 JSON.parse + JSON.stringify **整个 projects 数组**
 * ——数组里含着全部项目的报告正文。
 *
 * 要量的是一次保存随"本机攒了多少报告"怎么涨。如果涨得离谱，
 * 高频操作（每轮追问都写一次）就会让页面卡。 */
import {
  createProject,
  saveProject,
  loadProject,
  renameProject,
  listProjects,
} from '@/shared/lib/project.ts'

const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

const big = (n: number) => '正'.repeat(n)
/** 计时：跑 enough 次取平均，避开单次抖动 */
const bench = (label: string, fn: () => void, enough = 30) => {
  fn()   // 预热
  const start = performance.now()
  for (let i = 0; i < enough; i += 1) fn()
  const cost = (performance.now() - start) / enough
  say(`  ${label}: ${cost.toFixed(2)} ms/次`)
  return cost
}

say('== 一次保存的成本随本机报告总量怎么涨 ==')
for (const count of [1, 3, 5, 8]) {
  store.clear()
  const ids: string[] = []
  for (let i = 0; i < count; i += 1) {
    const project = createProject(`ds-${i}`, `项目 ${i}`)!
    ids.push(project.id)
    saveProject({
      ...project, insight: big(60_000), insightStyleId: 'indepth',
      turns: [{ role: 'assistant', content: big(60_000) }],
    })
  }
  const target = loadProject(ids[0]!)!
  const bytes = JSON.stringify(listProjects()).length
  const rename = bench(`  ${count} 个项目 × 6 万字（projects 键 ${(bytes / 1024).toFixed(0)} KB）`, () => {
    renameProject(ids[0]!, `改名 ${Math.random()}`)
  })
  // 追问走的是 onPatch({turns}) → saveProject，同一路径
  const save = bench('  └ 追问一次（saveProject 同路径）', () => {
    saveProject({ ...target, turns: [...target.turns, { role: 'user', content: '问一句' }] })
  })
  if (count === 8) {
    say(`  · 8 个项目时：改名 ${rename.toFixed(2)} ms、保存 ${save.toFixed(2)} ms`)
  }
}

say('\n== 报告体量对保存成本的影响（项目数固定为 1）==')
{
  store.clear()
  const project = createProject('ds-len', '长度')!
  for (const chars of [3_608, 60_000, 120_000]) {
    saveProject({
      ...project, insight: big(chars),
      turns: [{ role: 'assistant', content: big(chars) }],
    })
    const cost = bench(`  ${chars.toLocaleString()} 字报告`, () => {
      saveProject({
        ...project, insight: big(chars),
        turns: [{ role: 'assistant', content: big(chars) }],
      })
    })
    if (chars === 120_000) say(`  · 12 万字：${cost.toFixed(2)} ms/次保存`)
  }
}

say('\n== 历史版本不再拖慢列表（拆键后的收益）==')
{
  store.clear()
  const project = createProject('ds-hist', '历史')!
  const history = Array.from({ length: 24 }, (_, i) => ({
    styleId: 'indepth', typeId: 'standard', chars: 60_000, savedAt: 1000 + i, text: big(60_000),
  }))
  saveProject({ ...project, insight: big(60_000), savedReports: history, turns: [] })
  const listCost = bench('  listProjects（列表页每次渲染都调）', () => { listProjects() })
  const loadCost = bench('  loadProject（详情页入口）', () => { loadProject(project.id) })
  const total = [...store.values()].reduce((t, r) => t + r.length, 0)
  say(`  · 本机总占用 ${(total / 1024 / 1024).toFixed(2)} MB`)
  say(`  · listProjects ${listCost.toFixed(2)} ms（不碰历史版本）、loadProject ${loadCost.toFixed(2)} ms`)
  say(`  · 若历史版本还内联在 projects 里，列表页每次都要多 parse ${(
    JSON.stringify(history).length / 1024 / 1024
  ).toFixed(2)} MB`)
}
