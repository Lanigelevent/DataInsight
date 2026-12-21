/* useReportVersions + 版本条的契约。
 *
 * 覆盖三件事：
 *   ① hook 的派生——current / history / activeText 在有无历史版本时都对
 *   ② pickVersion 的匹配规则（按正文认版本，不用下标）
 *   ③ describeVersionPreference 的降级——旧项目收上来的第一版没记偏好
 *
 * hook 里有状态的部分（useState + useEffect「生成新报告后退回当前版本」）
 * **测不到**：工程没有 jsdom，renderToStaticMarkup 只渲染一次，
 * 拿不到 setState 之后的结果。不为一条断言新增一个依赖——
 * 那部分由 typecheck 保接口、由「派生全对」保结果正确。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import {
  pickVersion,
  describeVersionPreference,
  useReportVersions,
  type ReportVersion,
} from '@/shared/hooks/useReportVersions'
import type { AnalysisProject } from '@/shared/lib/project'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

/** 探针：渲染一次把 hook 返回值摊出来（同 insight-flow-entry 的做法） */
let captured: ReturnType<typeof useReportVersions> | undefined
function Probe(props: { project: AnalysisProject | undefined }) {
  captured = useReportVersions(props.project)
  return h('div', null, 'ok')
}
const run = (project: AnalysisProject | undefined) => {
  captured = undefined
  renderToStaticMarkup(h(Probe, { project }))
  return captured
}

const project = (patch: Partial<AnalysisProject>): AnalysisProject =>
  ({
    id: 'p', name: 'p', datasetId: 'ds', createdAt: 1, updatedAt: 1000,
    industryId: 'general', typeId: 'standard', styleId: 'indepth',
    turns: [], targetChars: 1000,
    ...patch,
  }) as AnalysisProject

const version = (text: string, patch: Partial<ReportVersion> = {}): ReportVersion => ({
  text, styleId: 'indepth', typeId: 'standard',
  chars: text.length, savedAt: 900, isCurrent: false, ...patch,
})

say('== ① 没有历史版本时 ==')
{
  const f = run(project({ insight: '当前正文' }))
  ok('history 为空', f!.history.length === 0, '')
  ok('current 是当前版本', f!.current?.isCurrent === true && f!.current?.text === '当前正文', '')
  ok('activeText 就是当前正文', f!.activeText === '当前正文', f!.activeText)
  ok('没在翻历史', f!.isViewingHistory === false, '')
  ok('savedAt 用 updatedAt（版本条上"生成于"的唯一来源）', f!.current?.savedAt === 1000, String(f!.current?.savedAt))
}

say('\n== ② 没有报告时 ==')
{
  const f = run(project({}))
  ok('current 是 undefined', f!.current === undefined, '')
  ok('activeText 是空串（不渲染 null）', f!.activeText === '', JSON.stringify(f!.activeText))
  ok('没在翻历史', f!.isViewingHistory === false, '')
}

say('\n== ③ 有历史版本时 ==')
{
  const f = run(project({
    insight: 'V3 正文',
    insightStyleId: 'concise',
    savedReports: [
      { styleId: 'indepth', typeId: 'deepdive', chars: 31031, savedAt: 800, text: 'V2 正文' },
      { styleId: 'professional', typeId: 'standard', chars: 1200, savedAt: 700, text: 'V1 正文' },
    ],
  }))
  ok('历史按原顺序（新的在前）', f!.history.map((v) => v.text).join(',') === 'V2 正文,V1 正文',
    f!.history.map((v) => v.text).join(','))
  ok('历史项都不是当前版本', f!.history.every((v) => !v.isCurrent), '')
  ok('历史项保留收旧版时记的偏好', f!.history[0]?.styleId === 'indepth' && f!.history[0]?.typeId === 'deepdive', '')
  ok('current 记的是生成它时的偏好（concise）', f!.current?.styleId === 'concise', f!.current?.styleId)
  ok('activeText 仍是当前正文（默认看最新）', f!.activeText === 'V3 正文', f!.activeText)
  ok('onView 是函数', typeof f!.onView === 'function', '')
}

say('\n== ④ pickVersion：按正文认版本 ==')
{
  const cur = version('当前', { isCurrent: true, savedAt: 1000 })
  const old = version('旧版', { savedAt: 800 })
  ok('viewingText 为 undefined → 不翻历史',
    pickVersion([cur, old], undefined) === undefined, '')
  ok('按正文认得出旧版', pickVersion([cur, old], '旧版') === old, '')
  ok('按正文认得出当前版', pickVersion([cur, old], '当前') === cur, '')
  ok('正文不在列表里 → undefined（不渲染别人的版本）',
    pickVersion([cur, old], '不存在的正文') === undefined, '')
  // 为什么不用下标：生成新报告会在历史头部插一条，下标全体漂移一位
  ok('列表头部插入新历史后，旧正文仍认得到原来那条',
    pickVersion([cur, version('更新', { savedAt: 900 }), old], '旧版') === old, '')
}

say('\n== ⑤ describeVersionPreference 的降级 ==')
{
  ok('有记录 → 「风格 · 类型」',
    describeVersionPreference(version('x', { styleId: 'indepth', typeId: 'deepdive' })) === '深度长文 · 专题深挖',
    describeVersionPreference(version('x', { styleId: 'indepth', typeId: 'deepdive' })))
  ok('只有风格', describeVersionPreference(version('x', { styleId: 'concise', typeId: '' })) === '简明扼要',
    describeVersionPreference(version('x', { styleId: 'concise', typeId: '' })))
  // 旧项目收上来的第一版：收旧版的代码上线前生成的报告，两个 id 都是空
  ok('两个 id 都空 → 「偏好未记录」',
    describeVersionPreference(version('x', { styleId: '', typeId: '' })) === '偏好未记录',
    describeVersionPreference(version('x', { styleId: '', typeId: '' })))
  ok('id 是库里没有的值 → 同样降级（不显示 undefined）',
    describeVersionPreference(version('x', { styleId: 'no-such', typeId: 'no-such' })) === '偏好未记录',
    describeVersionPreference(version('x', { styleId: 'no-such', typeId: 'no-such' })))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
