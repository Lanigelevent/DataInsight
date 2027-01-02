/* 设置页：本机 Key 的处理是这里最要紧的一件事
 *
 * 为什么要有这个套件：`SettingsPage`（26KB）零测试，而它是**唯一让用户输入
 * 密钥的界面**。Key 的纪律写在源码注释里：
 *
 *   「Key 由用户本人填写，只写本机 localStorage，不随工程分发、不进任何后端。」
 *
 * 这几条里能机械验证的：
 *
 *   a) **输入框默认 `type="password"`**（不明文显示在屏幕上）
 *   b) **Key 只出现在 input 的 value 里**，不出现在任何文本节点 /
 *      aria-label / title —— 泄露到那些地方就等于把 Key 印在屏幕上
 *   c) 有显示 / 隐藏切换，且切换按钮的 aria-label 跟着状态变
 *   d) 未配置时要明说后果（"AI 洞察不可用"），而不是只留一个空输入框
 *   e) 有「清除本机数据」入口
 *
 * 页面能静态渲染：用 MemoryRouter 包裹 + mock localStorage / matchMedia 即可。
 * 交互（保存 / 测试连接 / 检查更新）拿不到，那部分由各自的 lib 套件覆盖。
 */
import fs from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement as h } from 'react'
import { MemoryRouter } from 'react-router-dom'

import { SettingsPage } from '@/app/pages/SettingsPage'
import { APP_VERSION } from '@/shared/config/app'
import { clearApiKey, getApiKey, setApiKey } from '@/shared/lib/stepfun'

let pass = 0, fail = 0
const ok = (l: string, c: boolean, d = '') => {
  if (c) { pass++; say(`  ok   ${l}${d ? ` → ${d}` : ''}`) }
  else { fail++; say(`FAIL  ${l}${d ? ` → ${d}` : ''}`) }
}

const store = new Map<string, string>()
const sessionStore = new Map<string, string>()
const makeStorage = (map: Map<string, string>) => ({
  getItem: (k: string) => map.get(k) ?? null,
  setItem: (k: string, v: string) => map.set(k, String(v)),
  removeItem: (k: string) => map.delete(k),
  clear: () => map.clear(),
  key: (i: number) => [...map.keys()][i],
  get length() { return map.size },
})
;(globalThis as any).window = {
  localStorage: makeStorage(store),
  sessionStorage: makeStorage(sessionStore),
}
;(globalThis as any).localStorage = (globalThis as any).window.localStorage
;(globalThis as any).sessionStorage = (globalThis as any).window.sessionStorage
// 页面里有个 ResponsiveDialog 之类会问 matchMedia；SSR 下没有，补一个
;(globalThis as any).matchMedia = () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
})

const renderPage = () =>
  renderToStaticMarkup(h(MemoryRouter, null, h(SettingsPage)))

// **假 Key 不能长得像真 Key**：docs-consistency 有一条「src 与 tests 里都没有
// 硬编码的密钥」（扫的是 `sk-` 前缀加一长串字母数字），第一版用一个那样的
// 字符串当夹具就被它扫到了——**连注释里写一遍也会被扫到**（这条注释自己
// 就撞过一次）。那条断言是对的：它在防真 Key 被粘进仓库，不该为测试放宽。
// 设置页只把它当普通字符串存，不校验前缀，所以换成不含该前缀的写法不影响断言。
const FAKE_KEY = 'test-key-1234567890abcdef'

say('== ① 页面能渲染，关键区块都在 ==')
{
  store.clear(); sessionStore.clear()
  const html = renderPage()
  ok('渲染出了内容', html.length > 1000, `${html.length} 字节`)
  ok('有大模型接入区块', html.includes('大模型接入'), '')
  ok('有 API Key 一节', html.includes('Step API Key'), '')
  ok('有计费与 Key 说明', html.includes('计费与 Key 说明'), '')
  ok('有清除本机数据入口', html.includes('清除本机数据'), '')
  ok('**版本号来自 APP_VERSION**（不是写死的字符串）',
    html.includes(APP_VERSION), `期望含 ${APP_VERSION}`)
  ok('没有 #hex 色值', !/#[0-9a-fA-F]{3,6}/.test(html), '')
}

say('\n== ② 未配置 Key：明说后果 ==')
{
  store.clear(); sessionStore.clear()
  const html = renderPage()
  ok('**说明未配置**', html.includes('未配置'), '')
  ok('**说明后果：AI 洞察不可用**（不是只留一个空输入框）',
    html.includes('AI 洞察不可用'), '')
}

say('\n== ③ 已配置 Key：状态变化 ==')
{
  store.clear(); sessionStore.clear()
  sessionStore.set('app.stepfun.apiKey', JSON.stringify(FAKE_KEY))
  const html = renderPage()
  ok('不再说"未配置"', !html.includes('未配置，AI 洞察不可用'), '')
  ok('页面仍能渲染', html.length > 1000, `${html.length} 字节`)
}

say('\n== ④ 安全：Key 只出现在 password input 的 value 里 ==')
{
  store.clear(); sessionStore.clear()
  sessionStore.set('app.stepfun.apiKey', JSON.stringify(FAKE_KEY))
  const html = renderPage()

  ok('**输入框默认 type="password"**（不明文显示）',
    /<input[^>]*type="password"/.test(html), '')

  // **Key 的全部出现位置必须都在 input 的 value 属性里**。
  // 泄露到文本节点 / aria-label / title / placeholder 就等于印在屏幕上。
  const occurrences: number[] = []
  let idx = html.indexOf(FAKE_KEY)
  while (idx >= 0) { occurrences.push(idx); idx = html.indexOf(FAKE_KEY, idx + 1) }
  ok('Key 在渲染输出里只出现 1 次', occurrences.length === 1, String(occurrences.length))

  if (occurrences.length === 1) {
    // 往前找最近的 `<input`，确认它就在这个标签的 value 里
    const before = html.slice(0, occurrences[0])
    const lastInput = before.lastIndexOf('<input')
    const lastTagEnd = before.lastIndexOf('>')
    ok('**它出现在 input 标签内部**（不是文本节点）',
      lastInput > lastTagEnd, `input@${lastInput} / 上一个标签结束@${lastTagEnd}`)
    ok('**就在 value 属性里**',
      /value="$/.test(before), before.slice(-20))
  }

  ok('aria-label 里没有 Key（否则读屏会念出来）',
    !new RegExp(`aria-label="[^"]*${FAKE_KEY}`).test(html), '')
  ok('title 里没有 Key', !new RegExp(`title="[^"]*${FAKE_KEY}`).test(html), '')
  ok('**页面文本节点里没有 Key**',
    !html.replace(/<input[^>]*>/g, '').includes(FAKE_KEY), '')
}

say('\n== ⑤ 显示 / 隐藏切换 ==')
{
  store.clear(); sessionStore.clear()
  sessionStore.set('app.stepfun.apiKey', JSON.stringify(FAKE_KEY))
  const html = renderPage()
  ok('有"显示 Key"按钮', html.includes('显示 Key'), '')
  ok('**切换按钮的 aria-label 说明动作**',
    /aria-label="(显示|隐藏) Key"/.test(html), (/aria-label="([^"]*Key[^"]*)"/.exec(html) ?? [])[1])
  ok('默认显示的是"显示 Key"（即当前隐藏）', html.includes('显示 Key'), '')
}

say('\n== ⑥ Key 相关的说明与动作都在 ==')
{
  store.clear(); sessionStore.clear()
  sessionStore.set('app.stepfun.apiKey', JSON.stringify(FAKE_KEY))
  const html = renderPage()
  ok('有"保存 Key"按钮', html.includes('保存 Key'), '')
  ok('有"测试连接"按钮', html.includes('测试连接'), '')
  ok('说明了 Key 的来处（阶跃星辰开放平台 → 控制台）',
    html.includes('阶跃星辰开放平台') && html.includes('控制台'), '')
  ok('说明了 Key 的存在范围（本机 / 不随工程分发）',
    /本机|localStorage|不进任何后端/.test(html) || html.includes('只写本机'), '')
}

say('\n== ⑦ Key 存储纪律：只进 sessionStorage，旧 localStorage 键迁走即删 ==')
{
  store.clear(); sessionStore.clear()
  setApiKey(FAKE_KEY)
  ok('setApiKey 写入 sessionStorage', sessionStore.get('app.stepfun.apiKey') === JSON.stringify(FAKE_KEY), String(sessionStore.get('app.stepfun.apiKey')))
  ok('setApiKey 不写 localStorage', !store.has('app.stepfun.apiKey'), JSON.stringify([...store.keys()]))
  ok('getApiKey 从 sessionStorage 读回', getApiKey() === FAKE_KEY, getApiKey())
  // 旧版明文键：首次读取迁移进本会话后立刻抹掉旧键
  sessionStore.clear()
  store.set('app.stepfun.apiKey', JSON.stringify(FAKE_KEY))
  ok('旧 localStorage 键读取时迁入 sessionStorage', getApiKey() === FAKE_KEY && sessionStore.get('app.stepfun.apiKey') === JSON.stringify(FAKE_KEY), '')
  ok('迁移后旧 localStorage 键已删除', !store.has('app.stepfun.apiKey'), JSON.stringify([...store.keys()]))
  clearApiKey()
  ok('clearApiKey 抹掉 sessionStorage', !sessionStore.has('app.stepfun.apiKey') && getApiKey() === '', '')
  store.clear(); sessionStore.clear()
  const html = renderPage()
  ok('未配置态仍按未配置渲染', html.includes('未配置'), '')
}

say('\n== ⑧ 空草稿不静默清 Key + 接入行点击区 ==')
{
  const pageSrc = fs.readFileSync('src/app/pages/SettingsPage.tsx', 'utf8')
  ok('空草稿按主按钮不再静默清 Key：需显式「清除 Key」+ 二次确认',
    /if \(keyDraft\.trim\(\) === ''\) \{[\s\S]{0,260}confirmDestructive\(/.test(pageSrc) &&
      pageSrc.includes("keyDraft.trim() === '' && hasKey ? '清除 Key' : '保存 Key'"), '')
  ok('未配置且草稿为空时保存键禁用（防误触）',
    pageSrc.includes("disabled={keyDraft.trim() === '' && !hasKey}"), '')
  ok('清除 Key 分支也重置搜索会话（与保存分支对齐）',
    /clearApiKey\(\)[\s\S]{0,120}resetSearchSession\(\)/.test(pageSrc), '')
  ok('四条接入行都满足最小点击区（min-h-tap）',
    (pageSrc.match(/min-h-tap/g) ?? []).length >= 4,
    String((pageSrc.match(/min-h-tap/g) ?? []).length))
}

say(`\n结果：${pass} 通过，${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
