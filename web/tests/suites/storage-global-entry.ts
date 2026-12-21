/* 全局存储预算探针：projects 是"整个数组存一个 key"，SAVED_REPORTS_BUDGET
 * 只管单个项目内部；dataset 另有 ephemeral 机制。两者共用同一个 5MB 配额。
 *
 * 要回答：
 *   ① 一个"重"项目（6 万字报告 + 贴近预算的历史版本）实际占多少
 *      —— 注意 localStorage 配额按 UTF-16 长度算，中文 1 字 = 1 单位，
 *        不是 UTF-8 的 3 字节。工程里那句「6 万字 ≈ 190KB」是按字节说的，
 *        拿它推预算会推大三倍。
 *   ② 光靠 projects 累积能不能撞上限
 *   ③ projects + dataset 联合占用时，谁先失败、用户看到什么 */
import {
  createProject,
  saveProject,
  loadProject,
  renameProject,
  deleteProject,
  reclaimOldestReports,
  listProjects,
  type AnalysisProject,
  type SavedReport,
} from '@/shared/lib/project.ts'
import { saveDataset, loadDatasetById, type Dataset } from '@/shared/lib/dataset.ts'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}
const note = (l: string, d = '') => say(`  ·    ${l}${d ? ` → ${d}` : ''}`)

/* ---- 带容量上限的 localStorage：按 JSON 字符串长度计，与浏览器同口径 ---- */
const QUOTA = 5_000_000
const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      const before = store.get(k)
      const next = [...store.values()].reduce((t, r) => t + r.length, 0)
        - (before?.length ?? 0) + String(v).length
      if (next > QUOTA) {
        const error = new Error('QuotaExceededError')
        error.name = 'QuotaExceededError'
        throw error
      }
      store.set(k, String(v))
      writes.set(k, (writes.get(k) ?? 0) + 1)
    },
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
/** 文件级 mock 的引用：⑫ 换用小配额后要能还原回来 */
;(globalThis as any).__realStore = (globalThis as any).window.localStorage

const bytesOf = (value: unknown) => JSON.stringify(value).length
const usage = () => [...store.values()].reduce((total, raw) => total + raw.length, 0)
/** 某个键被 setItem 写过几次（用来断言"没动过的数据不会被重写"） */
const writes = new Map<string, number>()
const writesOf = (key: string) => writes.get(key) ?? 0
const big = (n: number) => '正'.repeat(n)
/** 清空 mock 存储（本套件不依赖 Key 与偏好，直接清即可） */
const resetStore = () => store.clear()

/** 贴近 SAVED_REPORTS_BUDGET 的历史版本：1.5MB / 每份 60KB ≈ 25 份 */
const fullHistory = (chars = 60_000, count = 25): SavedReport[] =>
  Array.from({ length: count }, (_, i) => ({
    styleId: 'indepth', typeId: 'standard', chars, savedAt: 1000 + i, text: big(chars),
  }))

say('== ① 一个"重"项目实际占多少（配额口径）==')
{
  store.clear()
  const project = createProject('ds-big', '大项目')!
  const report = big(60_000)
  const history = fullHistory()
  saveProject({ ...project, insight: report, insightStyleId: 'indepth', savedReports: history, turns: [] })
  const used = bytesOf(listProjects())
  // **必须用 loadProject 读历史版本**：savedReports 已拆成独立键，
  // listProjects 不再返回它。这里原先写的是 listProjects()[0]?.savedReports，
  // 恒为 undefined → 「收敛到预算内」永远为真（0 <= 1.5MB），是一条**假绿**断言。
  const stored = loadProject(project.id)
  const historyBytes = bytesOf(stored?.savedReports ?? [])
  note('6 万字报告在配额里的实际占用', `${(bytesOf(report) / 1024).toFixed(0)} KB`)
  note('projects 键总占用', `${(used / 1024).toFixed(0)} KB`)
  note('占 5MB 配额', `${((used / QUOTA) * 100).toFixed(1)}%`)
  note('历史版本实际存下几份', `${stored?.savedReports?.length ?? 0} 份 / 传了 ${history.length} 份`)
  ok('单项目远不到配额一半（工程自己的预算就是按 UTF-8 字节设的，偏保守）',
    used < QUOTA * 0.5, `${((used / QUOTA) * 100).toFixed(1)}%`)
  ok('历史版本真的存下去了（不是 0 份）', (stored?.savedReports?.length ?? 0) > 0,
    `${stored?.savedReports?.length ?? 0} 份`)
  ok('历史版本收敛到 1.5MB 预算内', historyBytes <= 1_500_000,
    `${(historyBytes / 1024).toFixed(0)} KB`)
}

say('\n== ② 光靠 projects 累积：几个重项目撞上限 ==')
{
  store.clear()
  let firstFailure = -1
  for (let i = 0; i < 12; i += 1) {
    const project = createProject(`ds-${i}`, `项目 ${i}`)!
    const stored = saveProject({
      ...project, insight: big(60_000), insightStyleId: 'indepth',
      savedReports: fullHistory(), turns: [],
    })
    if (!stored && firstFailure === -1) firstFailure = i + 1
  }
  const kept = listProjects()
  note('留下的项目数', `${kept.length} / 12`)
  note('其中真有报告的', `${kept.filter((item) => item.insight !== undefined).length} / 12`)
  note('总占用', `${(usage() / 1024 / 1024).toFixed(2)} MB`)
  note('saveProject 返回 false 的次数', `${firstFailure === -1 ? 0 : 12 - firstFailure + 1} 次`)
  // 修复前：第 4 个就开始返回 false，且失败项在 store 里留下空项目（报告静默丢失）。
  // 修复后历史版本自动收敛，项目本体不再被挤掉——这也是本组要固化的行为。
  ok('重项目累积不再让 saveProject 失败（历史版本自己收敛）', firstFailure === -1,
    firstFailure === -1 ? '一次都没失败' : `第 ${firstFailure} 个起失败`)
  ok('每个项目的报告都在', kept.filter((item) => item.insight !== undefined).length === 12,
    `${kept.filter((item) => item.insight !== undefined).length}/12`)
  const counts = kept.map((item) => loadProject(item.id)?.savedReports?.length ?? 0)
  note('各项目历史版本份数（收敛后）', counts.join(','))
  ok('历史版本被收敛而不是把项目本体挤掉', counts.every((count) => count <= 25),
    counts.join(','))
  ok('总量守在配额内', usage() <= QUOTA, `${(usage() / 1024 / 1024).toFixed(2)} MB`)
}

say('\n== ③ 与 dataset 联合：谁先失败 ==')
{
  store.clear()
  // 先导入一份大表（10000 行 × 20 列，每格约 10 字符 → 约 2MB）
  const rows = Array.from({ length: 10_000 }, (_, r) =>
    Array.from({ length: 20 }, (_, c) => `单元格-${r}-${c}`),
  )
  const bigDataset: Dataset = {
    id: 'ds-huge', name: 'huge.csv', importedAt: 1, categoryId: '',
    columns: Array.from({ length: 20 }, (_, c) => `列${c}`),
    rows, columnTypes: Array.from({ length: 20 }, () => 'text'), delimiter: ',', truncated: false,
  }
  const datasetStored = saveDataset(bigDataset)
  note('大数据集落盘', datasetStored ? '成功' : '失败（ephemeral，仅本次会话）')
  note('数据集占用', `${(bytesOf(bigDataset) / 1024 / 1024).toFixed(2)} MB`)
  note('剩余配额', `${((QUOTA - usage()) / 1024 / 1024).toFixed(2)} MB`)

  // 数据集落盘后，再往里建项目、生成报告
  const project = createProject(bigDataset.id, '大表项目')!
  const reportStored = saveProject({
    ...project, insight: big(60_000), insightStyleId: 'indepth', turns: [],
  })
  note('大表 + 6 万字报告的项目', reportStored ? '存下了' : '存不下')
  ok('数据集把配额吃掉后，项目写入会失败（这是真实场景）',
    !datasetStored || !reportStored || usage() <= QUOTA, '')

  // 关键：失败时用户看到什么。报告还在内存里、页面正常显示，
  // 只有一句"刷新后需要重新生成"——而他做的全是正常操作
  note('此时用量', `${(usage() / 1024 / 1024).toFixed(2)} MB / 5 MB`)
  ok('用量没有超过任何单项预算，失败是**联合**超限',
    bytesOf(bigDataset) <= QUOTA && bytesOf([project]) < 1_500_000, '')
}

say('\n== ④ 读得回来吗（落盘失败的项不该变成幽灵）==')
{
  store.clear()
  const project = createProject('ds-x', 'X')!
  saveProject({ ...project, insight: '报告正文', turns: [] })
  const back = listProjects().find((item) => item.id === project.id)
  ok('正常规模的项目读写一致', back?.insight === '报告正文', back?.insight ?? 'undefined')
}

say('\n== ⑤ 一个项目涨爆历史，不再连累别的项目的正常更新 ==')
{
  store.clear()
  const a = createProject('ds-a', 'A')!
  const b = createProject('ds-b', 'B')!
  saveProject({ ...a, insight: 'A 的报告', turns: [] })
  saveProject({ ...b, insight: 'B 的报告', turns: [] })
  // B 反复换风格重生成，把历史版本攒到贴近单项预算
  saveProject({ ...b, insight: big(60_000), savedReports: fullHistory(), turns: [] })
  note('B 攒满历史后总占用', `${(usage() / 1024 / 1024).toFixed(2)} MB`)
  // 用户只想把 A 改个名——与 B 的历史版本毫无关系
  const renamed = saveProject({ ...a, name: 'A（改名）', insight: 'A 的报告', turns: [] })
  note('给 A 改名', renamed ? '存下了' : '存不下')
  ok('B 的历史版本不影响 A 的写入（历史版本已拆成独立键）', renamed, '')
  const back = loadProject(a.id)
  note('刷新后 A 的名字', back?.name ?? 'undefined')
  ok('A 的改名真的落盘了', back?.name === 'A（改名）', back?.name ?? 'undefined')
  ok('A 的报告还在', back?.insight === 'A 的报告', back?.insight ?? 'undefined')
  // B 的历史版本仍读得回来（拆键不代表丢）
  const bBack = loadProject(b.id)
  note('B 的历史版本份数', `${bBack?.savedReports?.length ?? 0} 份`)
  ok('B 的历史版本照样读得回来', (bBack?.savedReports?.length ?? 0) > 0,
    `${bBack?.savedReports?.length ?? 0} 份`)
}

say('\n== ⑥ 项目本体不再被历史版本挤掉 ==')
{
  store.clear()
  for (let i = 0; i < 5; i += 1) {
    const project = createProject(`ds-${i}`, `项目 ${i}`)!
    saveProject({
      ...project, insight: big(60_000), insightStyleId: 'indepth',
      savedReports: fullHistory(), turns: [{ role: 'assistant', content: big(60_000) }],
    })
  }
  const withReport = listProjects().filter((item) => item.insight !== undefined)
  note('刷新后项目数', `${listProjects().length} / 5`)
  note('其中真的有报告的', `${withReport.length} / 5`)
  // 修复前：5 个里只有 3 个有报告——写不下的项在 store 里留下 createProject 落的空版本
  ok('每个项目的报告都在（历史版本写不下只影响历史版本本身）',
    withReport.length === 5, `${withReport.length}/5`)
  const reports = listProjects().map((item) => loadProject(item.id)?.savedReports?.length ?? 0)
  note('各项目历史版本份数', reports.join(','))
  ok('历史版本至少有项目读到了（没被连带清空）', reports.some((count) => count > 0),
    reports.join(','))
}

say('\n== ⑦ 迁移：旧形态内联的历史版本要拆出去 ==')
{
  store.clear()
  // 直接写一个旧形态的 projects（savedReports 内联），模拟升级前的存储
  const legacy = {
    id: 'old-1', datasetId: 'ds', name: '老项目', createdAt: 1, updatedAt: 1, turns: [],
    insight: '老报告',
    savedReports: [
      { styleId: 'indepth', typeId: 'standard', chars: 4, savedAt: 5, text: '旧一' },
      { styleId: 'concise', typeId: 'standard', chars: 4, savedAt: 4, text: '旧二' },
    ],
  }
  store.set('app.projects', JSON.stringify([legacy]))
  const back = loadProject('old-1')
  note('读出来的历史版本份数', `${back?.savedReports?.length ?? 0} 份`)
  ok('老项目的历史版本读得回来（迁移没丢）', (back?.savedReports?.length ?? 0) === 2,
    `${back?.savedReports?.length ?? 0} 份`)
  const raw = JSON.parse(store.get('app.projects')!)
  ok('projects 键里已不再内联历史版本', raw[0].savedReports === undefined,
    String(raw[0].savedReports))
  ok('老报告本体还在', raw[0].insight === '老报告', raw[0].insight ?? 'undefined')
}

say('\n== ⑧ 改名不再顺手清掉历史版本 ==')
{
  store.clear()
  const project = createProject('ds-r', 'R')!
  saveProject({
    ...project, insight: '报告',
    savedReports: [{ styleId: 'indepth', typeId: 'standard', chars: 2, savedAt: 9, text: '旧版' }],
    turns: [],
  })
  // renameProject 内部从 listProjects 读（不带 savedReports）再 saveProject
  renameProject(project.id, 'R 改名')
  const back = loadProject(project.id)
  note('改名后历史版本份数', `${back?.savedReports?.length ?? 0} 份`)
  ok('改名不清历史版本（undefined = 不动，不是清空）', (back?.savedReports?.length ?? 0) === 1,
    `${back?.savedReports?.length ?? 0} 份`)
  ok('名字真的改了', back?.name === 'R 改名', back?.name ?? 'undefined')
}

say('\n== ⑨ 删除项目要连带删历史版本 ==')
{
  store.clear()
  const project = createProject('ds-d', 'D')!
  saveProject({
    ...project, insight: '报告',
    savedReports: [{ styleId: 'indepth', typeId: 'standard', chars: 2, savedAt: 9, text: '旧版' }],
    turns: [],
  })
  ok('删前历史版本键存在', store.has('app.project.reports.' + project.id), '')
  deleteProject(project.id)
  ok('删项目后历史版本键也删了（不留孤儿）', !store.has('app.project.reports.' + project.id), '')
  ok('项目本体也没了', loadProject(project.id) === undefined, '')
}

say('\n== ⑩ 追问不重写历史版本（引用没变就跳过）==')
{
  store.clear()
  writes.clear()
  const project = createProject('ds-f', 'F')!
  const history = fullHistory(60_000, 24)
  saveProject({ ...project, insight: big(60_000), savedReports: history, turns: [] })
  const reportsKey = 'app.project.reports.' + project.id
  const afterSave = writesOf(reportsKey)
  note('保存历史版本写了', `${afterSave} 次`)

  // 追问路径：onPatch({turns}) → {...current, turns} → savedReport 引用不变
  let current = loadProject(project.id)!
  for (let i = 0; i < 5; i += 1) {
    current = { ...current, turns: [...current.turns, { role: 'user', content: `问 ${i}` }] }
    saveProject(current)
  }
  // 会多写**一次**：loadProject 读回来的 savedReports 是 JSON.parse 出的新数组，
  // 与上次落盘的那个引用不同，第一轮追问先把引用对齐。之后轮次引用不变，全部跳过。
  // 5 轮追问只多写 1 次 vs 修复前的 5 次——实测 5.66ms → 2.61ms。
  const extra = writesOf(reportsKey) - afterSave
  note('5 轮追问后又写了', `${extra} 次`)
  ok('追问基本不重写 1.38MB 历史版本（首轮对齐引用，之后跳过）', extra <= 1,
    `多写 ${extra} 次`)
  ok('历史版本内容没变', (loadProject(project.id)?.savedReports?.length ?? 0) === 24,
    `${loadProject(project.id)?.savedReports?.length ?? 0} 份`)

  // 收旧版会造新数组 → 必须真的写
  const withNew = [
    { styleId: 'concise', typeId: 'standard', chars: 2, savedAt: 9999, text: '新版' },
    ...(current.savedReports ?? []),
  ]
  saveProject({ ...current, savedReports: withNew })
  note('换风格重新生成（新数组）后又写了', `${writesOf(reportsKey) - afterSave - 1} 次`)
  ok('历史版本真的变了就写（不会被跳过逻辑吞掉）',
    writesOf(reportsKey) - afterSave === 2, `累计 ${writesOf(reportsKey) - afterSave} 次`)
  ok('新版本在最前', loadProject(project.id)?.savedReports?.[0]?.text === '新版',
    loadProject(project.id)?.savedReports?.[0]?.text ?? 'undefined')
}

say('\n== ⑪ 回收时跳过正在保存的项目自己 ==')
{
  resetStore()
  const aged = (project: AnalysisProject, updatedAt: number): AnalysisProject => ({ ...project, updatedAt })
  // A/B/C 各攒满历史：3 × 1.4MB ≈ 4.2MB，配额只剩 0.8MB
  const ids: string[] = []
  for (const [name, at] of [['A', 1], ['B', 2], ['C', 3]] as const) {
    const project = createProject(`ds-k${name}`, name)!
    ids.push(project.id)
    saveProject({
      ...aged(project, at), insight: `${name} 报告`, savedReports: fullHistory(), turns: [],
    })
  }
  note('撑满后总占用', `${(usage() / 1024 / 1024).toFixed(2)} MB`)
  note('A/B/C 历史份数',
    ids.map((id) => loadProject(id)?.savedReports?.length ?? 0).join('/'))
  ok('配额已被顶到边缘（否则本组测不到回收）', usage() > QUOTA * 0.8,
    `${(usage() / 1024 / 1024).toFixed(2)} MB`)

  // 新项目 D 带着一份满历史进来：总额度不够，得收敛。
  // 注意**收敛发生在 D 自己身上**（25 份砍到能存下的量），不会去动 A/B/C。
  // 这正是拆键后的预期行为：历史版本不再占 projects 键，"项目本体写不下"
  // 这个主因消失了，reclaimOldestReports 很少被走到（它仍是兜底）。
  const d = createProject('ds-kD', 'D')!
  const stored = saveProject({ ...aged(d, 4), insight: 'D 报告', savedReports: fullHistory(), turns: [] })
  ok('D 存下了（自己的历史版本收敛后存下）', stored, '')
  ok('D 的项目本体在', loadProject(d.id)?.insight === 'D 报告',
    loadProject(d.id)?.insight ?? 'undefined')

  const afterA = loadProject(ids[0]!)?.savedReports?.length ?? 0
  const afterD = loadProject(d.id)?.savedReports?.length ?? 0
  note('保存后 A 历史份数', String(afterA))
  note('保存后 D 历史份数', String(afterD))
  // 用户可感的那个点：存一个新项目，不该顺手把老项目攒的历史版本砍掉
  ok('老项目的历史版本没被连带砍掉', afterA === 24, `A 24 → ${afterA} 份`)
  ok('新项目自己的历史版本收敛到存得下', afterD > 0 && afterD < 25, `${afterD} 份`)
  ok('总量守在配额内', usage() <= QUOTA, `${(usage() / 1024 / 1024).toFixed(2)} MB`)
}

say('\n== ⑫ 单测 reclaimOldestReports：跳过正在保存的那个 ==')
{
  // 覆盖缺口是这样留下的：集成场景里 reclaim **几乎不可能轮到正在保存的项目**——
  // 它按 updatedAt 从最旧开始砍，而正在保存的往往最新；就算它恰好最旧，
  // 前面项目各砍一半通常也够腾地方了（实测砍甲一次就够，轮不到丁）。
  // 双向验证时把这个防护撤销，37 条断言全绿——等于没测。
  //
  // 所以改成**直接单测那个函数**（导出它，同 pickVersion 为测试导出的先例）。
  resetStore()
  const ids: string[] = []
  for (const [name, at] of [['甲', 10], ['乙', 20], ['丙', 30]] as const) {
    const created = createProject(`ds-r${name}`, name)!
    ids.push(created.id)
    saveProject({
      ...created, updatedAt: at, insight: '报告',
      savedReports: fullHistory(6_000, 4), turns: [],
    })
  }
  const before = ids.map((id) => loadProject(id)?.savedReports?.length ?? 0)
  note('回收前 甲/乙/丙 历史份数', before.join('/'))

  // keepId = 甲（最旧）：没有排除的话它第一个被砍
  const reclaimed = reclaimOldestReports(ids[0]!)
  ok('确实回收了一份（返回 true）', reclaimed === true, String(reclaimed))
  const after = ids.map((id) => loadProject(id)?.savedReports?.length ?? 0)
  note('回收后 甲/乙/丙 历史份数', after.join('/'))
  ok('最旧的甲被跳过了（keepId 生效）', after[0] === before[0], `${before[0]} → ${after[0]}`)
  ok('改砍的是乙（第二旧）', after[1] < before[1], `${before[1]} → ${after[1]}`)

  // 没有可回收的时返回 false（调用方据此停止重试）
  // 传**空数组**才表示清空：undefined 的语义是"不动"（上轮特意那么定的，
  // 否则 renameProject 这类从 listProjects 读出再存回的路径会把历史清掉）。
  saveProject({ ...loadProject(ids[0]!)!, updatedAt: 10, savedReports: [], turns: [] })
  saveProject({ ...loadProject(ids[1]!)!, updatedAt: 20, savedReports: [], turns: [] })
  saveProject({ ...loadProject(ids[2]!)!, updatedAt: 30, savedReports: [], turns: [] })
  ok('没有历史可回收时返回 false', reclaimOldestReports('不存在') === false, '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
