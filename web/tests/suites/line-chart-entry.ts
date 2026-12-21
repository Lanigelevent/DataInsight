/* LineChart 的绘制性质：注释里写明的六条「旧实现踩过」的坑，逐条钉住
 *
 * 为什么要有这个套件：BarChart 有测试（drill-down 套件用到了），同年同源的
 * LineChart（8.9KB、折线图）却零覆盖。而它的源码注释里明明白白写着：
 *
 *   「两条必须保证的性质（旧实现都踩过）：
 *     · 最后一档 ≥ 最大值 —— max=12000、step=5000 时旧实现停在 10000，
 *       峰值被画到绘图区上方、被 SVG 裁掉——图看起来比真实数据低。
 *     · 区间包含 0，负值也要有位置：全负的利润列此前整条画到图外。」
 *
 * 以及「面积基线放在 0 轴上（不是绘图区底边）：有负值时基线要在中间，
 * 否则面积会把负值段一起涂满，视觉上变成"全是正的"。」
 *
 * **这些坑修过一次，但没有任何测试阻止它们回来。** 三条都是"图看起来没错、
 * 实际是错的"——最需要自动验证的一类。
 *
 * SSR 下 useElementWidth 返回 fallback 300（useEffect 不跑），所以坐标是确定的，
 * 可以精确断言。轴标靠 `x="34"`（PAD_LEFT - 6）识别，X 轴标签靠 `y="174"`
 * （HEIGHT - 6）识别——注释里说"验输出不验源码"，这里同样只读渲染结果。
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'

import { LineChart } from '@/shared/ui/charts/LineChart'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const render = (data: { x: string; y: number }[], format?: (v: number) => string) =>
  renderToStaticMarkup(h(LineChart, { data, format }))

/** 轴刻度标签（x=34 的那一列）。返回解析后的数值——`15K` → 15000 */
function axisTicks(html: string): { raw: string; value: number }[] {
  const parse = (raw: string): number => {
    const m = /^(-?[\d,.]+)([KM]?)$/.exec(raw)
    if (!m) return NaN
    const base = Number(m[1].replace(/,/g, ''))
    return m[2] === 'K' ? base * 1e3 : m[2] === 'M' ? base * 1e6 : base
  }
  return [...html.matchAll(/<text x="34"[^>]*>([^<]*)<\/text>/g)].map((m) => ({
    raw: m[1],
    value: parse(m[1]),
  }))
}

/** X 轴标签（y=174 的那一行） */
function xLabels(html: string): string[] {
  return [...html.matchAll(/<text x="[\d.]+" y="174"[^>]*>([^<]*)<\/text>/g)].map((m) => m[1])
}

/** 折线 path 的 d（第一个没有 fill 面积的那个：面积 path 以 Z 结尾） */
function linePath(html: string): string {
  return [...html.matchAll(/<path[^>]*d="([^"]*)"/g)].map((m) => m[1]).find((d) => !d.endsWith('Z')) ?? ''
}
function areaPath(html: string): string {
  return [...html.matchAll(/<path[^>]*d="([^"]*)"/g)].map((m) => m[1]).find((d) => d.endsWith('Z')) ?? ''
}

say('== ① 空数据与单点 ==')
{
  ok('空数据给空态文案', render([]).includes('没有可绘制的数据'), '')
  ok('空数据不画 svg', !render([]).includes('<svg'), '')
  const one = render([{ x: '2024-01', y: 500 }])
  // width=300, PAD_LEFT=40, PAD_RIGHT=12 → plotWidth=248；单点居中 = 40 + 124 = 164
  ok('**单点画在绘图区正中**（不是贴左边）', linePath(one).startsWith('M164,'), linePath(one).slice(0, 20))
  ok('单点不画面积（一条线没有面积可填）', areaPath(one) === '', areaPath(one).slice(0, 40))
}

say('\n== ② 最后一档 ≥ 最大值（旧实现把峰值画到图外） ==')
{
  // 注释里的原例：max=12000、step=5000 时旧实现停在 10000
  const html = render([
    { x: 'a', y: 2000 },
    { x: 'b', y: 12000 },
  ])
  const ticks = axisTicks(html)
  const maxTick = Math.max(...ticks.map((t) => t.value))
  ok('**最高刻度 ≥ 数据最大值**', maxTick >= 12000, `最高刻度 ${maxTick}，数据峰值 12000`)
  ok('数据峰值落在绘图区内（y ≥ PAD_TOP=16）',
    [...linePath(html).matchAll(/[ML][\d.]+,([\d.]+)/g)]
      .map((m) => Number(m[1]))
      .every((y) => y >= 16),
    [...linePath(html).matchAll(/[ML][\d.]+,([\d.]+)/g)].map((m) => m[1]).join(','))

  // 换一批数量级不同的数据，同一条性质要成立
  for (const [label, ys] of [
    ['小数', [0.3, 0.9]],
    ['大数', [1_800_000, 2_400_000]],
    ['跨量级', [5, 800_000]],
  ] as [string, number[]][]) {
    const t = axisTicks(render(ys.map((y, i) => ({ x: `p${i}`, y }))))
    ok(`${label}：最高刻度 ≥ ${Math.max(...ys)}`,
      Math.max(...t.map((x) => x.value)) >= Math.max(...ys),
      `刻度 ${t.map((x) => x.raw).join('/')}`)
  }
}

say('\n== ③ 区间包含 0（全负的利润列曾整条画到图外） ==')
{
  // **用例必须"远离 0"才能验到这条**。第一版用 [-12000, -2000]，把
  // `Math.min(v, 0)` 去掉后 `ceil(-2000/5000)*5000` 恰好落到 0，刻度仍是
  // [-15K,-10K,-5K,0]——测试全绿而 bug 已经在了。实测发现于双向验证。
  //
  // 另外这条性质有**两层防护**：组件内的 `maxY/minY` 已 clamp 过 0，
  // `niceTicks` 内又 clamp 一次。单改一层不改行为（实测 37 全绿），
  // 同时改两层才红。这不算断言的缺陷——双保险是好事；
  // 但双向验证时必须知道这一点，否则会误判"断言无效"。
  //
  // 现在的两组都远离 0：
  //  · 全正 [8000, 12000]：强制含 0 时是 0/5K/10K/15K；不含 0 时是 8K..12K
  //  · 全负 [-12000, -8000]：强制含 0 时是 -15K..0；不含 0 时是 -12K..-8K
  for (const [label, ys] of [
    ['全正且远离 0', [8000, 10000, 12000]],
    ['全负且远离 0', [-12000, -10000, -8000]],
  ] as [string, number[]][]) {
    const t = axisTicks(render(ys.map((y, i) => ({ x: `p${i}`, y }))))
    ok(`${label}：刻度包含 0`, t.some((x) => x.value === 0), t.map((x) => x.raw).join('/'))
  }

  // 全负数据的每个点都要落在绘图区内——"整条画到图外"的那个坑
  const neg = render([
    { x: '2024-01', y: -8000 },
    { x: '2024-02', y: -2000 },
    { x: '2024-03', y: -12000 },
  ])
  const ys2 = [...linePath(neg).matchAll(/[ML][\d.]+,([\d.]+)/g)].map((m) => Number(m[1]))
  ok('**全负数据的每个点都在绘图区内**', ys2.length === 3 && ys2.every((y) => y >= 16 && y <= 156),
    ys2.map((y) => y.toFixed(1)).join(','))
  ok('全负数据的最低刻度 ≤ −12000',
    Math.min(...axisTicks(neg).map((x) => x.value)) <= -12000,
    axisTicks(neg).map((x) => x.raw).join('/'))

  // 正负混合：0 轴要在中间某处，不在底边
  const mixed = render([{ x: 'a', y: -5000 }, { x: 'b', y: 5000 }])
  const ticksMixed = axisTicks(mixed)
  ok('正负混合时刻度跨 0', ticksMixed.some((t) => t.value < 0) && ticksMixed.some((t) => t.value > 0),
    ticksMixed.map((t) => t.raw).join('/'))
}

say('\n== ④ 面积基线放在 0 轴上，不是绘图区底边 ==')
{
  // 这条只有在**有负值**时才能区分：全正时 0 轴恰好就是底边。
  // 取正负混合，基线应落在绘图区中间某处（16 < y < 156），而不是 156。
  const html = render([
    { x: 'a', y: -5000 },
    { x: 'b', y: 5000 },
  ])
  const area = areaPath(html)
  // 面积 d 形如：M… L… L<xLast>,<baseline> L<xFirst>,<baseline> Z
  const closes = [...area.matchAll(/L([\d.]+),([\d.]+)/g)].map((m) => Number(m[2]))
  const baseline = closes[closes.length - 1]
  ok('**基线不在底边（156）**', baseline !== 156, `基线 y=${baseline}`)
  ok('基线与 0 刻度同高', (() => {
    const zero = [...html.matchAll(/<text x="34" y="([\d.]+)"[^>]*>0<\/text>/g)].map((m) => Number(m[1]))
    // 轴标比刻度线低 4px（源码 `y={yAt(tick) + 4}`，文字基线对齐），所以比的是 +4
    return zero.length === 1 && Math.abs(zero[0] - 4 - baseline) < 0.01
  })(), `基线 ${baseline}`)

  // 全正时基线就是底边——这是对的上一条的对照（防止把"基线在中间"写死）
  const allPositive = render([{ x: 'a', y: 100 }, { x: 'b', y: 900 }])
  const posCloses = [...areaPath(allPositive).matchAll(/L([\d.]+),([\d.]+)/g)].map((m) => Number(m[2]))
  ok('全正时基线就在底边（0 轴 = 最低刻度）',
    Math.abs(posCloses[posCloses.length - 1] - 156) < 0.01,
    String(posCloses[posCloses.length - 1]))
}

say('\n== ⑤ 刻度标签不出现浮点脏值 ==')
{
  // 浮点累加会产出 0.30000000000000004——注释里点名的坑
  for (const ys of [[0.1, 0.9], [0.3, 0.7], [0.01, 0.09]]) {
    const ticks = axisTicks(render(ys.map((y, i) => ({ x: `p${i}`, y }))))
    const dirty = ticks.filter((t) => t.raw.includes('0000') || t.raw.includes('9999'))
    ok(`${ys.join('~')}：刻度标签没有浮点脏值`,
      dirty.length === 0, ticks.map((t) => t.raw).join('/'))
  }
}

say('\n== ⑥ 轴刻度用紧凑格式，不混搭 ==')
{
  const ticks = axisTicks(render([
    { x: 'a', y: 2000 },
    { x: 'b', y: 20000 },
  ]))
  // 同轴不能出现「10K」与「15,000」两种写法
  const styles = new Set(ticks.map((t) => (t.raw === '0' ? 'zero' : /[KM]$/.test(t.raw) ? 'compact' : 'plain')))
  ok('**同一轴上只有一种数值格式**（0 除外）', styles.size <= 2 && !(styles.has('compact') && styles.has('plain')),
    ticks.map((t) => t.raw).join('/'))
  ok('大数刻度用 K', ticks.some((t) => /K$/.test(t.raw)), ticks.map((t) => t.raw).join('/'))
}

say('\n== ⑦ X 轴标签：首 / 中 / 末，长标签截断 ==')
{
  const three = render([
    { x: '2024-01', y: 1 },
    { x: '2024-02', y: 2 },
    { x: '2024-03', y: 3 },
  ])
  ok('3 个点全标（首/中/末就是全部）', xLabels(three).join('|') === '2024-01|2024-02|2024-03',
    xLabels(three).join('|'))

  // 7 个点：只标首、中、末三个，中间的不标（否则 375px 上标签会叠成一团）
  const many = render(Array.from({ length: 7 }, (_, i) => ({ x: `p${i}`, y: i })))
  ok('**7 个点只标首/中/末**', xLabels(many).length === 3, xLabels(many).join('|'))
  ok('标的是第 0 / 3 / 6 个', xLabels(many).join('|') === 'p0|p3|p6', xLabels(many).join('|'))

  const long = render([{ x: '2024年第一季度汇总', y: 1 }, { x: '短', y: 2 }])
  const labels = xLabels(long)
  // '2024年第一季' 恰好 8 个字符（4 数字 + 4 汉字），slice(0,8) 取的就是它
  ok('长标签截到 8 字 + 省略号', labels.some((l) => l === '2024年第一季…'), labels.join('|'))
  ok('短标签不截断', labels.includes('短'), labels.join('|'))
}

say('\n== ⑧ 趋势色：涨绿 / 跌红 / 平灰 ==')
{
  const up = render([{ x: 'a', y: 100 }, { x: 'b', y: 200 }])
  const down = render([{ x: 'a', y: 200 }, { x: 'b', y: 100 }])
  const flat = render([{ x: 'a', y: 100 }, { x: 'b', y: 100 }])
  ok('上涨用 fill-success（末端 marker / 数值标签）', up.includes('fill-success'), '')
  ok('下跌用 fill-danger', down.includes('fill-danger'), '')
  ok('持平用 fill-muted-foreground', flat.includes('fill-muted-foreground'), '')
  // 线本体保持系列色，不随涨跌变——图表语言统一
  ok('折线本体始终是 stroke-series-1（不随涨跌变色）',
    up.includes('stroke-series-1') && down.includes('stroke-series-1'), '')
}

say('\n== ⑨ 无障碍与视觉铁律 ==')
{
  const html = render([
    { x: '2024-01', y: 1200 },
    { x: '2024-02', y: 3400 },
  ])
  ok('svg 有 role="img"', html.includes('role="img"'), '')
  ok('aria-label 说明点数与最新值',
    /aria-label="折线图，共 2 个数据点，最新值 3,400"/.test(html),
    (/aria-label="([^"]*)"/.exec(html) ?? [])[1])
  ok('单系列不画图例', !html.includes('legend'), '')
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')

  // 自定义 format 只影响数据标签，不影响轴刻度（轴刻度固定紧凑格式）
  const custom = render(
    [{ x: 'a', y: 1000 }, { x: 'b', y: 2000 }],
    (v) => `${v} 元`,
  )
  // format 是 (v) => `${v} 元`，插值不经过千分位
  ok('自定义 format 用在末端数值上', custom.includes('2000 元'), '')
  ok('但轴刻度仍是紧凑格式（不出现「1K 元」混搭）',
    !axisTicks(custom).some((t) => t.raw.includes('元')), axisTicks(custom).map((t) => t.raw).join('/'))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
