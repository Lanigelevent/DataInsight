/* 报告历史版本：数据层契约。
 *
 * 覆盖三件事：
 *   ① 收旧版的时序——用"生成那份报告时的偏好"标注，不是收旧版那一刻的当前偏好
 *      （用户"换成 concise 再重新生成"时，被收走的上一版其实是 indepth 生成的）
 *   ② 体积收敛——按总字节丢最旧的，不是按份数
 *   ③ 只在新旧确实不同时收——重复点"重新生成"不该堆一模一样的版本
 *
 * 收旧版的编排在 useInsightFlow 里（要跑 React），这里验它依赖的数据层与判据。 */
import {
  createProject,
  saveProject,
  loadProject,
  type AnalysisProject,
  type SavedReport,
} from '@/shared/lib/project.ts'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

/** 复刻 hook 里"收旧版"的判据（React 编排不在这里跑，判据必须一致） */
function archive(
  current: AnalysisProject,
  nextReport: string,
  nowStyle: string,
  nowType: string,
): Partial<AnalysisProject> {
  const previous = current.insight
  const savedReports =
    previous !== undefined && previous !== nextReport
      ? [
          {
            styleId: current.insightStyleId ?? '',
            typeId: current.insightTypeId ?? '',
            chars: previous.length,
            savedAt: Date.now(),
            text: previous,
          } satisfies SavedReport,
          ...(current.savedReports ?? []),
        ]
      : current.savedReports
  return {
    insight: nextReport,
    insightStyleId: nowStyle,
    insightTypeId: nowType,
    savedReports,
    turns: [{ role: 'assistant', content: nextReport }],
  }
}

const big = (n: number) => '正'.repeat(n)

say('== ① 收旧版用的是"生成时"的偏好 ==')
{
  const p = createProject('ds', 'p1')!
  // 第一次生成：indepth
  let cur: AnalysisProject = { ...p, ...archive(p, 'V1 正文', 'indepth', 'standard') }
  saveProject(cur)
  // 用户换成 concise，重新生成
  cur = { ...cur, ...archive(cur, 'V2 正文', 'concise', 'standard') }
  saveProject(cur)
  const saved = cur.savedReports ?? []
  ok('旧版被收进历史', saved.length === 1, `${saved.length} 份`)
  ok('旧版标注的是 indepth（生成它时的偏好）', saved[0]?.styleId === 'indepth', saved[0]?.styleId)
  ok('新版标注的是 concise（当前偏好）', cur.insightStyleId === 'concise', cur.insightStyleId)
  ok('旧版正文是 V1', saved[0]?.text === 'V1 正文', saved[0]?.text?.slice(0, 12))
  ok('对话重置为只有新报告', cur.turns.length === 1 && cur.turns[0].content === 'V2 正文', '')
}

say('\n== ② 新旧相同不收（重复点重新生成）==')
{
  const p = createProject('ds', 'p2')!
  let cur: AnalysisProject = { ...p, ...archive(p, '同一份', 'indepth', 'standard') }
  saveProject(cur)
  cur = { ...cur, ...archive(cur, '同一份', 'indepth', 'standard') }
  saveProject(cur)
  ok('内容相同则历史不增长', (cur.savedReports ?? []).length === 0, `${(cur.savedReports ?? []).length} 份`)
}

say('\n== ③ 历史按 savedAt 降序（新的在前）==')
{
  const p = createProject('ds', 'p3')!
  let cur: AnalysisProject = { ...p }
  for (const v of ['A', 'B', 'C']) {
    cur = { ...cur, ...archive(cur, `${v} 正文`, 'indepth', 'standard') }
    // 让 savedAt 有区分度
    for (const s of cur.savedReports ?? []) s.savedAt += 1
  }
  saveProject(cur)
  const saved = cur.savedReports ?? []
  ok('收了 2 份历史', saved.length === 2, `${saved.length} 份`)
  ok('最新生成的在前', saved[0]?.text.startsWith('B'), saved.map(s => s.text.slice(0, 1)).join(','))
}

say('\n== ④ 体积收敛：按总字节丢最旧的 ==')
{
  const p = createProject('ds', 'p4')!
  // 每份 400KB：预算 1.5MB → 只能留 3 份（第 4 份会把总量推过线）
  const huge = big(400_000)
  const withMany: AnalysisProject = {
    ...p,
    insight: huge,
    savedReports: Array.from({ length: 6 }, (_, i) => ({
      styleId: 'indepth', typeId: 'standard', chars: huge.length, savedAt: 1000 - i, text: huge,
    })),
  }
  const stored = saveProject(withMany)
  ok('存得下（6 份会被收敛）', stored, '')
  const back = loadProject(p.id)
  const kept = back?.savedReports ?? []
  ok('收敛到预算内', kept.length < 6, `${kept.length} 份`)
  const bytes = kept.reduce((t, s) => t + s.text.length + 200, 0)
  ok('总量不超过 1.5MB 预算', bytes <= 1_500_000, `${(bytes / 1024).toFixed(0)} KB`)
  ok('保留的是最新的几份', kept[0]?.savedAt === 1000, `最新 savedAt=${kept[0]?.savedAt}`)
}

say('\n== ⑤ 小数据不受收敛影响 ==')
{
  const p = createProject('ds', 'p5')!
  const small = big(3608)   // 50 样本的目标篇幅中位数
  const many: AnalysisProject = {
    ...p, insight: small,
    savedReports: Array.from({ length: 5 }, (_, i) => ({
      styleId: 'indepth', typeId: 'standard', chars: small.length, savedAt: 500 - i, text: small,
    })),
  }
  saveProject(many)
  const kept = loadProject(p.id)?.savedReports ?? []
  ok('中位规模存 5 份一份不丢', kept.length === 5, `${kept.length}/5`)
}

say('\n== ⑥ 没有历史时不写这个字段（不污染旧项目）==')
{
  const p = createProject('ds', 'p6')!
  saveProject({ ...p, insight: 'x', turns: [] })
  const back = loadProject(p.id)
  ok('旧形态项目读出来没有 savedReports', back?.savedReports === undefined, String(back?.savedReports))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
