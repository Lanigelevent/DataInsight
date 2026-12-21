/* 弹层 Dialog：五条"错了也不报错、只是体验变差"的纪律
 *
 * 为什么要有这个套件：Dialog（3.4KB）是全部弹层的底座——ColumnPicker、
 * DrillDownDialog、下钻、口径、列选择都挂在它上面，却零测试。
 *
 * 它的注释里写着几条经过踩坑的纪律，每条错了都不会报错：
 *
 *   a) **遮罩点击只在点到遮罩本身时关闭**（`event.target === event.currentTarget`）。
 *      少了这个判断，在弹层内容里按下拖到遮罩上也会关闭——填到一半的表单没了。
 *   b) **锁的是 `main.scroll-y`，不只是 body**。注释原话：「只锁 body 时手指在
 *      遮罩上拖动仍会把背后页面滚走（移动端很典型的"背景跟着动"）」。
 *   c) **关闭时还原焦点**（`opener?.focus()`）。不还原的话键盘 / 读屏用户
 *      会掉回 body，得从头 Tab 一遍。
 *   d) **`aria-label` 只在 title 是字符串时给**。title 是 ReactNode 时塞进
 *      aria-label 会得到 `[object Object]`——读屏软件念出来是这个。
 *   e) **统一限高 `max-h-[85dvh]`**：内容再长也只在弹层内部滚动，
 *      不会把标题或底部按钮顶出屏幕。
 *
 * 静态渲染验结构（a/b/c 这些 effect 里的行为拿不到），交互与副作用从源码验。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { Dialog } from '@/shared/ui/Dialog'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/shared/ui/Dialog.tsx', 'utf8')
const render = (props: Record<string, unknown>) =>
  renderToStaticMarkup(h(Dialog, { open: true, onClose: () => {}, ...props } as any))

say('== ① 关闭态：一个字都不渲染 ==')
{
  ok('**open=false 返回 null**', renderToStaticMarkup(h(Dialog, { open: false, onClose: () => {} })) === '', '')
  ok('源码层面是 `if (!open) return null`', /if \(!open\) return null/.test(src), '')
}

say('\n== ② 结构：dialog 语义齐全 ==')
{
  const html = render({ title: '选择列', children: '内容' })
  ok('角色是 dialog', html.includes('role="dialog"'), '')
  ok('标了 aria-modal（模态语义）', html.includes('aria-modal="true"'), '')
  ok('**title 是字符串时带上 aria-label**',
    html.includes('aria-label="选择列"'), (/aria-label="([^"]*)"/.exec(html) ?? [])[1])
  ok('标题渲染成 h2', /<h2[^>]*>选择列<\/h2>/.test(html), '')
  ok('内容区渲染', html.includes('内容'), '')
  ok('遮罩层有 role="presentation"', html.includes('role="presentation"'), '')
}

say('\n== ③ aria-label 只在 title 是字符串时给（否则会念 [object Object]） ==')
{
  // title 传一个 ReactNode
  const node = h('span', null, '带样式的标题')
  const html = render({ title: node, children: 'x' })
  ok('**title 是节点时不给 aria-label**', !html.includes('aria-label="[object Object]"'),
    (/aria-label="([^"]*)"/.exec(html) ?? [])[1] ?? '无 aria-label')
  ok('源码层面是 typeof 判断', /aria-label=\{typeof title === 'string' \? title : undefined\}/.test(src), '')
  ok('但标题本身照样渲染', html.includes('带样式的标题'), '')
}

say('\n== ④ 可选区：description / children / footer 都没有时不留空壳 ==')
{
  const bare = render({ title: '只有标题' })
  ok('没有 description 就不渲染那段', !bare.includes('text-label leading-relaxed'), '')
  ok('没有 children 就不渲染内容区', !bare.includes('overflow-y-auto px-4 py-4'), '')
  ok('没有 footer 就不渲染底栏', !bare.includes('justify-end gap-2 border-t'), '')

  const full = render({ title: 'T', description: '说明', children: 'C', footer: 'F' })
  ok('三样都有时都渲染',
    full.includes('说明') && full.includes('C') && full.includes('F'), '')
}

say('\n== ⑤ 遮罩点击：只在点到遮罩本身时关闭 ==')
{
  // 少了这个判断，在弹层内容里按下拖到遮罩上也会关闭——填到一半的表单没了
  ok('**有 target === currentTarget 判断**',
    /event\.target === event\.currentTarget/.test(src), '')
  ok('遮罩的 onClick 调 onClose', /onClick=\{\(event\) => \{\s*\n?\s*if \(event\.target === event\.currentTarget\) onClose\(\)/.test(src), '')
}

say('\n== ⑥ 锁滚动：锁的是 main.scroll-y，不只是 body ==')
{
  ok('**查询 main.scroll-y**', /querySelector<HTMLElement>\('main\.scroll-y'\)/.test(src), '')
  ok('**同时锁两者**：主滚动容器 + body',
    /scroller\.style\.overflow = 'hidden'/.test(src) && /document\.body\.style\.overflow = 'hidden'/.test(src), '')
  ok('关闭时各自还原（不是一律置空）',
    /scroller\.style\.overflow = previousOverflow/.test(src)
    && /document\.body\.style\.overflow = previousOverflowBody/.test(src), '')
}

say('\n== ⑦ 焦点还原 + Esc 关闭 ==')
{
  ok('打开前记住焦点', /const opener = document\.activeElement instanceof HTMLElement/.test(src), '')
  ok('**关闭时还回去**', /opener\?\.focus\?\.\(\)/.test(src), '')
  ok('Esc 关闭', /event\.key === 'Escape'/.test(src), '')
  ok('清理时移除监听', /document\.removeEventListener\('keydown', onKeyDown\)/.test(src), '')
  ok('依赖数组含 open 与 onClose（任一变化都要重挂）',
    /\}, \[open, onClose\]\)/.test(src), '')
}

say('\n== ⑧ 视觉：限高、安全区、关闭按钮可访问 ==')
{
  const html = render({ title: '选择列', children: 'x' })
  ok('**统一限高 85dvh**（内容再长也不把标题顶出屏幕）',
    html.includes('max-h-[85dvh]'), '')
  ok('底部让出安全区', html.includes('pb-safe-bottom'), '')
  ok('桌面端居中、移动端贴底',
    html.includes('items-end') && html.includes('md:items-center'), '')
  ok('关闭按钮带 aria-label', html.includes('aria-label="关闭"'), '')
  ok('关闭按钮满足 44px（size-11）', html.includes('size-11'), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  ok('遮罩用 token（bg-overlay/50，不是写死黑色）', html.includes('bg-overlay/50'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
