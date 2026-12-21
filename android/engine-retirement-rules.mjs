/*
 * 退役账的状态机规则（批 CT-1-pre · A4）——唯一一处"账与盘怎么算一致"的地方。
 *
 * 为什么单独成模块：账（`engine-retirement.json`）由 `engine-retirement-build.mjs` 生成，
 * 而复核它的判据住在 `ci-probe.mjs` 的 `engine-retirement-ledger` facet。两边各写一遍"什么算矛盾"
 * 就是两处权威（C-036），而 CT-1-f 那天要一次性删 13 件——**状态翻错、facet 没摘、文件没删净**
 * 这三种形状如果只靠人核对，就是"删了退役件、引用它的判据静默变绿"那一族事故的入口。
 *
 * 所以规则放这儿（纯函数、零副作用、可离线正反两试），生成器与尺子都从这里取口径，
 * 并且 `SELF_TEST_CASES` 让这条规则**当场自证有牙**：不依赖"恰好有人把状态写错"。
 */

/** 账上允许的状态取值。写进规则而不是散在文案里，是为了让"未知状态"本身成为一条可红的形状。 */
export const SURFACE_STATUSES = Object.freeze(['pending', 'retired'])
export const CAP_STATUSES = Object.freeze(['blocked', 'closed'])

/**
 * 本机供给的构造记号（批 CT-1-f 第一刀立的护栏）。
 *
 * 立案现场：退役账是 CT-1-a 冻的，而 CT-1-b/c 把 `StudioClient` 与 `SessionRepository` 的构造
 * 搬进了两个账上写着 retire 的文件（EngineClient.kt）。照账整文件删会连本机供给一起删掉——
 * 「退役成功、功能归零」。A4 原有的正反向锁只查文件/符号在场与 facet 引用，**查不到这一层**。
 *
 * 所以：退役件里只要还出现这些构造，就红着催「先搬后删」；写着 retired 更是硬红。
 * 清单住在这里一处，生成器与尺子都从这儿取（两处各写一份就是两个漂移源）。
 */
export const LOCAL_SUPPLY_CTOR = Object.freeze(['SessionRepository(', 'StudioClient('])

/**
 * @param {Array<object>} surfaces 账里的退役面
 * @param {(file: string) => boolean} fileExists 该文件此刻在不在盘上
 * @param {(file: string, symbol: string) => boolean} symbolPresent 剥注释后该符号还在不在该文件里
 * @param {(surfaceId: string) => string[]} facetRefsFor 还有哪些 facet 引用这一件
 * @returns {string[]} 矛盾清单（空 = 账与盘一致）
 */
export function ledgerStatusIssues({ surfaces = [], fileExists, symbolPresent, facetRefsFor, hostsLocalSupply } = {}) {
  const bad = []
  for (const s of surfaces) {
    const id = String(s?.id ?? '(无 id)')
    const status = String(s?.status ?? '')
    const exists = Boolean(fileExists && fileExists(s.file))
    const symbols = Array.isArray(s.symbols) ? s.symbols : []
    const alive = exists && symbols.length > 0 && symbols.every((sym) => symbolPresent && symbolPresent(s.file, sym))
    const refs = facetRefsFor ? facetRefsFor(id) : []
    if (!SURFACE_STATUSES.includes(status)) {
      bad.push(`退役件 ${id} 的 status 是「${status || '(空)'}」，不在允许取值 ${JSON.stringify(SURFACE_STATUSES)} 里：状态字不可使时整本账无从判读`)
      continue
    }
    /* 反向锁：说已退役，东西却还在盘上（或还有 facet 引用它）——"没删干净先改状态"就是给自己开脱。 */
    if (status === 'retired') {
      /* keepFile 那一格（宿主类留着、退役的只是那一行 bootstrap）不适用"符号全数在场就红"：
       * 它的"退役已生效"由 lock 锚钉（生成器在锚点命中 0 时抛）。其余各件仍按原口径判。 */
      if (alive && !s.keepFile) bad.push(`退役件 ${id} 写着 retired，但 ${s.file} 里那些符号仍全数在场：先把件真删掉再翻状态`)
      if (refs.length) bad.push(`退役件 ${id} 写着 retired，却仍被这些 facet 引用（${refs.join('、')}）：引用了已退役符号的尺子不许静默失效，必须同批改锁或整件退役`)
    }
    /* 正向锁：文件已经不在盘上而账还写 pending —— 删了不说，账就成了愿望。 */
    if (status === 'pending' && !exists) {
      bad.push(`退役件 ${id} 写着 pending，但 ${s.file} 已经不在盘上：要么状态该翻成 retired（并同批改引用它的 facet），要么这文件是被误删的`)
    }
    /* 先搬后删护栏：这件里还装着本机供给 ⇒ 不许翻 retired；pending 也红着催搬。 */
    const hosting = exists && hostsLocalSupply ? hostsLocalSupply(s.file) : []
    if (hosting.length) {
      const what = hosting.join('、')
      bad.push(status === 'retired'
        ? `退役件 ${id} 写着 retired，但 ${s.file} 里还装着本机供给（${what}）：先把它搬到与引擎无关的持有者上，再删这一件——否则退役成功、功能归零`
        : `退役件 ${id} 还装着本机供给（${what}）：这一件归 ${s.closesIn || '(未写)'} 删，删之前必须先搬（本机供给不许跟着退役件一起消失）`)
    }
  }
  return bad
}

/**
 * 自证：三条合成人现场，各自的期望结果都写死在这里。
 * 真实账此刻全是 pending（一件未退），所以正向锁只能靠这三条走到红——
 * 没有它们，这条规则就是"只在出事时才响、而永远不会出事"的恒绿证书（C-037 双向闭合）。
 */
export const SELF_TEST_CASES = Object.freeze([
  {
    name: 'retired 但文件与符号仍在场 ⇒ 必红',
    surfaces: [{ id: 'demo-a', file: 'x.js', symbols: ['Foo'], status: 'retired' }],
    fileExists: () => true,
    symbolPresent: () => true,
    facetRefsFor: () => [],
    expectRed: true,
  },
  {
    name: 'retired 但仍有 facet 引用 ⇒ 必红（哪怕文件真删了）',
    surfaces: [{ id: 'demo-b', file: 'y.js', symbols: ['Bar'], status: 'retired' }],
    fileExists: () => false,
    symbolPresent: () => false,
    facetRefsFor: () => ['probe-watchdog'],
    expectRed: true,
  },
  {
    name: 'pending 但文件已不在盘上 ⇒ 必红（删了不说=账成愿望）',
    surfaces: [{ id: 'demo-c', file: 'z.js', symbols: ['Baz'], status: 'pending' }],
    fileExists: () => false,
    symbolPresent: () => false,
    facetRefsFor: () => [],
    expectRed: true,
  },
  {
    name: 'retired、件已消失、无人引用 ⇒ 必不红（防恒红）',
    surfaces: [{ id: 'demo-d', file: 'w.js', symbols: ['Qux'], status: 'retired' }],
    fileExists: () => false,
    symbolPresent: () => false,
    facetRefsFor: () => [],
    expectRed: false,
  },
  {
    name: 'retired 但件里还装着本机供给 ⇒ 必红（先搬后删）',
    surfaces: [{ id: 'demo-e', file: 'v.kt', symbols: ['Vee'], status: 'retired' }],
    fileExists: () => true,
    symbolPresent: () => true,
    facetRefsFor: () => [],
    hostsLocalSupply: () => ['SessionRepository('],
    expectRed: true,
  },
  {
    name: 'pending 且件里还装着本机供给 ⇒ 必红（红着催搬，不许静默等到删除那天）',
    surfaces: [{ id: 'demo-f', file: 'u.kt', symbols: ['Yuu'], status: 'pending', closesIn: 'CT-1-f' }],
    fileExists: () => true,
    symbolPresent: () => true,
    facetRefsFor: () => [],
    hostsLocalSupply: () => ['StudioClient('],
    expectRed: true,
  },
  {
    name: 'pending 且已搬干净 ⇒ 必不红（防恒红：搬完就要放行）',
    surfaces: [{ id: 'demo-g', file: 't.kt', symbols: ['Tee'], status: 'pending' }],
    fileExists: () => true,
    symbolPresent: () => true,
    facetRefsFor: () => [],
    hostsLocalSupply: () => [],
    expectRed: false,
  },
])

/** 跑一遍自证，返回"没按期望表现"的条目（空 = 这条规则当场被证明有牙）。 */
export function selfTestViolations() {
  const out = []
  for (const c of SELF_TEST_CASES) {
    const got = ledgerStatusIssues({
      surfaces: c.surfaces, fileExists: c.fileExists, symbolPresent: c.symbolPresent, facetRefsFor: c.facetRefsFor,
      hostsLocalSupply: c.hostsLocalSupply,
    })
    if (Boolean(got.length) !== c.expectRed) {
      out.push(`自证案例「${c.name}」期望${c.expectRed ? '红' : '不红'}，实得${got.length ? '红：' + got[0] : '不红'}：规则自己被改坏了`)
    }
  }
  if (!SELF_TEST_CASES.length) out.push('自证案例清单是空的：空集合对空集合恒真，这条判据没有牙')
  return out
}
