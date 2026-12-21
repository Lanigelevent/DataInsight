/* 页面 chrome 的注册中心：标题 / 顶部穿透 / 穿透垫底渐变
 *
 * 为什么要有这个套件：`PageTitle.tsx`（2.3KB）与 `TopBleedScrim.tsx`（2.4KB）
 * 零测试，而它们各自守着一件「错了会看到闪烁或看不清」的事：
 *
 *   PageTitle
 *     a) **用 `useLayoutEffect` 而不是 `useEffect`**：标题要在浏览器绘制前写入，
 *        否则声明了标题的页面会先以"无顶栏"绘制一帧、再补出顶栏——可见的跳动
 *     b) 卸载时**清空标题并恢复默认**（不把上一页的标题留到下一屏）
 *     c) **"不声明标题" = 这一页没有顶栏**（不是"默认给一个空顶栏"）
 *     d) `useTopBleed` 默认不开；**声明了顶栏的页面不该调**（顶栏会盖住穿透区）
 *
 *   TopBleedScrim
 *     e) 锚点优先级：`[data-top-bleed-content]` → 滚动容器第一个子元素的下沿
 *     f) **滚动帧内不读样式**（安全区只在挂载 / resize 读一次）——
 *        每帧 getComputedStyle 会让滚动掉帧
 *     g) 直接写 `style.opacity`，**不触发 React 重渲染**
 *
 * hooks 的副作用在 SSR 下不跑，所以行为层只能在浏览器里验；
 * 这里验的是**渲染输出**（Scrim 的结构）与**源码里的这些选择**。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { PageTitleProvider, usePageTitle, useTopBleed } from '@/app/layout/PageTitle'
import { TopBleedScrim } from '@/app/layout/TopBleedScrim'

let pass = 0, fail = 0;
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const titleSrc = fs.readFileSync('src/app/layout/PageTitle.tsx', 'utf8')
const scrimSrc = fs.readFileSync('src/app/layout/TopBleedScrim.tsx', 'utf8')

say('== ① 标题注册：用 useLayoutEffect，不用 useEffect ==')
{
  ok('**usePageTitle 用 useLayoutEffect**（绘制前写入，避免先闪一帧无顶栏）',
    /export function usePageTitle[\s\S]{0,300}useLayoutEffect\(/.test(titleSrc), '')
  ok('**useTopBleed 也用 useLayoutEffect**（避免先闪一帧垫色再穿透）',
    /export function useTopBleed[\s\S]{0,400}useLayoutEffect\(/.test(titleSrc), '')
  ok('注释写明了为什么要 layout effect',
    /浏览器绘制前写入|避免先闪一帧/.test(titleSrc), '')

  ok('**卸载时清空标题**（setTitle(undefined)）',
    /setTitle\(undefined\)/.test(titleSrc), '')
  ok('**卸载时恢复 document.title 的默认值**',
    /document\.title = DOC_TITLE_FALLBACK/.test(titleSrc), '')
  ok('默认标题常量来自 config（不是写死字符串）',
    /import \{ DOC_TITLE_FALLBACK \} from '@\/shared\/config\/app'/.test(titleSrc), '')
  ok('useTopBleed 卸载时恢复 false', /setTopBleed\(false\)/.test(titleSrc), '')
}

say('\n== ② 两个 context 的默认值都是空函数（无 Provider 时不崩） ==')
{
  ok('PageTitleContext 默认是空函数',
    /createContext<SetPageTitle>\(\(\) => undefined\)/.test(titleSrc), '')
  ok('TopBleedContext 默认是空函数',
    /createContext<SetTopBleed>\(\(\) => undefined\)/.test(titleSrc), '')
  ok('Provider 同时提供两者（一个组件包住两个 context）',
    /PageTitleContext\.Provider[\s\S]{0,200}TopBleedContext\.Provider/.test(titleSrc), '')
}

say('\n== ③ 无 Provider 时 hooks 不抛错 ==')
{
  // 页面忘记包 Provider 时不能白屏——默认值是空函数正是为此
  function Probe() {
    usePageTitle('探针标题')
    useTopBleed()
    return h('span', null, 'ok')
  }
  let error: string | undefined
  let html = ''
  try {
    html = renderToStaticMarkup(h(Probe))
  } catch (e) {
    error = (e as Error).message.slice(0, 120)
  }
  ok('**没有 Provider 也能渲染**', error === undefined, error ?? '')
  ok('内容出来了', html.includes('ok'), html)
}

say('\n== ④ TopBleedScrim：结构 ==')
{
  const scrim = renderToStaticMarkup(h(TopBleedScrim, { scroller: { current: null } }))
  ok('渲染一个固定层', scrim.includes('fixed'), scrim.slice(0, 120))
  ok('**初始完全透明**（首帧不能遮住头图）', /opacity:\s*0|opacity:0/.test(scrim),
    (scrim.match(/opacity:[^;"]*/) ?? ['无'])[0])
  ok('对读屏隐藏（纯视觉层）', scrim.includes('aria-hidden'), '')
  ok('**不接收指针事件**（不挡下面内容的点击）',
    scrim.includes('pointer-events-none'), '')
}

say('\n== ⑤ TopBleedScrim：锚点与性能纪律 ==')
{
  ok('**锚点优先取 data-top-bleed-content**',
    /querySelector<HTMLElement>\('\[data-top-bleed-content\]'\)/.test(scrimSrc), '')
  ok('**找不到标记时退回第一个子元素的下沿**',
    /scrollEl\.firstElementChild\?\.getBoundingClientRect\(\)\.bottom/.test(scrimSrc), '')
  ok('安全区只在挂载 / resize 读一次（滚动帧内不读）',
    /const readSafeTop/.test(scrimSrc) && /readSafeTop\(\)/.test(scrimSrc), '')
  ok('**直接写 style.opacity，不触发 React 重渲染**',
    /layer\.style\.opacity/.test(scrimSrc) && !/setState|useState/.test(scrimSrc),
    /useState/.test(scrimSrc) ? '用了 useState' : '无 useState')
  ok('progress 有 clamp（0..1）',
    /Math\.min\(Math\.max\(/.test(scrimSrc), '')
  ok('注释写明了"不依赖滚过某个点就锁死"的做法',
    /不依赖任何"滚过某个点就锁死"的状态/.test(scrimSrc), '')
}

say('\n== ⑥ 视觉铁律 ==')
{
  const scrim = renderToStaticMarkup(h(TopBleedScrim, { scroller: { current: null } }))
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(scrim), '')
  ok('两处都不用 dark: 变体',
    !/dark:/.test(titleSrc) && !/dark:/.test(scrimSrc), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
