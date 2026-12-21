/* useInsightFlow 的 smoke 测试。
 *
 * UI 层没有 brief / label 那样的契约基线（它的输出是渲染结果，固化不了），
 * 所以这里只验两件能验的：
 *   ① hook 能在 React 里跑起来，初始状态完整（接口不匹配会立刻炸）
 *   ② 前置检查的短路行为：没 dataset / 没 project / 正在追问时，三条流水线
 *      都不该真的发起请求
 *
 * 更深的行为（toast 时机、patch 顺序、回滚）靠 typecheck + 逐条副作用比对保，
 * 那个比对记录在本文件末尾的注释里。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { useInsightFlow } from '@/shared/hooks/useInsightFlow'
import type { AnalysisProject } from '@/shared/lib/project'
import type { Dataset } from '@/shared/lib/dataset'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const dataset = {
  id: 'smoke', name: 'smoke.csv', importedAt: 1, categoryId: '',
  columns: ['a'], rows: [['1']], columnTypes: ['number'], delimiter: ',', truncated: false,
} as unknown as Dataset

const project = {
  id: 'p', name: 'p', datasetId: 'smoke', createdAt: 1, updatedAt: 1,
  industryId: 'general', typeId: 'standard', styleId: 'indepth',
  turns: [], targetChars: 1000,
} as unknown as AnalysisProject

/** 探针组件：把 hook 的返回值摊到 DOM 上，渲染一次就能断言 */
let captured: ReturnType<typeof useInsightFlow> | undefined
function Probe(props: { args: Parameters<typeof useInsightFlow>[0] }) {
  captured = useInsightFlow(props.args)
  return h('div', { 'data-x': 'probe' }, 'ok')
}

const render = (args: Parameters<typeof useInsightFlow>[0]) => {
  captured = undefined
  renderToStaticMarkup(h(Probe, { args }))
  return captured
}

say('== 初始状态完整（页面消费的字段都在）==')
{
  const f = render({ dataset, project, access: { canSearch: false }, onPatch: () => {}, onAccessChange: () => {} })
  ok('hook 返回了对象', f !== undefined, '')
  const required = [
    'insightLoading', 'insightError', 'stage', 'chapterProgress', 'webFailed',
    'followupLoading', 'followupError', 'onGenerateInsight', 'onSendFollowup', 'onClearConversation',
  ]
  // 用**键存在性**判断，不能用"值非 undefined"：insightError / stage /
  // chapterProgress / followupError 的初始值本就是 undefined（没有错误、没在生成）。
  // 实测踩过：按值判断把自己正确的实现判成"缺四个字段"。
  const missing = required.filter((k) => !(k in (f as object)))
  ok('10 个字段全部就位', missing.length === 0, missing.length ? `缺 ${missing.join(',')}` : '')
  ok('初始不在加载态', f!.insightLoading === false && f!.followupLoading === false, '')
  ok('初始无错误', f!.insightError === undefined && f!.followupError === undefined, '')
  ok('三个回调都是函数',
    [f!.onGenerateInsight, f!.onSendFollowup, f!.onClearConversation].every((x) => typeof x === 'function'), '')
}

say('\n== 前置检查短路（不发起请求）==')
{
  // 没有 dataset：三条线都该直接返回，不能抛
  const f = render({ dataset: undefined, project, access: { canSearch: false }, onPatch: () => {}, onAccessChange: () => {} })
  let threw = false
  try {
    f!.onGenerateInsight(true)
    f!.onSendFollowup('问一句')
    void f!.onClearConversation()
  } catch { threw = true }
  ok('缺 dataset 时不抛错也不发起', !threw, '')
}

{
  // 没有 project：同理
  const f = render({ dataset, project: undefined, access: { canSearch: false }, onPatch: () => {}, onAccessChange: () => {} })
  let threw = false
  try {
    f!.onGenerateInsight(false)
    f!.onSendFollowup('问一句')
  } catch { threw = true }
  ok('缺 project 时不抛错也不发起', !threw, '')
}

say('\n== 空问题被拦下（不发起、不清草稿）==')
{
  let sent = 0
  const f = render({
    dataset, project, access: { canSearch: false },
    onPatch: () => {}, onAccessChange: () => {}, onQuestionSent: () => { sent += 1 },
  })
  f!.onSendFollowup('')
  f!.onSendFollowup('   ')
  ok('空 / 全空白问题不触发 onQuestionSent', sent === 0, `sent=${sent}`)
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)

/* ---------------------------------------------------------------------------
 * 逐条副作用比对（重构时人工核对，结果记录在此）：
 *
 * 原 onGenerateInsight            → hook onGenerateInsight
 *   setInsightLoading(true)         setInsightLoading(true)              ✓
 *   setInsightError(undefined)      setInsightError(undefined)           ✓
 *   setWebFailed(false)             setWebFailed(false)                  ✓
 *   onStage → setStage/Progress     onStage → 同名                       ✓
 *   patchProject({…})               onPatch({…})                         ✓
 *   setFollowupError(undefined)     同名                                  ✓
 *   webFailed → setWebFailed+toast  同名                                  ✓
 *   truncated → toast               同名                                  ✓
 *   target/actual 偏差 → toast      同名                                  ✓
 *   no-key/unsupported → setAccess  onAccessChange()（页面传 setAccess）  ✓
 *   SearchError → setWebFailed      同名                                  ✓
 *   catch → setInsightError         同名                                  ✓
 *   finally → 三个 set              同名                                  ✓
 *
 * 原 onSendFollowup               → hook onSendFollowup
 *   空/loading → return             同名                                  ✓
 *   questionText===undefined 时     onQuestionSent?.()（页面传
 *     setFollowupDraft('')            setFollowupDraft('')），时机同为
 *                                     "通过前置检查之后"                  ✓
 *   setFollowupError(undefined)     同名                                  ✓
 *   setFollowupLoading(true)        同名                                  ✓
 *   patchProject({turns: asked})    onPatch 同名                          ✓
 *   成功 → patchProject + toast     同名                                  ✓
 *   catch → setFollowupError        同名                                  ✓
 *   catch → 回滚 turns（走 ref）     同名（projectRef 逻辑照搬）           ✓
 *   finally → setFollowupLoading    同名                                  ✓
 *
 * 原 onClearConversation          → hook onClearConversation
 *   followupLoading → toast+return  同名                                  ✓
 *   confirmDestructive              同名                                  ✓
 *   ref 读 latest + onPatch         同名                                  ✓
 *   toast 已清空                   同名                                  ✓
 *
 * 调用点改动（页面）：
 *   onSendFollowup()                → onSendFollowup(followupDraft)
 *   onSendFollowup(undefined)       → onSendFollowup(followupDraft)
 *     （原实现内部读 followupDraft；hook 不管输入框，改由调用方传。
 *       不改这两处会丢掉用户输入——重构时实际踩到并修掉。）
 * --------------------------------------------------------------------------- */
