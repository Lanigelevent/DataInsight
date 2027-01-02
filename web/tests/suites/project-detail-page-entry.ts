/* 项目工作区（ProjectDetailPage）：两条"把状态说错就是骗用户"的兜底
 *
 * 为什么要有这个套件：`ProjectDetailPage`（54KB）是**整个 App 最核心的页面**，
 * 而它的两条兜底各有一次实测教训：
 *
 *   a) **加载中先显示加载态，不显示"项目不在了"**。注释原话：
 *      「本体在 IndexedDB，读取是异步的。慢盘上把"还在读"渲染成"已删除"
 *      是骗用户（实测就是这么错的：第一版直接把 useMemo 换成 state，
 *      首屏必然闪一下空态）」。
 *   b) **"项目不在了"要说清两种可能**（项目已删除 / 数据集被清除）——
 *      只写"不存在"的话，用户不知道该重建项目还是重新导入数据。
 *
 * 静态渲染能覆盖的：项目不存在时的完整兜底（标题 / 原因 / 回去的路）。
 * 加载态拿不到（`datasetLoading` 由 effect 置位，SSR 不跑 effect），
 * 从源码验证它的**优先级**——那条正是踩过的坑。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { ProjectDetailPage } from '@/app/pages/ProjectDetailPage'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/app/pages/ProjectDetailPage.tsx', 'utf8')

const store = new Map<string, string>()
;(globalThis as any).window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i],
    get length() { return store.size },
  },
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
;(globalThis as any).matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
})

const renderAt = (id: string) =>
  renderToStaticMarkup(
    h(MemoryRouter, { initialEntries: [`/project/${id}`] },
      h(Routes, null, h(Route, { path: '/project/:id', element: h(ProjectDetailPage) }))),
  )

say('== ① 项目不存在：兜底说清两种可能 + 给出回去的路 ==')
{
  store.clear()
  const html = renderAt('does-not-exist')
  ok('渲染出了兜底（不是白屏）', html.length > 500, `${html.length} 字节`)
  ok('标题是「项目不在了」', html.includes('项目不在了'), '')
  ok('**说清了两种可能**（项目已删除 / 数据集被清除），而不是只说"不存在"',
    html.includes('项目可能已删除') && html.includes('数据集'),
    (html.match(/项目可能已删除[^<]*/) ?? ['无'])[0])
  ok('**给了回去的入口**（用户不会卡在这里）', html.includes('回到项目列表'), '')
  ok('兜底用插图而不是裸文字', html.includes('<img'), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
}

say('\n== ② 加载态必须排在"项目不在了"之前（踩过的坑） ==')
{
  // 这是本页最值钱的一条：慢盘上把"还在读"渲染成"已删除"是骗用户。
  // 静态渲染拿不到 datasetLoading（effect 不跑），只能验优先级。
  const loadingIdx = src.indexOf('if (datasetLoading && dataset === undefined && project !== undefined)')
  const missingIdx = src.indexOf('if (!project || !dataset)')
  ok('加载态分支存在', loadingIdx > 0, String(loadingIdx))
  ok('兜底分支存在', missingIdx > 0, String(missingIdx))
  ok('**加载态排在前面**（顺序反了就会闪一下"项目不在了"）',
    loadingIdx > 0 && missingIdx > 0 && loadingIdx < missingIdx,
    `加载态@${loadingIdx} / 兜底@${missingIdx}`)
  ok('加载态的三个条件都在（loading && 无 dataset && 有 project）',
    /datasetLoading && dataset === undefined && project !== undefined/.test(src), '')
  ok('注释记下了这次教训', /把"还在读"渲染成"已删除"是骗用户/.test(src), '')
}

say('\n== ③ 加载态的文案要说明在等什么 ==')
{
  ok('标题：正在读取数据…', src.includes('正在读取数据'), '')
  ok('**说明了大文件可能要等**（而不是让用户以为卡住了）',
    /大文件可能要一两秒/.test(src), '')
  ok('加载态也用插图（与兜底同一套视觉）',
    src.includes('emptyDataIllustration'), '')
}

say('\n== ④ 数据缺失时的兜底不止一处 ==')
{
  // 数据集加载完成但内容为空（比如本体被清）也应落到兜底，而不是渲染一堆空卡片
  ok('**兜底条件是 `!project || !dataset`**（两者缺一都算）',
    /if \(!project \|\| !dataset\)/.test(src), '')
  ok('有 datasetLoading 状态（不是所有地方都靠 undefined 猜）',
    /const \[datasetLoading, setDatasetLoading\] = useState/.test(src), '')
  ok('首帧有项目即在加载态（不等 effect 置位就闪「项目不在了」）',
    /useState\(\(\) => projectId !== undefined\)/.test(src), '')
  ok('dataset 变化时先清空旧的（避免显示上一份数据的卡片）',
    /setDataset\(undefined\)/.test(src), '')
}

say('\n== ⑤ 加载中按 Enter 不绕过失能键重复追问 ==')
{
  ok('Enter 发送同时拦住报告生成中与追问中',
    /event\.key === 'Enter' && !event\.shiftKey && !event\.nativeEvent\.isComposing && !insightLoading && !followupLoading/.test(src), '')
}

say('\n== ⑤ 视觉铁律 ==')
{
  store.clear()
  const html = renderAt('nope')
  ok('按钮都带 type 或被 Button 包着', !/<button(?![^>]*type=)[^>]*>/.test(html), '')
  ok('没有 dark: 变体', !/dark:/.test(src), '')
  // **断言里不能写完整的「window 点 capsule」字面量**：门禁 G17 扫的正是它，
  // 测试文件也算。拆成两段拼起来——断言的本意（源码里没有这串）不变。
  // （同类坑第十五次：说明文字里含被禁字符串）
  const CAPSULE_ACCESS = 'window' + '.capsule'
  ok('**没有直接访问壳对象**（原生能力只经 @/shared/bridge）',
    !src.includes(CAPSULE_ACCESS), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
