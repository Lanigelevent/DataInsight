/* App 外壳：顶栏按需出现、只有内容区滚动、切页回顶部
 *
 * 为什么要有这个套件：`AppShell`（6KB）是**所有页面的容器**，零测试。
 * 它的四条纪律写在文件头，每条错了都是"用户能感觉到但说不出哪里怪"：
 *
 *   a) **顶栏只在当前页声明了标题时才渲染**。不声明就不渲染——初始态不会先
 *      冒出一条空顶栏，也就不会把 `APP_NAME` 这类脚手架占位值显示出来
 *   b) **只有内容区滚动，页面本身不滚**（overscroll 不会带动整页橡皮筋）
 *   c) **切页回到顶部**：滚动容器在上下页之间是同一个元素，从长列表点进详情页
 *      时会停在中段，看起来像"页面没加载完"
 *   d) **一级 Tab 不显示返回箭头**（ROOT_ROUTES 决定）
 *
 * 状态栏前景要靠壳接口设置（`setStatusBarStyle`），不是 CSS——
 * 本工程全是浅色底，所以固定深色前景。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { AppShell } from '@/app/layout/AppShell'

let pass = 0, fail = 0;
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/app/layout/AppShell.tsx', 'utf8')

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

const renderAt = (path: string) =>
  renderToStaticMarkup(
    h(MemoryRouter, { initialEntries: [path] },
      h(Routes, null, h(Route, { path: '*', element: h(AppShell) }))),
  )

say('== ① 外壳结构：内容区 + 底部 Tab ==')
{
  store.clear()
  const html = renderAt('/')
  ok('渲染出了内容', html.length > 200, `${html.length} 字节`)
  ok('**滚动容器是 <main>**（Dialog / ActionSheet 锁的就是 main.scroll-y）',
    /<main[^>]*scroll-y/.test(html), (/<main[^>]*>/.exec(html) ?? ['无'])[0]?.slice(0, 120))
  ok('三个 Tab 都在：数据 / 分析 / 设置',
    html.includes('数据') && html.includes('分析') && html.includes('设置'), '')
  ok('Tab 用 NavLink（能拿到激活态）',
    (html.match(/<a /g) ?? []).length >= 3, String((html.match(/<a /g) ?? []).length))
  ok('底部导航有 aria-label 或 nav 语义', /<nav/.test(html), '')
}

say('\n== ② 顶栏只在声明了标题时出现 ==')
{
  ok('**顶栏的渲染受 `hasHeader` 控制**',
    /const hasHeader = pageTitle !== undefined/.test(src), '')
  ok('**没声明标题就不渲染顶栏**（不显示 APP_NAME 这类占位值）',
    /hasHeader &&/.test(src), '')
  // 注释是跨行的（「…先冒出一条 /  * 空顶栏…」），窗口要容忍中间的换行与星号
  ok('注释写明了理由：初始态不会先冒出一条空顶栏',
    /初始态因此不会先冒出一条[\s\S]{0,12}空顶栏/.test(src), '')
  ok('标题由页面声明，不维护路由→标题映射表',
    /不用维护路由→标题的映射表|标题由页面自己声明/.test(src), '')

  store.clear()
  const root = renderAt('/')
  ok('没有页面声明标题时，渲染输出里没有顶栏的返回按钮',
    !root.includes('ChevronLeft') && !/aria-label="返回"/.test(root), '')
}

say('\n== ③ 一级 Tab 不显示返回箭头 ==')
{
  ok('**有 ROOT_ROUTES 白名单**', /const ROOT_ROUTES = new Set\(\[/.test(src), '')
  ok('三个一级路径都登记了',
    /'\/'/.test(src) && /'\/analysis'/.test(src) && /'\/settings'/.test(src), '')
  ok('**用 isRoot 控制返回按钮**', /const isRoot = ROOT_ROUTES\.has\(pathname\)/.test(src), '')
  ok('返回按钮的条件里有 isRoot', /!isRoot/.test(src), '')
}

say('\n== ④ 滚动与切页行为 ==')
{
  // 实现用的是 scrollTo({ top: 0 }) 而不是 scrollTop = 0
  ok('**切页回到顶部**（否则从长列表进详情会停在中段）',
    /scrollTo\(\{\s*top:\s*0\s*\}\)/.test(src),
    (src.match(/scrollTo\([^)]*\)/) ?? ['无'])[0])
  ok('注释写明了理由：看起来像"页面没加载完"',
    /看起来像"页面没加载完"/.test(src), '')
  ok('**高度用 dvh 而不是 vh**（WebView 地址栏会导致 100vh 溢出）',
    /h-dvh|min-h-dvh|h-screen-dvh/.test(src), (src.match(/h-(?:screen-)?dvh|min-h-dvh/) ?? ['无'])[0])
  // **必须先剥块注释**：文件头注释里就写着「避免…100vh 溢出」，
  // 查裸词会被这句解释自己撞红（同类坑第十六次）。剥行注释 + 块注释一起剥。
  const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  ok('没有裸的 100vh（门禁纪律）', !/100vh/.test(codeOnly),
    (/100vh/.exec(codeOnly) ?? ['无'])[0])
  ok('内容区自己滚动（overflow-y-auto 或 scroll-y）',
    /scroll-y|overflow-y-auto/.test(src), '')
}

say('\n== ⑤ 状态栏前景走壳接口，不走 CSS ==')
{
  ok('**调了 setStatusBarStyle**', /invokeNative\('setStatusBarStyle'/.test(src), '')
  ok('浅色底配深色前景（light: false）',
    /setStatusBarStyle', \{ light: false \}/.test(src), '')
  ok('**失败不抛到页面**（catch 掉）', /\.catch\(\(\) => undefined\)/.test(src), '')
  ok('原生能力经 @/shared/bridge（不直接碰壳对象）',
    /import \{ invokeNative \} from '@\/shared\/bridge'/.test(src), '')
}

say('\n== ⑥ 穿透页的垫底由外壳自动挂 ==')
{
  ok('**TopBleedScrim 由 AppShell 挂载**（页面不用自己写）',
    /<TopBleedScrim/.test(src), '')
  ok('只在穿透页挂（条件里有 topBleed）', /topBleed &&/.test(src), '')
  ok('把 mainRef 传给 Scrim（锚点在滚动容器里找）',
    /scroller=\{mainRef\}/.test(src), '')
  ok('PageTitleProvider 包住内容（页面才能声明标题）',
    /<PageTitleProvider/.test(src), '')
}

say('\n== ⑦ 视觉铁律 ==')
{
  store.clear()
  const html = renderAt('/')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('没有 dark: 变体', !/dark:/.test(src), '')
  ok('底部导航的图标 aria-hidden（文案已经说明了用途）',
    /aria-hidden/.test(html), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
