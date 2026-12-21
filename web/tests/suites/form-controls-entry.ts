/* 表单与标识四件套：Badge / Input & Textarea / Switch / SearchInput
 *
 * 为什么要有这个套件：这四个（合计约 7.6KB）零测试，而它们各自都有一条
 * 「错了不报错、只是可访问性变差或点不中」的纪律：
 *
 *   Badge     状态色必须用 **`*-surface` 浅底**，不能用 `bg-x/15`。
 *             注释写明了原因：`bg-success/15` 叠在 surface 上会偏深，
 *             11px 小字在那种底上只有约 4.3:1（低于 4.5:1）。
 *   Input     `aria-invalid` **只在 error 时给**（给 false 也会让读屏念"无效"）；
 *             error 优先于 hint（两个都传时显示 error）。
 *   Switch    状态靠 `translate-x` 而不是只有颜色——第二重编码，
 *             色弱用户也能看出开没开。
 *   SearchInput 清空按钮**只在有内容时出现**，且点完要把焦点还给输入框
 *             （否则键盘收起，用户还得再点一次）；28px 视觉 + 44px 命中区。
 *
 * 这些全是"渲染出来看着没问题"的那一类，只能靠断言守。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { Badge, type BadgeTone } from '@/shared/ui/Badge'
import { Input, Switch, Textarea } from '@/shared/ui/Input'
import { SearchInput } from '@/shared/ui/SearchInput'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const badgeSrc = fs.readFileSync('src/shared/ui/Badge.tsx', 'utf8')
const inputSrc = fs.readFileSync('src/shared/ui/Input.tsx', 'utf8')
const searchSrc = fs.readFileSync('src/shared/ui/SearchInput.tsx', 'utf8')

say('== ① Badge：5 个 tone，且都用 *-surface 浅底 ==')
{
  const TONES: BadgeTone[] = ['neutral', 'primary', 'success', 'warning', 'danger']
  const bad: string[] = []
  for (const tone of TONES) {
    const html = renderToStaticMarkup(h(Badge, { tone }, tone))
    if (html === '' || /class="[^"]*undefined/.test(html)) bad.push(tone)
  }
  ok('5 个 tone 都能渲染', bad.length === 0, bad.join('、') || '全部正常')
  ok('默认 tone 是 neutral',
    /tone = 'neutral'/.test(badgeSrc), '')

  // **状态色用 *-surface**：bg-x/15 叠在 surface 上只有约 4.3:1（注释写明了）
  ok('success 用 success-surface 浅底', /success: 'bg-success-surface text-success'/.test(badgeSrc), '')
  ok('warning 用 warning-surface', /warning: 'bg-warning-surface text-warning'/.test(badgeSrc), '')
  ok('danger 用 danger-surface', /danger: 'bg-danger-surface text-danger'/.test(badgeSrc), '')
  // **必须先剥注释再查**：注释里就写着「`bg-success/15` 叠在 surface 上会偏深」
  // ——查裸词会被这句解释自己撞红（同类坑第十三次）。
  // 剥行注释比"查用法形态"更彻底：映射表里写什么形态都可能，注释却是统一样式。
  const badgeCode = badgeSrc.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
  ok('**没有用 bg-*/15 这种半透明叠色**',
    !/bg-(success|warning|danger)\/\d+/.test(badgeCode),
    (/bg-(?:success|warning|danger)\/\d+/.exec(badgeCode) ?? ['无'])[0])

  const html = renderToStaticMarkup(h(Badge, null, '标签'))
  ok('圆角胶囊形（rounded-full）', html.includes('rounded-full'), '')
  ok('小字级（text-caption）', html.includes('text-caption'), '')
  ok('透传 className 与属性',
    renderToStaticMarkup(h(Badge, { className: 'ml-2', 'data-x': '1' } as any, 'x')).includes('ml-2'), '')
}

say('\n== ② Input：label 绑定、aria-invalid、error 优先 ==')
{
  const withLabel = renderToStaticMarkup(h(Input, { label: '项目名', placeholder: '输入' }))
  ok('label 渲染了', withLabel.includes('<label'), '')
  ok('**label 的 htmlFor 指向 input 的 id**', (() => {
    const forId = /<label[^>]*for="([^"]*)"/.exec(withLabel)?.[1]
    const id = /<input[^>]*\sid="([^"]*)"/.exec(withLabel)?.[1]
    return forId !== undefined && forId === id
  })(), (/<label[^>]*for="([^"]*)"/.exec(withLabel) ?? [])[1])

  ok('**没有 error 时不写 aria-invalid**（写 false 也会让读屏念"无效"）',
    !withLabel.includes('aria-invalid'), '')

  const withError = renderToStaticMarkup(h(Input, { label: '邮箱', error: '格式不对' }))
  ok('error 时 aria-invalid=true', withError.includes('aria-invalid="true"'), '')
  ok('error 时边框变危险色', withError.includes('border-danger'), '')
  ok('error 文案渲染了', withError.includes('格式不对'), '')

  // error 与 hint 同时给：显示 error（它是更紧急的信息）
  const both = renderToStaticMarkup(h(Input, { hint: '随便填', error: '必填' }))
  ok('**error 优先于 hint**', both.includes('必填') && !both.includes('随便填'), '')

  const withHint = renderToStaticMarkup(h(Input, { hint: '可以留空' }))
  ok('只有 hint 时显示 hint 且用次要色',
    withHint.includes('可以留空') && withHint.includes('text-muted-foreground'), '')

  ok('满足最小点击区（min-h-tap）', withLabel.includes('min-h-tap'), '')

  // 传了 id 就用传入的（不覆盖调用方的绑定）
  const withId = renderToStaticMarkup(h(Input, { id: 'my-input', label: 'X' }))
  ok('**传了 id 就用传入的**', /<input[^>]*\sid="my-input"/.test(withId), '')
  ok('label 也跟着用传入的 id', /<label[^>]*for="my-input"/.test(withId), '')
}

say('\n== ③ Textarea：与 Input 同一套 ==')
{
  const html = renderToStaticMarkup(h(Textarea, { label: '备注', error: '太长' }))
  ok('label 绑定到 textarea', (() => {
    const forId = /<label[^>]*for="([^"]*)"/.exec(html)?.[1]
    const id = /<textarea[^>]*\sid="([^"]*)"/.exec(html)?.[1]
    return forId !== undefined && forId === id
  })(), '')
  ok('error 时 aria-invalid=true', html.includes('aria-invalid="true"'), '')
  ok('多行内边距（py-2.5 而不是 Input 的 min-h-tap）',
    html.includes('py-2.5'), '')
  ok('渲染成 textarea 元素', html.includes('<textarea'), '')
}

say('\n== ④ Switch：状态靠位置 + 颜色双通道 ==')
{
  const off = renderToStaticMarkup(h(Switch, { checked: false, onChange: () => {}, label: '开关' }))
  const on = renderToStaticMarkup(h(Switch, { checked: true, onChange: () => {} }))

  ok('role="switch"（读屏能识别成开关而不是按钮）', off.includes('role="switch"'), '')
  ok('**aria-checked 反映真实状态**',
    off.includes('aria-checked="false"') && on.includes('aria-checked="true"'), '')
  ok('开时滑块位移（translate-x-[22px]）', on.includes('translate-x-[22px]'), '')
  ok('关时滑块归位（translate-x-0.5）', off.includes('translate-x-0.5'), '')
  ok('**开时底色变化**（位置 + 颜色双通道，不只靠颜色）',
    on.includes('bg-primary') && off.includes('bg-muted'), '')
  ok('label 与开关在同一行且满足点击区', off.includes('min-h-tap'), '')

  const disabled = renderToStaticMarkup(
    h(Switch, { checked: false, onChange: () => {}, disabled: true }),
  )
  ok('禁用时真的 disabled', /\sdisabled=""/.test(disabled), '')
  ok('禁用时变淡', disabled.includes('opacity-50'), '')
}

say('\n== ⑤ SearchInput：清空按钮的条件渲染与焦点归还 ==')
{
  const empty = renderToStaticMarkup(h(SearchInput, { value: '', onChange: () => {}, placeholder: '搜索' }))
  ok('**空值时没有清空按钮**（否则点了个什么都不做的东西）', !empty.includes('清空搜索'), '')
  ok('放大镜图标 aria-hidden',
    /aria-hidden/.test(empty) && /<svg/.test(empty), '')
  ok('placeholder 渲染了', empty.includes('placeholder="搜索"'), '')
  ok('输入框有 aria-label（图标不能代替可访问名称）',
    empty.includes('aria-label="搜索"'), '')

  const filled = renderToStaticMarkup(
    h(SearchInput, { value: '超级市场', onChange: () => {}, placeholder: '搜索' }),
  )
  ok('有值时出现清空按钮', filled.includes('aria-label="清空搜索"'), '')
  ok('**清空按钮 28px 视觉但伪元素扩到 44px 命中区**',
    filled.includes('size-7') && filled.includes('after:-inset-2'), '')
  ok('**清空后把焦点还给输入框**（否则键盘收起，用户还得再点一次）',
    /onChange\(''\)\s*\n\s*inputRef\.current\?\.focus\(\)/.test(searchSrc), '')
  ok('用 ref 拿到输入框', /useRef<HTMLInputElement>\(null\)/.test(searchSrc), '')
  ok('左右留白给图标让位（px-9）', filled.includes('px-9'), '')
}

say('\n== ⑥ 视觉铁律 ==')
{
  for (const [name, html] of [
    ['Badge', renderToStaticMarkup(h(Badge, null, 'x'))],
    ['Input', renderToStaticMarkup(h(Input, { label: 'x' }))],
    ['Textarea', renderToStaticMarkup(h(Textarea, {}))],
    ['Switch', renderToStaticMarkup(h(Switch, { checked: true, onChange: () => {} }))],
    ['SearchInput', renderToStaticMarkup(h(SearchInput, { value: 'v', onChange: () => {}, placeholder: 'p' }))],
  ] as [string, string][]) {
    ok(`${name} 没有 #hex 色值`, !/#[0-9a-fA-F]{3,6}/.test(html), '')
  }
  ok('Input 用 border-input token（不是写死色值）', inputSrc.includes('border-input'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
