/* 生成中的跨页面竞态：返回列表再进入，能否重复触发生成？
 *
 * 场景：用户在项目页点「生成 AI 洞察」，分章生成要几分钟。他中途返回列表页
 * （ProjectDetailPage 卸载，insightLoading 这个 useState 随之消失），再从列表
 * 进同一个项目——loadProject 还读不到 insight，页面显示"生成"按钮且可点。
 * 再点一次就是**第二个 generateInsight**：两次都写 project.insight 与
 * savedReports（后完成的覆盖先完成的，内容可能不同），API 也花两份钱。
 *
 * 刷新页面不一样：那时 JS 上下文真的没了，任务确实中断，不该显示"生成中"。
 * 所以判据要放在**模块级**（跨组件实例存活、刷新自然清空），不是持久化。
 *
 * 验法：探针 A 触发生成（mock fetch 挂住不返回）→ 再渲染一个全新探针 B
 * （模拟重新进入页面）→ 看 B 的 insightLoading 是否已是 true。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { useInsightFlow } from '@/shared/hooks/useInsightFlow'
import { generateInsight, isGenerating, subscribeGeneration } from '@/shared/lib/ai-insight'
import { setApiKey, setVendorId, setModel } from '@/shared/lib/stepfun'
import type { AnalysisProject } from '@/shared/lib/project'
import type { Dataset } from '@/shared/lib/dataset'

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
    removeItem: (k: string) => { store.delete(k) },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage

setVendorId('stepfun')
setModel('step-5-preview')
setApiKey('test-key')

const dataset = {
  id: 'ds-race', name: 'race.csv', importedAt: 7, categoryId: '',
  columns: ['地区', '销售额'], rows: [['华东', '100'], ['华南', '200']],
  columnTypes: ['text', 'number'], delimiter: ',', truncated: false,
} as unknown as Dataset

const project = {
  id: 'p-race', name: '竞态项目', datasetId: 'ds-race', createdAt: 1, updatedAt: 1,
  industryId: 'general', typeId: 'standard', styleId: 'indepth',
  turns: [], targetChars: 1000,
} as unknown as AnalysisProject

let captured: ReturnType<typeof useInsightFlow> | undefined
function Probe() {
  captured = useInsightFlow({
    dataset, project, access: { canSearch: false },
    onPatch: () => {}, onAccessChange: () => {},
  })
  return h('div', null, 'ok')
}
const mount = () => {
  captured = undefined
  renderToStaticMarkup(h(Probe))
  return captured
}

const okResponse = {
  ok: true, status: 200,
  json: async () => ({
    choices: [{ message: { content: '报告正文' }, finish_reason: 'stop' }],
    usage: { total_tokens: 10 },
  }),
}
/** hang 为 true 时挂住不返回（模拟"生成正在进行中"）；release 之后恢复正常。
 *  不能只挂第一次：一次生成有多次调用（brief 后的 chatStep、语义审查），
 *  只放行第一次会让后续调用又挂住，生成永远收不了尾。 */
let hang = true
/** 订阅被通知了几次 */
let notified = 0
let release: (() => void) | undefined
;(globalThis as any).fetch = () => {
  if (!hang) return Promise.resolve(okResponse)
  return new Promise((resolve) => {
    release = () => {
      hang = false
      resolve(okResponse)
    }
  })
}

async function main() {
  // 总体超时：若防护失效，下面「再次触发」会真的启动第二个生成并挂死在
  // await 上；此时 node 等不到 release，事件循环空掉后**静默退出 0**——
  // CI 里表现为"无输出、通过"，比 FAIL 难诊断。超时让它明确失败。
  const guard = setTimeout(() => {
    say('FAIL 测试超时：生成挂死了（防护失效时二次触发会无限等待）')
    process.exit(1)
  }, 8000)
say('== 生成进行中，模块级状态可见 ==')
{
  const key = 'race.csv@7'
  ok('生成前 isGenerating 为 false', isGenerating(key) === false, String(isGenerating(key)))

  const first = mount()!
  ok('初始不在加载态', first.insightLoading === false, '')
  // 订阅活跃集合变化：生成完成时靠它把"当时挂在页面上的那个实例"复位
  const unsubscribe = subscribeGeneration(() => { notified += 1 })
  notified = 0
  // 触发生成但不 await——fetch 挂住，任务停在"进行中"
  void first.onGenerateInsight(false)
  // 让微任务跑一轮，使 generateInsight 越过前置检查、登记进活跃集合
  await new Promise((resolve) => setTimeout(resolve, 30))

  ok('生成中 isGenerating 为 true', isGenerating(key) === true, String(isGenerating(key)))

  // 直接再调一次 generateInsight：模块级登记要把它挡掉，
  // 否则就是第二个并发任务（双倍 API、后写覆盖先写）
  let rejected = ''
  try {
    await generateInsight(dataset, { useWeb: false })
  } catch (error) {
    rejected = error instanceof Error ? error.message : String(error)
  }
  ok('生成中再次触发被明确拒绝', rejected !== '', rejected)

  // 重新挂载 = 用户返回列表再进入同一个项目
  const second = mount()!
  ok('重新进入页面时 insightLoading 已是 true（按钮会禁用）', second.insightLoading === true,
    String(second.insightLoading))

  // 放行 fetch，让生成收尾
  release?.()
  await new Promise((resolve) => setTimeout(resolve, 80))
  ok('生成结束后 isGenerating 回 false', isGenerating(key) === false, String(isGenerating(key)))
  // 完成时必须通知订阅者：在位的是**另一个页面实例**（启动者可能已返回列表页
  // 卸载，它 finally 里的 setInsightLoading(false) 作用在已卸载组件上、无效）。
  // 不通知的话第二个实例的按钮永远转圈，用户再也点不了生成。
  ok('生成完成时通知了订阅者', notified >= 2, `${notified} 次（登记 + 清除各一次）`)
  const third = mount()!
  ok('结束后重新进入不再显示加载态', third.insightLoading === false, String(third.insightLoading))
  unsubscribe()
}

/* 覆盖度说明：这里验的是订阅机制本身（通知次数、复位后的初始值）。
 * 「第二个实例自身的 state 被 setState 更新」那一步由 React 的 setState 语义与
 * typecheck 保——renderToStaticMarkup 只渲染一次、看不到重渲染，工程也没有
 * jsdom，不为一条断言引依赖。 */

  clearTimeout(guard)
  say(`\n结果：${pass} 通过，${fail} 失败`)
  process.exit(fail === 0 ? 0 : 1)
}

void main()
