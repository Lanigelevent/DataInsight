/* 操作面板 ActionSheet：四个操作态都得对（危险 / 禁用 / 带图标 / 默认）
 *
 * 为什么要有这个套件：`ActionSheet`（4.9KB）零测试，而它是**删除操作的最后一道
 * 界面**——项目删除、数据集删除、报告删除都经由它。四种操作态的样式与语义
 * 各自不同，错了不报错：
 *
 *   - `destructive` 用错误色（删错东西的前提是"看起来不像删除"）
 *   - `disabled` 置灰且**真的点不动**（只是变灰而仍可点 = 假禁用）
 *   - 带图标的项图标 aria-hidden（装饰性，读屏不该念图标名）
 *   - 取消钮是**全宽实心**、与操作项拉开层级（素材的定位原话）
 *
 * 还有两条与 Dialog 同源的副作用纪律：锁 `main.scroll-y`（不只是 body）
 * 与 Esc 关闭。以及一条本组件独有的、容易写错的约定：
 *
 *   **点击操作项后不自动关闭**——`onSelect` 只回传 key，`open` 由调用方置 false。
 *   自动关闭看起来"更顺手"，但会让"二次确认"类操作无法在其中再弹一层。
 *
 * 静态渲染验结构与文案，副作用从源码验。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { Trash2 } from 'lucide-react'

import { ActionSheet } from '@/shared/ui/ActionSheet'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/shared/ui/ActionSheet.tsx', 'utf8')
const render = (props: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    h(ActionSheet, {
      open: true,
      actions: [{ key: 'a', label: '操作甲' }],
      ...props,
    } as any),
  )

say('== ① 关闭态：一个字都不渲染 ==')
{
  ok('**open=false 返回 null**', renderToStaticMarkup(h(ActionSheet, { open: false, actions: [] })) === '', '')
  ok('源码层面是 `if (!open) return null`', /if \(!open\) return null/.test(src), '')
}

say('\n== ② 结构：拖柄 + 标题 + 操作项 + 取消 ==')
{
  const html = render()
  ok('角色是 dialog 且标了 aria-modal',
    html.includes('role="dialog"') && html.includes('aria-modal="true"'), '')
  ok('aria-label 用标题', html.includes('aria-label="更多操作"'), '')
  ok('默认标题是「更多操作」', html.includes('更多操作'), '')
  ok('默认取消文案是「取消」', html.includes('取消'), '')
  ok('拖柄是装饰性的（aria-hidden）',
    /aria-hidden[^>]*class="mx-auto mb-2 h-1 w-8/.test(html), '')
  ok('操作项渲染成列表', html.includes('<ul class="stagger-list') && html.includes('<li>'), '')
  ok('遮罩是 aria-hidden 且可点关闭',
    /aria-hidden[^>]*class="absolute inset-0[^"]*bg-overlay\/45"/.test(html), '')
}

say('\n== ③ 四种操作态 ==')
{
  const html = render({
    actions: [
      { key: 'a', label: '普通项' },
      { key: 'b', label: '危险项', destructive: true },
      { key: 'c', label: '禁用项', disabled: true },
      { key: 'd', label: '带图标项', icon: Trash2 },
    ],
  })
  ok('四项都渲染', ['普通项', '危险项', '禁用项', '带图标项'].every((t) => html.includes(t)), '')

  // 用按钮片段隔离每种态，避免"颜色类在别处也出现"的误判
  const buttons = [...html.matchAll(/<button[^>]*>[\s\S]*?<\/button>/g)].map((m) => m[0])
  const find = (label: string) => buttons.find((b) => b.includes(label)) ?? ''

  ok('**危险项用错误色 text-danger**', find('危险项').includes('text-danger'), '')
  ok('普通项不用错误色', !find('普通项').includes('text-danger'), '')
  ok('**禁用项真的 disabled**（只是变灰而仍可点 = 假禁用）',
    /\sdisabled=""/.test(find('禁用项')) || /\sdisabled=/.test(find('禁用项')), find('禁用项').slice(0, 120))
  ok('禁用项用 disabled-foreground', find('禁用项').includes('text-disabled-foreground'), '')
  ok('**禁用项不带按压反馈**（点不动的控件不该有按下效果）',
    !find('禁用项').includes('active:bg-accent'), '')
  ok('普通项有按压反馈', find('普通项').includes('active:bg-accent'), '')

  ok('**带图标项渲染了 svg**', find('带图标项').includes('<svg'), '')
  // **不要断言图标的 aria-hidden**：lucide-react 的图标默认就带
  // `aria-hidden="true"`，源码里那个属性是冗余的——去掉它渲染结果不变
  // （实测：删掉 aria-hidden 后断言仍绿）。断言要验**本组件控制的东西**，
  // 否则就是在测第三方库。这里改验图标尺寸：本组件把它压到 18px
  // （lucide 默认 24px，在 15px 正文的行高里会撑大行）。
  // 尺寸靠 Tailwind 类 `size-[18px]` 控制，SVG 的 width/height 属性仍是
  // lucide 默认的 24（CSS 覆盖表现属性，视觉上是 18）。查 class 而不是属性。
  ok('**图标压到 18px**（默认 24px 会撑大行高）',
    find('带图标项').includes('size-[18px]'), '')
  ok('细描边（stroke-width 1.75，与正文同一视觉重量）',
    /stroke-width="1\.75"/.test(find('带图标项')), '')
  ok('没有图标的项不渲染空 svg 占位',
    !find('普通项').includes('<svg'), '')
}

say('\n== ④ 点击操作项不自动关闭（由调用方决定） ==')
{
  // 自动关闭会让"二次确认"类操作无法在其中再弹一层
  ok('**源码里操作项只调 onSelect，不调 onClose**',
    /onClick=\{\(\) => onSelect\?\.\(action\.key, action\)\}/.test(src), '')
  ok('注释里写明了这条约定',
    /点击后不自动关闭|不自动关闭，由调用方/.test(src), '')
  ok('回传 key 与整个 action（调用方不用再去数组里找）',
    /onSelect\?\.\(action\.key, action\)/.test(src), '')
}

say('\n== ⑤ 副作用：锁 main.scroll-y + Esc 关闭 ==')
{
  ok('**查询 main.scroll-y**（只锁 body 时遮罩上拖动仍能滚走背后页面）',
    /querySelector<HTMLElement>\('main\.scroll-y'\)/.test(src), '')
  ok('同时锁主滚动容器与 body',
    /scroller\.style\.overflow = 'hidden'/.test(src)
    && /document\.body\.style\.overflow = 'hidden'/.test(src), '')
  ok('关闭时各自还原',
    /scroller\.style\.overflow = previousOverflow/.test(src)
    && /document\.body\.style\.overflow = previousBodyOverflow/.test(src), '')
  ok('Esc 关闭', /event\.key === 'Escape'/.test(src), '')
  ok('用 window 监听且清理时移除',
    /window\.addEventListener\('keydown', handleKeyDown\)/.test(src)
    && /window\.removeEventListener\('keydown', handleKeyDown\)/.test(src), '')
}

say('\n== ⑥ 视觉：点击区、安全区、圆角、token ==')
{
  const html = render()
  ok('操作项满足最小点击区（min-h-tap）', html.includes('min-h-tap'), '')
  ok('取消钮更高一档（52px，与操作项拉开层级）', html.includes('min-h-[52px]'), '')
  ok('底部让出安全区', html.includes('pb-safe-bottom'), '')
  ok('取消钮是全宽实心', html.includes('w-full') && html.includes('bg-surface-subtle'), '')
  ok('遮罩用 token（bg-overlay/45，不是写死黑色）', html.includes('bg-overlay/45'), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
  // **查用法形态，不查裸词**：文件头注释里就写着「不用素材里的 --action-sheet-*
  // CSS 变量」——查裸词会被这句注释自己撞红（同类坑第十二次）。
  // 真正该拦的是**用它**：var(--action-sheet-…) 或 class 里写 var(...)
  ok('**没有素材里的 --action-sheet-* 变量**（移植时已换成 token）',
    !/var\(--action-sheet-/.test(src), '')
}

say('\n== ⑦ 标题与取消文案可覆盖 ==')
{
  const html = render({ title: '项目操作', cancelText: '放弃' })
  ok('标题用传入的', html.includes('项目操作') && !html.includes('更多操作'), '')
  ok('取消文案用传入的', html.includes('放弃') && !html.includes('>取消<'), '')
  ok('aria-label 跟着标题走', html.includes('aria-label="项目操作"'), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
