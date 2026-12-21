/* 加载 / 空 / 错误三态，加上迷你趋势线与它的方向判定
 *
 * 为什么要有这个套件：`Feedback.tsx`（2.8KB）与 `Sparkline.tsx`（2.5KB）零测试。
 *
 * Feedback 是**所有页面的三态门面**——加载中、没有数据、加载失败。它的纪律：
 *   - `SkeletonList` 的 `role="status" + aria-label="加载中"`：读屏用户要知道
 *     "这是在加载"而不是"页面是空的"
 *   - `EmptyState` 的 illustration 与 icon **二选一**（都传时插图优先，
 *     不留两个占位）
 *   - `ErrorState` 的「重新加载」按钮**只在有 onRetry 时出现**——
 *     画一个点了没反应的按钮比不画更糟
 *
 * Sparkline 的 `trendDirection` 是 **LineChart 与 Sparkline 共用的纯函数**，
 * 而它的 1% 阈值是「避免噪声触发红绿闪烁」的唯一防线——所以这里逐档测边界，
 * 不是"跑通就行"。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { Inbox } from 'lucide-react'

import { EmptyState, ErrorState, Skeleton, SkeletonList, Spinner } from '@/shared/ui/Feedback'
import { Sparkline, trendDirection } from '@/shared/ui/charts/Sparkline'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const sparkSrc = fs.readFileSync('src/shared/ui/charts/Sparkline.tsx', 'utf8')

say('== ① 加载态：Spinner / Skeleton / SkeletonList ==')
{
  ok('Spinner 对读屏隐藏（转圈没有语义）',
    renderToStaticMarkup(h(Spinner, {})).includes('aria-hidden'), '')
  ok('Spinner 有转动动画',
    renderToStaticMarkup(h(Spinner, {})).includes('animate-spin'), '')

  const sk = renderToStaticMarkup(h(Skeleton, {}))
  ok('Skeleton 对读屏隐藏', sk.includes('aria-hidden'), '')
  ok('Skeleton 有脉冲动画', sk.includes('animate-pulse'), '')

  // **SkeletonList 要给读屏一个"这是在加载"的信号**——否则它只是几个灰块
  const list = renderToStaticMarkup(h(SkeletonList, {}))
  ok('**SkeletonList 有 role="status"**', list.includes('role="status"'), '')
  ok('**SkeletonList 的 aria-label 说明在加载**', list.includes('aria-label="加载中"'), '')
  ok('默认 3 行', (list.match(/rounded-full bg-muted|animate-pulse/g) ?? []).length >= 3,
    String((list.match(/animate-pulse/g) ?? []).length))
  // **数行容器，不数骨架个数**：每行是 1 个圆 + 2 个条 = 3 个 Skeleton，
  // 数 animate-pulse 会得到 rows×3（第一版按 2 个写，5 行时得到 15 而不是 10）
  const rows5 = renderToStaticMarkup(h(SkeletonList, { rows: 5 }))
  ok('可指定行数（5 行 → 5 个行容器）',
    (rows5.match(/flex items-center gap-3 rounded-md border/g) ?? []).length === 5,
    String((rows5.match(/flex items-center gap-3 rounded-md border/g) ?? []).length))
  ok('每行 3 个骨架（1 圆 + 2 条）',
    (rows5.match(/animate-pulse/g) ?? []).length === 15,
    String((rows5.match(/animate-pulse/g) ?? []).length))
}

say('\n== ② 空态：插图与图标二选一，标题用最大档 ==')
{
  const bare = renderToStaticMarkup(h(EmptyState, { title: '还没有项目' }))
  ok('标题渲染了', bare.includes('还没有项目'), '')
  ok('**没有插图也没有图标时不留空占位**',
    !bare.includes('mb-4') && !bare.includes('mb-3 flex size-14'), '')
  ok('标题用 display 档（整页空态的门面）', bare.includes('text-display'), '')

  const withIcon = renderToStaticMarkup(h(EmptyState, { title: 'T', icon: Inbox }))
  ok('传图标时渲染圆形底 + 图标',
    withIcon.includes('size-14') && withIcon.includes('<svg'), '')
  ok('图标对读屏隐藏', /aria-hidden/.test(withIcon), '')

  const illustration = h('img', { src: 'x.png', alt: '', className: 'h-24' })
  const withIll = renderToStaticMarkup(h(EmptyState, { title: 'T', illustration }))
  ok('传插图时渲染插图', withIll.includes('<img'), '')

  // **两个都传时插图优先**——不留两个占位
  const bothWays = renderToStaticMarkup(h(EmptyState, { title: 'T', illustration, icon: Inbox }))
  ok('**插图与图标都传时只用插图**',
    bothWays.includes('<img') && !bothWays.includes('size-14'),
    bothWays.includes('size-14') ? '两者都渲染了' : '只用插图')

  const withDesc = renderToStaticMarkup(
    h(EmptyState, { title: 'T', description: '说明文字', action: h('button', null, '去创建') }),
  )
  ok('有描述时渲染描述', withDesc.includes('说明文字'), '')
  ok('有动作时渲染动作', withDesc.includes('去创建'), '')
  ok('没有描述时不留空段', !bare.includes('max-w-sm text-caption'), '')
}

say('\n== ③ 错误态：重试按钮只在能重试时出现 ==')
{
  const bare = renderToStaticMarkup(h(ErrorState, {}))
  ok('有「加载失败」标题', bare.includes('加载失败'), '')
  ok('**没传 message 时给默认提示**（不是空白）', bare.includes('请检查网络后重试'), '')
  ok('**没有 onRetry 时不出按钮**（点了没反应比没有更糟）',
    !bare.includes('重新加载'), '')

  const withRetry = renderToStaticMarkup(h(ErrorState, { onRetry: () => {} }))
  ok('传了 onRetry 就出按钮', withRetry.includes('重新加载'), '')

  const custom = renderToStaticMarkup(h(ErrorState, { message: '模型接口超时' }))
  ok('自定义 message 覆盖默认', custom.includes('模型接口超时') && !custom.includes('请检查网络'), '')
  ok('标题用危险色（状态色 + 文字双通道）', bare.includes('text-danger'), '')
}

say('\n== ④ trendDirection：1% 阈值逐档测（红绿闪烁的唯一防线） ==')
{
  ok('少于 2 个点 → flat', trendDirection([]) === 'flat' && trendDirection([5]) === 'flat', '')
  ok('完全持平 → flat', trendDirection([100, 100]) === 'flat', '')
  ok('明显上涨 → up', trendDirection([100, 150]) === 'up', '')
  ok('明显下跌 → down', trendDirection([100, 50]) === 'down', '')

  // **1% 阈值**：+1% 与 −1% 都不算变化（避免噪声触发红绿闪烁）
  ok('+1%（正好在阈值上）→ flat', trendDirection([100, 101]) === 'flat',
    String(trendDirection([100, 101])))
  ok('−1%（正好在阈值上）→ flat', trendDirection([100, 99]) === 'flat',
    String(trendDirection([100, 99])))
  ok('+1.1% → up', trendDirection([100, 101.1]) === 'up', String(trendDirection([100, 101.1])))
  ok('−1.1% → down', trendDirection([100, 98.9]) === 'down', String(trendDirection([100, 98.9])))

  // 首值为 0 的除零保护
  ok('首值 0、末值 0 → flat', trendDirection([0, 0]) === 'flat', '')
  ok('首值 0、末值为正 → up', trendDirection([0, 10]) === 'up', '')
  ok('首值 0、末值为负 → down', trendDirection([0, -10]) === 'down', '')

  // 负值基线：用 |first| 做分母，否则 -100 → -50 会被算成 down（实际是"亏损收窄"）
  ok('**负值基线用 |first| 做分母**（-100 → -50 是 up，不是 down）',
    trendDirection([-100, -50]) === 'up', String(trendDirection([-100, -50])))
  ok('-100 → -150 是 down', trendDirection([-100, -150]) === 'down', '')
}

say('\n== ⑤ Sparkline：空数据不画图，有数据画线 ==')
{
  const empty = renderToStaticMarkup(h(Sparkline, { data: [] }))
  ok('**少于 2 个点时只占位不画 svg**', !empty.includes('<svg'), '')
  ok('占位高度固定 36px（不抖动）', empty.includes('height:36px'), '')

  const one = renderToStaticMarkup(h(Sparkline, { data: [5] }))
  ok('单点也不画（一条线需要两个点）', !one.includes('<svg'), '')

  const two = renderToStaticMarkup(h(Sparkline, { data: [5, 9] }))
  ok('两点画 svg', two.includes('<svg'), '')
  ok('有折线', /<path[^>]*d="M0,/.test(two), '')
  ok('有面积（闭合路径）', /d="[^"]*Z"/.test(two), '')
  ok('**末端有圆点**（标出最新值的位置）', /<circle/.test(two), '')
}

say('\n== ⑥ Sparkline：只用 hero 前景色（深色头图专用） ==')
{
  ok('线用 stroke-hero-foreground', sparkSrc.includes('stroke-hero-foreground'), '')
  ok('面积用 fill-hero-foreground/10', sparkSrc.includes('fill-hero-foreground/10'), '')
  ok('圆点用 fill-hero-foreground', /className="fill-hero-foreground"/.test(sparkSrc), '')
  ok('**注释写明了只用于深色仪表盘头图**', /只用于深色仪表盘头图/.test(sparkSrc), '')
  ok('**涨跌不靠线色传递**（monochrome 的克制原则）',
    /涨跌语义不靠线色传递/.test(sparkSrc), '')

  const html = renderToStaticMarkup(h(Sparkline, { data: [1, 2, 3] }))
  ok('svg 有 role="img"', html.includes('role="img"'), '')
  ok('aria-label 带最新值',
    /aria-label="趋势迷你图，最新值 3"/.test(html), (/aria-label="([^"]*)"/.exec(html) ?? [])[1])
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
