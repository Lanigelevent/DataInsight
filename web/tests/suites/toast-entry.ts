/* Toast：四个 tone 的图标 / 颜色映射，以及三条资源纪律
 *
 * 为什么要有这个套件：`Toast`（4KB）零测试，而它有两个**运行时才崩**的点：
 *
 *   ① `TONE_ICON[item.tone]` / `TONE_CLASS[item.tone]` —— 加了新 tone 却忘了补
 *      映射表，渲染时 `const Icon = undefined` 直接抛「Element type is invalid」，
 *      整个页面白屏。TypeScript 拦得住（映射表标了 as const），但改成 Record
 *      或新增时漏补就只剩运行时才知道。
 *   ② 定时器泄漏 —— 旧实现「每个 toast 都留一个野定时器」，组件卸载后
 *      仍会 setState。现在的实现用 `timers` 集合统一登记、卸载时全清。
 *
 * 还有两个容易写反的默认值：
 *   - `tone` 默认 'info'（不是 'success'——默认不该是"成功"）
 *   - `duration` 默认 2600ms，**0 表示不自动关闭**（不是"马上关"）
 *
 * 上一轮给 toast 加了 `--toast` / `--toast-foreground` 两个 token
 * （此前组件写死 bg-surface，门禁 G44 的 toast 对比度配对没有落点），
 * 这里一并钉住。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { ToastProvider, useToast, type ToastTone } from '@/shared/ui/Toast'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const src = fs.readFileSync('src/shared/ui/Toast.tsx', 'utf8')
const TONES: ToastTone[] = ['info', 'success', 'warning', 'danger']

say('== ① Provider 渲染 children，容器即使空着也在 ==')
{
  const html = renderToStaticMarkup(
    h(ToastProvider, null, h('p', null, '页面内容')),
  )
  ok('children 渲染了', html.includes('页面内容'), '')
  ok('**toast 容器始终在**（role=status 让读屏能感知后来的提示）',
    html.includes('role="status"'), '')
  ok('aria-live="polite"（不打断正在读的内容）', html.includes('aria-live="polite"'), '')
  ok('没有 toast 时容器里没有可见内容', !html.includes('关闭提示'), '')
  ok('固定层顶部让开顶栏（safe-top + 3.5rem）',
    html.includes('var(--safe-top)+3.5rem'), '')
  ok('固定层不带 margin（门禁 G42 的纪律）',
    /class="[^"]*fixed[^"]*"/.test(html) && !/class="[^"]*fixed[^"]*m[trblxy]?-\d/.test(html), '')
}

say('\n== ② 四个 tone 的图标与颜色映射都在 ==')
{
  // 映射表缺 key → 渲染时 const Icon = undefined → 「Element type is invalid」白屏
  for (const tone of TONES) {
    ok(`${tone} 有图标映射`, new RegExp(`^  ${tone}: [A-Z]`, 'm').test(src), '')
    ok(`${tone} 有颜色映射`, new RegExp(`^  ${tone}: 'text-`, 'm').test(src), '')
  }
  ok('**ToastTone 联合类型就是这四个**',
    /export type ToastTone = 'info' \| 'success' \| 'warning' \| 'danger'/.test(src), '')
  ok('颜色用语义 token（text-success / text-danger，不是写死色值）',
    /success: 'text-success'/.test(src) && /danger: 'text-danger'/.test(src), '')
}

say('\n== ③ 默认值：tone=info、duration=2600、0 不自动关 ==')
{
  ok("**默认 tone 是 info**（不该默认成'成功'）",
    /tone: options\.tone \?\? 'info'/.test(src), '')
  ok('默认 2600ms', /duration: options\.duration \?\? 2600/.test(src), '')
  ok('**duration > 0 才设定时器**（0 = 不自动关闭）',
    /if \(item\.duration > 0\)/.test(src), '')
}

say('\n== ④ 最多同时 3 条（slice(-2) + 1） ==')
{
  ok('**setItems 保留最近 2 条再加新的**',
    /setItems\(\(prev\) => \[\.\.\.prev\.slice\(-2\), item\]\)/.test(src), '')
  // 这条是"不堆满屏幕"的硬上限：连点 5 次只留最后 3 条
  ok('注释或实现里能看出上限是 3',
    /slice\(-2\)/.test(src), '')
}

say('\n== ⑤ 定时器：统一登记，卸载时全清 ==')
{
  ok('用 ref 存定时器集合', /const timers = useRef\(new Set<number>\(\)\)/.test(src), '')
  ok('**卸载时逐个清理**', /pending\.forEach\(\(timer\) => window\.clearTimeout\(timer\)\)/.test(src), '')
  ok('定时器触发后从集合里移除（不无限增长）',
    /timers\.current\.delete\(timer\)/.test(src), '')
  ok('**setItems 用函数式更新**（避免闭包拿到旧 items）',
    /setItems\(\(prev\) =>/.test(src), '')
}

say('\n== ⑥ toast 卡片用 toast token（上一轮为 G44 加的） ==')
{
  ok('**背景用 bg-toast**（不是写死 bg-surface）', src.includes('bg-toast'), '')
  ok('**文字用 text-toast-foreground**', src.includes('text-toast-foreground'), '')
  ok('标题与描述字级分得开（body / caption）',
    src.includes('text-body font-medium') && src.includes('text-caption text-muted-foreground'), '')

  // token 本身要在 tokens.css 里定义（否则 bg-toast 编译出来是空类）
  const tokens = fs.readFileSync('src/shared/styles/tokens.css', 'utf8')
  ok('tokens.css 定义了 --toast', /--toast:/.test(tokens), '')
  ok('tokens.css 定义了 --toast-foreground', /--toast-foreground:/.test(tokens), '')
  const tw = fs.readFileSync('tailwind.config.js', 'utf8')
  ok('tailwind 挂载了 toast 颜色', /toast: \{/.test(tw), '')
}

say('\n== ⑦ 关闭按钮与无障碍 ==')
{
  ok('关闭按钮有 aria-label', src.includes('aria-label="关闭提示"'), '')
  ok('关闭按钮满足 44px（size-11）', src.includes('size-11'), '')
  ok('关闭按钮用 ✕ 文本而不是图标（任何内核都能显示）',
    /✕/.test(src), '')
  ok('图标 aria-hidden', /aria-hidden/.test(src), '')
  ok('useToast 在没有 Provider 时返回空函数（不抛错）',
    /createContext<ToastContextValue>\(\{ toast: \(\) => undefined, dismiss: \(\) => undefined \}\)/.test(src), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
