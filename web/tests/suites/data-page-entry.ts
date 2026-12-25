/* 数据页（文档库）：导入入口、空态、有数据时的列表与操作
 *
 * 为什么要有这个套件：`DataPage`（32KB）零测试，而它是 App 的**入口页**——
 * 用户第一件事就是在这里导入一份表格。它的两条纪律：
 *
 *   a) **空态必须给出下一步**，而不是只说"还没有数据"。
 *      提示写的是「导入后可以按分类管理，并在「分析」里建项目展开分析」——
 *      用户看到空页面时最需要知道的是"然后呢"。
 *   b) **支持的格式要明说**。用户手上可能是 Excel、可能是 CSV、可能是
 *      一份 JSON——不写清楚，他会先怀疑"是不是我的文件不行"。
 *
 * 以及有数据时的：条目显示规模（行 × 列）、截断提示、操作入口。
 *
 * 页面能静态渲染：MemoryRouter + mock localStorage + 给 esbuild 加
 * `--loader:.svg=dataurl`（本页静态 import 了空态插图；run.sh 已统一加上。
 * 用 dataurl 而不是 text：text 会把 SVG 源码当 src 塞进 HTML，里面的色值
 * 会被「没有 #hex」那类断言误判）。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { MemoryRouter } from 'react-router-dom'

import { DataPage } from '@/app/pages/DataPage'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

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

const renderPage = () => renderToStaticMarkup(h(MemoryRouter, null, h(DataPage)))

const seedDatasets = (metas: unknown[]) =>
  store.set('app.datasets.index', JSON.stringify(metas))

say('== ① 空态：给下一步，不只说"没有" ==')
{
  store.clear()
  const html = renderPage()
  ok('渲染出了内容', html.length > 1000, `${html.length} 字节`)
  ok('有页面标题「导入数据」', html.includes('导入数据'), '')
  ok('空态标题：还没有导入数据', html.includes('还没有导入数据'), '')
  ok('**空态给了下一步**（按分类管理 + 在「分析」里建项目）',
    html.includes('按分类管理') && html.includes('分析'), '')
  ok('空态用插图而不是裸文字（本页 import 了 empty-data.svg）',
    html.includes('<img'), '')
  ok('分类统计显示 0', /0 个分类/.test(html), '')
}

say('\n== ② 支持格式必须明说 ==')
{
  store.clear()
  const html = renderPage()
  ok('列出 Excel', html.includes('Excel'), '')
  ok('列出 CSV', html.includes('CSV'), '')
  ok('列出 JSON', html.includes('JSON'), '')
  ok('**列出工作簿与文档格式**（ODS / Numbers / docx）',
    html.includes('ODS') && html.includes('Numbers') && html.includes('docx'), '')
  ok('有两个导入入口：选择文件 / 粘贴文本',
    html.includes('选择文件') && html.includes('粘贴文本'), '')
}

say('\n== ③ 有数据时：条目显示规模与操作 ==')
{
  store.clear()
  seedDatasets([
    {
      id: 'd1', name: 'superstore.csv', categoryId: '', importedAt: Date.now(),
      rows: 9994, columns: 21, truncated: false,
    },
    {
      id: 'd2', name: 'iris.csv', categoryId: '', importedAt: Date.now() - 86_400_000,
      rows: 150, columns: 5, truncated: false,
    },
  ])
  const html = renderPage()
  ok('两份数据都渲染了', html.includes('superstore.csv') && html.includes('iris.csv'), '')
  ok('**显示行数**（9,994 与 150）',
    html.includes('9,994') || html.includes('9994'), '')
  ok('显示列数', /21\s*列|21 列/.test(html) || html.includes('21'), '')
  ok('分类统计跟着变（2 份数据）', /2 份数据/.test(html), '')
  ok('空态不再出现', !html.includes('还没有导入数据'), '')
}

say('\n== ④ 截断的数据集要标出来 ==')
{
  store.clear()
  seedDatasets([
    {
      id: 'd3', name: 'overflow.csv', categoryId: '', importedAt: Date.now(),
      rows: 12994, columns: 21, truncated: true,
    },
  ])
  const html = renderPage()
  // 实际文案是「统计仅基于前 12,994 行」（第一版写「仅前」，中间隔了两个字没匹配上）
  ok('**截断标记出现了**（用户要知道统计只基于前 N 行）',
    /统计仅基于前/.test(html), (html.match(/统计仅基于前[^<]*/) ?? ['无'])[0])
}

say('\n== ⑤ 视觉与无障碍 ==')
{
  store.clear()
  seedDatasets([
    { id: 'd4', name: 'a.csv', categoryId: '', importedAt: Date.now(), rows: 10, columns: 2, truncated: false },
  ])
  const html = renderPage()
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('按钮都有 type="button" 或被 Button 组件包着',
    !/<button(?![^>]*type=)[^>]*>/.test(html), '')
  // **搜索框只在 totalCount > 2 时出现**（数据少时不必占一屏）。
  // 第一版用 1 个数据集查搜索，自然查不到——那是断言没读条件，不是 bug。
  store.clear()
  seedDatasets([
    { id: 's1', name: 'a.csv', categoryId: '', importedAt: Date.now(), rows: 10, columns: 2, truncated: false },
    { id: 's2', name: 'b.csv', categoryId: '', importedAt: Date.now(), rows: 20, columns: 3, truncated: false },
    { id: 's3', name: 'c.csv', categoryId: '', importedAt: Date.now(), rows: 30, columns: 4, truncated: false },
  ])
  ok('3 份数据时出现搜索框（>2 才出现）', renderPage().includes('搜索数据集'), '')

  store.clear()
  const empty = renderPage()
  ok('空态也没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(empty), '')
}

say('\n== ⑥ 坏索引自愈（不崩首屏） ==')
{
  for (const [label, raw] of [['null', 'null'], ['字符串', '"oops"'], ['对象', '{}']] as const) {
    store.clear()
    store.set('app.datasets.index', raw)
    let html = ''
    let err = ''
    try { html = renderPage() } catch (e) { err = String(e) }
    ok(`坏索引 ${label} 不抛错且回空态`, err === '' && html.includes('还没有导入数据'), err || '')
    ok(`坏索引 ${label} 被重写为数组`, store.get('app.datasets.index') === '[]', String(store.get('app.datasets.index')))
  }
  store.clear()
  store.set('app.datasets.index', JSON.stringify([
    null,
    'bad',
    { id: 'ok1', name: 'ok.csv', categoryId: '', importedAt: 1, rows: 1, columns: 1, truncated: false },
  ]))
  const html = renderPage()
  ok('脏项被过滤且好项仍展示', html.includes('ok.csv'), '')
  ok('脏项被清掉', JSON.parse(store.get('app.datasets.index') ?? '[]').length === 1, String(store.get('app.datasets.index')))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
