/* Button：8 个变体 × 4 个尺寸，每一格都得能渲染
 *
 * 为什么要有这个套件：`Button`（2.8KB）是全部界面里出现最多的组件，零测试。
 * 它的形状是「类型联合 → 映射表 → cn()」，而这类结构有一个**运行时才会崩**的坑：
 *
 *     VARIANTS[variant]  // 映射表少一个 key 时得到 undefined
 *     cn(..., undefined) // 不会报错，只是 class 里多/少一段
 *
 * 也就是说：给 `ButtonVariant` 加了 `'subtle'` 却忘了补 `VARIANTS.subtle`，
 * TypeScript **能过**（Record 的完整性由类型保证，但两边都是字符串字面量时
 * 只有在映射表上显式标注 Record<ButtonVariant, string> 才能拦住——
 * 这里是标注了的，但若有人改成 Partial 或新增时漏了，就只有运行时才知道）。
 * 所以这里把**每一格都渲染一遍**，断言 class 里没有 `undefined`。
 *
 * 另外三条纪律：
 *   - `loading` 时必须 disabled（避免重复触发原生调用：选图、扫码会重复弹窗）
 *   - `sm` 视觉 36px 但命中区用伪元素扩到 44px（36px 硬热区在手机上点不准）
 *   - disabled 时 `pointer-events-none`（不只是变淡——变淡但仍可点 = 假禁用）
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { Button, type ButtonSize, type ButtonVariant } from '@/shared/ui/Button'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/shared/ui/Button.tsx', 'utf8')
const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(h(Button, props as any, '按钮'))

const VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'outline', 'ghost', 'danger', 'danger-ghost', 'hero', 'hero-outline']
const SIZES: ButtonSize[] = ['sm', 'md', 'lg', 'icon']

say('== ① 8 变体 × 4 尺寸，一格都不能崩 ==')
{
  // **不能用"class 里没有 undefined"当判据**：`cn()` 基于 clsx，
  // `clsx(undefined)` 直接跳过，class 里永远不会出现 undefined——
  // 第一版就是这么写的，删掉 ghost 的映射后它照样全绿（双向验证才发现）。
  //
  // 改成：**源码映射里的每个类都必须出现在渲染结果里**。缺映射时
  // 源码解析出空数组 → 直接判坏；映射与渲染脱节时类名对不上。
  const variantMap: Record<string, string> = Object.fromEntries(
    [...src.matchAll(/^  '?([a-z-]+)'?: '([^']*)',/gm)].map((m) => [m[1], m[2]]),
  )
  const bad: string[] = []
  for (const variant of VARIANTS) {
    const expected = (variantMap[variant] ?? '').split(' ').filter(Boolean)
    if (expected.length === 0) { bad.push(`${variant} 无映射`); continue }
    for (const size of SIZES) {
      const html = render({ variant, size })
      if (html === '') { bad.push(`${variant}×${size} 渲染为空`); continue }
      const missing = expected.filter((cls) => !html.includes(cls))
      if (missing.length > 0) bad.push(`${variant}×${size} 缺 ${missing.join(',')}`)
    }
  }
  ok(`**${VARIANTS.length} × ${SIZES.length} = ${VARIANTS.length * SIZES.length} 格：映射里的类都上了屏**`,
    bad.length === 0, bad.slice(0, 3).join('、') || '全部正常')

  ok('源码里 8 个 variant 都有映射',
    VARIANTS.every((v) => (variantMap[v] ?? '') !== ''),
    VARIANTS.filter((v) => !variantMap[v]).join('、') || '齐全')
}

say('\n== ② 默认值：primary + md ==')
{
  const html = render()
  ok('默认用 primary（bg-primary）', html.includes('bg-primary'), '')
  ok('默认用 md（min-h-tap）', html.includes('min-h-tap'), '')
  ok('基础样式是 inline-flex + 居中', html.includes('inline-flex') && html.includes('items-center justify-center'), '')
}

say('\n== ③ loading：禁用 + 转圈 + 图标对读屏隐藏 ==')
{
  const html = render({ loading: true })
  ok('**loading 时必须 disabled**（避免重复触发原生调用）',
    /\sdisabled=""/.test(html), html.slice(0, 100))
  ok('有转圈图标', html.includes('animate-spin'), '')
  ok('转圈图标 aria-hidden', /animate-spin[^>]*aria-hidden/.test(html) || /aria-hidden[^>]*animate-spin/.test(html), '')
  ok('文字仍在（loading 不是空白按钮）', html.includes('按钮'), '')

  // 已经 disabled 的按钮再加 loading 也还是 disabled，不会变回可点
  const both = render({ disabled: true, loading: true })
  ok('disabled + loading 仍禁用', /\sdisabled=""/.test(both), '')
}

say('\n== ④ disabled：不只变淡，还要真的点不动 ==')
{
  const html = render({ disabled: true })
  ok('**有 pointer-events-none**（变淡但仍可点 = 假禁用）',
    html.includes('pointer-events-none'), '')
  ok('有 opacity-50（视觉上明确不可用）', html.includes('opacity-50'), '')
}

say('\n== ⑤ sm 的命中区：视觉 36px，热区 44px ==')
{
  const html = render({ size: 'sm' })
  ok('视觉高度 36px（h-9）', html.includes('h-9'), '')
  // 用伪元素上下各扩 4px：36 + 8 = 44px
  ok('**用伪元素扩命中区（after:-inset-y-1）**', html.includes('after:-inset-y-1'), '')
  // React 序列化 class 时会把单引号转成 `&#x27;`：
  // `after:content-['']` → `after:content-[&#x27;&#x27;]`
  ok('伪元素有内容才会渲染（after:content-[..]）',
    /after:content-\[(&#x27;|'){2}\]/.test(html),
    (html.match(/after:content-\[[^\]]*\]/) ?? ['无'])[0])
  ok('伪元素横向不扩（inset-x-0，避免盖住相邻按钮）',
    html.includes('after:inset-x-0'), '')
}

say('\n== ⑥ block 与透传属性 ==')
{
  const block = render({ block: true })
  ok('block 时占满一行', block.includes('w-full'), '')

  const passed = renderToStaticMarkup(
    h(Button, { type: 'submit', 'aria-label': '提交表单', 'data-x': '1' } as any, '提交'),
  )
  ok('透传 type', passed.includes('type="submit"'), '')
  ok('透传 aria-label', passed.includes('aria-label="提交表单"'), '')
  ok('透传 data-* 属性', passed.includes('data-x="1"'), '')
  // **默认 type="button"**：原生默认是 submit，放进 <form> 会变成提交按钮。
  // 本工程目前没有表单（这个坑还没踩到），但"按钮点了就提交"最难查。
  ok('**默认 type="button"**', /<button[^>]*type="button"/.test(render()), '')
  ok('传 type="submit" 时以传入的为准（{...props} 在后面）',
    passed.includes('type="submit"'), '')
}

say('\n== ⑦ 视觉铁律 ==')
{
  for (const variant of VARIANTS) {
    const html = render({ variant })
    ok(`${variant} 没有 #hex 色值`, !/#[0-9a-fA-F]{3,6}/.test(html), '')
  }
  ok('**hero 变体只用 hero-* token**（头图专用，不许出现在普通页面）',
    /hero: 'bg-hero-foreground/.test(src), '')
  ok('**danger 只给确认弹窗用（注释写明了）**',
    /danger：红底实心，只给"确认弹窗里的一次性决策"用/.test(src), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
