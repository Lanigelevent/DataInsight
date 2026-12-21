/* =============================================================================
 * stepx/test/model-verify-check.js —— 模型角色三档 + 接入自证的契约（第十七道门禁，批 M-6）
 *
 * 守的是两句话：
 *   ① **三档各有单一出处，且"配了"不等于"有用"**——没有消费者的那一档必须被念出来，
 *      否则它就成了 D5-T-210 那个形状的第 N 次复现（这次还多一层：连消费者都还没有）。
 *   ② **自证的三态不许并档**——「没过」「没能验」「过了」是三件事。把"没能验"写成"没过"，
 *      用户会去查一个不存在的服务商故障；写成"过了"，就是拿缺证据冒充绿（C-040）。
 *
 * 八节判据：
 *   [1] 三档声明：顺序、只有 主 回落、空白折成"没写"、无消费者的档带得出 pending 话术、
 *       变量名只有一份清单；
 *   [2] 候选选择：三档优先、目录补足、同名去重、上限 3 截断（且不可由调用方放宽）；
 *   [3] 三态判定：passed / failed / unverified 各占一格，含糊返回判 unverified 不蒙成两端；
 *   [4] 目录三态：live / none / failed 三种措辞互不相同，"列不出目录"绝不写成"没有模型"；
 *   [5] 脱敏：原因出模块前过 real-model 那份 redactCredential，本模块不自己写第二套正则；
 *   [6] /health 面：摘要只有布尔与计数、不含模型名；没跑过是 null 不是四个 0；
 *   [7] 接线：真起服务问一遍 /health 与 /model-verify——通道没就绪时**零候选、零外呼**，
 *       且 gates.js 真的把这道门跑进清单；
 *   [8] 尺子自检：两种"哑判据"（永远说过了 / 永远说没过）必须被期望表判红（C-023）。
 *
 * 用法：node stepx/test/model-verify-check.js
 * 退出码：全绿 0；任一判据红 1；这道门自己跑不动 2（不作数，别与绿混成一件事）。
 * ========================================================================== */
'use strict'

require('./tmp-store')
const path = require('node:path')
const fs = require('node:fs')
const { ensureServer } = require('./harness-server')

const roles = require('../lib/model-roles')
const verify = require('../lib/model-verify')
const realModel = require('../lib/real-model')

let checks = 0
let failures = 0

function ok (cond, label, detail) {
  checks++
  if (cond) {
    console.log(`  ✓ ${label}`)
    return true
  }
  failures++
  console.error(`  ✗ ${label}${detail !== undefined ? ` —— ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 220)}` : ''}`)
  return false
}

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')

/* ------------------------------------------------------------------ [1] 三档 */
console.log('\n[1] 模型角色三档：声明只有一份，且"配了"不等于"有用"')
{
  ok(roles.MODEL_ROLES.length === 3, `三档就是三档（实际 ${roles.MODEL_ROLES.length}）`)
  ok(roles.MODEL_ROLES.map((r) => r.role).join('/') === '主/看图/轻量',
    '顺序与档名固定（主 → 看图 → 轻量），候选与界面都按这个顺序走',
    roles.MODEL_ROLES.map((r) => r.role).join('/'))
  const ids = roles.MODEL_ROLES.map((r) => r.id)
  ok(new Set(ids).size === ids.length && ids.every((i) => /^[a-z]+$/.test(i)), '每档一个稳定 id（小写、不重复）')
  ok(roles.ROLE_ENV_NAMES.length === 3 && roles.ROLE_ENV_NAMES.every((e) => /^STEPX_MODEL_[A-Z]+$/.test(e)),
    `变量名清单从这里出（${roles.ROLE_ENV_NAMES.join(' / ')}）`)
  /* 变量名不许与既有通道的开关撞车：撞了就会出现"同一个变量两种读法"。 */
  const taken = Object.values(realModel.REAL_MODEL_ENV)
  ok(roles.ROLE_ENV_NAMES.every((e) => !taken.includes(e)), '角色变量与真模型通道变量不重名',
    roles.ROLE_ENV_NAMES.filter((e) => taken.includes(e)))

  const onlyPrimaryFallsBack = roles.MODEL_ROLES.map((r) => r.channelFallback)
  ok(onlyPrimaryFallsBack.join(',') === 'true,false,false',
    '只有 主 允许回落到通道模型（看图/轻量拿主模型顶上＝替用户猜，且自证会把猜来的那枚报成"通了"）',
    onlyPrimaryFallsBack.join(','))

  const statuses = roles.roleStatuses({ STEPX_MODEL_VISION: 'vl-pro', STEPX_MODEL_LIGHT: '   ' }, 'step-5-preview')
  const byRole = Object.fromEntries(statuses.map((s) => [s.role, s]))
  ok(byRole['主'].effective === 'step-5-preview' && byRole['主'].source === 'channel',
    `主 没配时如实回落到通道并写明来源（source=${byRole['主'].source}）`)
  ok(byRole['看图'].effective === 'vl-pro' && byRole['看图'].source === 'role', '看图 配了就用自己的那枚')
  ok(byRole['轻量'].effective === null && byRole['轻量'].written === false && byRole['轻量'].source === 'none',
    '空白值折成"没写"而不是"决定用空名"（与 realModelSwitchState 的 written 同一条口径）')
  ok(byRole['看图'].hasConsumer === false && /T-MIKA-2/.test(byRole['看图'].pending),
    `没有消费者的档必须带得出"谁在等它"（${byRole['看图'].pending.slice(0, 40)}…）`)
  ok(byRole['主'].hasConsumer === true && /stragent_generate_report/.test(byRole['主'].consumer),
    '有消费者的档要写清消费者是谁——不然"有消费者"这四个字也只是一句声明')
  /* 不注入 env 也不许炸：这是给 /health 用的，读一次就抛等于把健康面点着。 */
  const bare = roles.roleStatuses(undefined, '')
  ok(Array.isArray(bare) && bare.length === 3 && bare.every((s, i) => s.role === roles.MODEL_ROLES[i].role),
    '缺省 env（读 process.env）也返回同样三档、同样顺序')
}

/* ---------------------------------------------------------- [2] 候选怎么选 */
console.log('\n[2] 候选：三档优先、目录补足、去重、上限 3 截断')
{
  const statuses = roles.roleStatuses({ STEPX_MODEL_PRIMARY: 'p', STEPX_MODEL_VISION: 'v', STEPX_MODEL_LIGHT: 'l' }, '')
  const picked = verify.pickCandidates(statuses, ['x', 'y', 'z'])
  ok(picked.length === verify.MAX_CANDIDATES && verify.MAX_CANDIDATES === 3,
    `上限是 3 且写死在代码里（实际 ${verify.MAX_CANDIDATES}；自证是"开跑前问一句"，不是模型普查）`)
  ok(picked.map((c) => c.model).join(',') === 'p,v,l', '三档排在目录之前（用户配的那几枚才是他关心的）')
  const twoRoles = verify.pickCandidates(roles.roleStatuses({ STEPX_MODEL_PRIMARY: 'p' }, ''), ['a', 'b', 'c'])
  ok(twoRoles.map((c) => c.model).join(',') === 'p,a,b' && twoRoles[1].role === verify.LIST_LABEL,
    '目录补足时标签是「目录」，不许显示成某个角色')
  const dup = verify.pickCandidates(roles.roleStatuses({ STEPX_MODEL_PRIMARY: 'p', STEPX_MODEL_VISION: 'p' }, ''), ['p', 'q'])
  ok(dup.length === 2 && dup[0].model === 'p', '同名候选只试一次（同一枚模型打三次不叫自证，叫重复收费）',
    dup.map((c) => `${c.role}/${c.model}`))
  ok(verify.pickCandidates([], []).length === 0 && verify.pickCandidates(null, null).length === 0,
    '没有配置也没有目录时交空清单，不编一个候选出来')
  const skipped = verify.skippedRoles(roles.roleStatuses({}, ''), [])
  ok(skipped.length === 3 && skipped.every((s) => /没有配置模型名/.test(s.reason)),
    `一档都没配时三档都要进 skipped 并各带原因（实际 ${skipped.length} 条）`)
  ok(skipped.filter((s) => /没有消费者/.test(s.reason)).length === 2,
    'skipped 的话术要把"这一档还没人用"一起说出来（配了也没人用≠可用的前一格）')
}

/* ------------------------------------------------------------ [3] 三态判定 */
console.log('\n[3] 三态：过了 / 没过 / 没能验，三格不许并')
{
  const c = { model: 'm', role: '主', source: 'role', hasConsumer: true, pending: '' }
  ok(verify.judgeCandidate(c, { ok: true, ms: 12 }).outcome === 'passed', 'ok:true ⇒ passed')
  ok(verify.judgeCandidate(c, { ok: false, kind: 'auth', message: 'HTTP 401' }).outcome === 'failed', 'ok:false ⇒ failed 且带归因方向')
  ok(verify.judgeCandidate(c, { ms: 3 }).outcome === 'unverified', '返回里没有可判定的结论 ⇒ unverified（不许蒙成两端任意一边）')
  ok(verify.judgeCandidate(c, null).outcome === 'unverified', '压根没返回 ⇒ unverified，不是"没过"')
  ok(verify.judgeCandidate(c, { ok: false }).reason.includes('auth') === false,
    '没给 kind 时不许凭空造一个归因方向')
  ok(verify.judgeCandidate(c, { ok: false, kind: 'timeout', message: '' }).reason.includes('timeout'),
    '没有原文原因时至少把 kind 说出来（"没通"要能被下一步排查接住）')
  ok(verify.judgeCandidate(c, { ok: true, ms: -5 }).ms === null, '负的耗时不折成 0，如实说没拿到')
  ok(verify.OUTCOMES.join(',') === 'passed,failed,unverified', `三态名单就这三个（${verify.OUTCOMES.join('/')}）`)
  /* 整轮的三格计数要等 transport 跑完，放在 [3b]（CommonJS 顶层没有 await）。 */
}

/* -------------------------------------------------------- [4][5][6][7][8] 其余各节 */
async function main () {
  /* [3] 续：整轮编排（放在 async 里，假 transport 全程不出本机）。 */
  console.log('\n[3b] 整轮编排：假 transport 逐候选跑，计数与话术对得上')
  {
    const run = await verify.verifyAccess({
      env: { STEPX_MODEL_PRIMARY: 'p' },
      channelModel: '',
      now: () => 1000,
      transport: {
        listModels: async () => ({ source: 'live', models: ['p', 'q', 'r', 's'] }),
        callOnce: async (m) => (m === 'q' ? { ok: false, kind: 'server', message: 'HTTP 500' } : { ok: true, ms: 9 }),
      },
    })
    ok(run.summary.tried === 3 && run.summary.passed === 2 && run.summary.failed === 1 && run.summary.unverified === 0,
      `三格计数逐一对上（试 ${run.summary.tried} / 过 ${run.summary.passed} / 没过 ${run.summary.failed} / 没能验 ${run.summary.unverified}）`)
    ok(/试了 3 个候选：过 2 \/ 没过 1 \/ 没能验 0/.test(run.note), `整轮话术把三格数念全（${run.note}）`)
    ok(/上限 3 截断/.test(run.note), '被上限截断要说出来——"只试了 3 个"不等于"只有 3 个可用"')
    ok(run.candidates.every((x) => x.model !== 's'), '超出上限的候选确实没被打（不悄悄多花钱）')
    ok(run.at === 1000 && run.maxCandidates === 3, '时刻与上限随结果交出（界面不自己数）')
  }

  console.log('\n[4] 目录三态：live / none / failed，三种措辞互不相同')
  {
    const none = verify.normalizeList({ source: 'none', models: ['a'] }, null)
    ok(none.source === 'none' && none.models.length === 0,
      'source=none 时目录里的东西一律不算"列出来的"（兜底清单冒充站点目录＝下一屏结论建在假目录上）')
    ok(/不提供模型清单端点/.test(none.reason), `none 那句要说"连通已证、目录不可列"（${none.reason}）`)
    const live = verify.normalizeList({ source: 'live', models: ['A', ' ', 'B'] }, null)
    ok(live.source === 'live' && live.models.join(',') === 'A,B', 'live 才把名字留下，空白条目丢掉')
    const bad = verify.normalizeList({ source: 'live', models: 'not-an-array' }, null)
    ok(bad.source === 'failed' && /形状不合/.test(bad.reason),
      '声称列出了却没有清单形状 ⇒ 判 failed 并说清是形状问题（实际 ' + bad.source + '／' + bad.reason + '）')
    const empty = verify.normalizeList({ source: 'live', models: [] }, null)
    ok(empty.source === 'live' && empty.models.length === 0,
      '空数组是"列出来 0 个模型"（服务商真给了空目录），与"根本没给清单"是两句话')
    const threw = verify.normalizeList(null, new Error('connect ECONNREFUSED 127.0.0.1:9'))
    ok(threw.source === 'failed' && /ECONNREFUSED/.test(threw.reason), '列目录抛错要带上原因，不许静默变空清单')
    ok(verify.normalizeList(null, null).reason.includes('没给结果'), 'transport 什么都没给也有一句话')

    const blocked = await verify.verifyAccess({
      env: { STEPX_MODEL_PRIMARY: 'p' }, channelModel: '', now: () => 2000,
      transport: null, blockedNote: '这一轮没有模型通道在用（两条通道都没开，能力走规则替身）',
    })
    ok(blocked.summary.tried === 1 && blocked.summary.unverified === 1 && blocked.summary.failed === 0,
      '没有 transport 时是 unverified 一片，一条 failed 都不许有（"没试"与"试了没过"是两件事）')
    ok(/规则替身/.test(blocked.listedReason), `没就绪的原因原样带出（${blocked.listedReason}）`)
    ok(/没能验/.test(blocked.note) && !/模型不可用/.test(blocked.note),
      '整轮话术不许把"没能验"写成"模型不可用"')
  }

  console.log('\n[5] 脱敏：原因过 real-model 那一份，本模块不写第二套正则')
  {
    const src = read('lib/model-verify.js')
    ok(/require\('\.\/real-model'\)/.test(src) && /redactCredential\(/.test(src),
      '洗凭据走 lib/real-model 那唯一一份（第二份正则＝第二条会漏形的洗法）')
    ok(!/\/sk-\[A-Za-z/.test(src) && !/Bearer\\s/.test(src),
      '本模块里没有自己抄的 Key 形态正则')
    const leaked = await verify.verifyAccess({
      env: { STEPX_MODEL_PRIMARY: 'p' }, channelModel: '', now: () => 3000,
      transport: {
        listModels: async () => ({ source: 'live', models: [] }),
        callOnce: async () => { throw Object.assign(new Error('401 Unauthorized: key sk-ABCDEFGHIJKLMNOP used with Bearer zzsecret1234'), { kind: 'auth' }) },
      },
    })
    const reason = leaked.candidates[0].reason
    ok(!/sk-ABCDEFGHIJKLMNOP|zzsecret1234/.test(reason), `试调用抛出的 Key 形态不回显（${reason}）`)
    ok(/sk-\*\*\*|Bearer \*\*\*/.test(reason), '洗过要留下可见痕迹，不是无声删字')
    ok(leaked.candidates[0].outcome === 'failed' && leaked.candidates[0].kind === 'auth',
      '抛错归 failed 并把 kind 带出（自证要能指出"哪个候选因为什么没过"）')
    const longRun = await verify.verifyAccess({
      env: { STEPX_MODEL_PRIMARY: 'p' }, channelModel: '',
      transport: { listModels: async () => ({ source: 'live', models: [] }), callOnce: async () => ({ ok: false, kind: 'server', message: 'x'.repeat(900) }) },
      now: () => 4000,
    })
    ok(longRun.candidates[0].reason.length <= 220, `原因限长（实际 ${longRun.candidates[0].reason.length} 字）`)
  }

  console.log('\n[6] /health 面：只有布尔与计数；没跑过是 null 不是四个 0')
  {
    const summary = roles.rolesSummary({ STEPX_MODEL_VISION: 'vl-pro' }, 'step-5-preview')
    ok(JSON.stringify(summary).includes('vl-pro') === false && JSON.stringify(summary).includes('step-5-preview') === false,
      '摘要里一个模型名都不出现（免鉴权入口不是把配置摊开的地方）')
    ok(summary.declared === 3 && summary.configured === 2 && summary.byRole.length === 3,
      `份数与逐档布尔对得上（declared ${summary.declared} / configured ${summary.configured}）`)
    ok(summary.byRole.filter((r) => !r.hasConsumer).length === 2,
      '"两档还没有消费者"这件事在摘要里就读得出来，不用翻代码')

    ok(verify.verifySummaryOf(null) === null, '没跑过的轮次不产出摘要（null，不是 0）')
    const fakeRun = { at: 7, listed: 'live', summary: { tried: 3, passed: 1, failed: 1, unverified: 1 }, maxCandidates: 3, candidates: [{ model: 'secret-name', reason: 'sk-LEAK' }] }
    const s = verify.verifySummaryOf(fakeRun)
    ok(s.tried === 3 && s.passed === 1 && s.failed === 1 && s.unverified === 1 && s.at === 7,
      '摘要交出四个计数与时刻')
    ok(!JSON.stringify(s).includes('secret-name') && !JSON.stringify(s).includes('sk-LEAK'),
      '摘要不带候选名与原因（那是 /model-verify 的事，健康面只要"跑过没有、几个过"）')
    verify.resetLastRun()
    ok(verify.lastRunSummary() === null, '清场后是 null（"没跑过自证"与"跑了但全没过"必须长得不一样）')
    await verify.verifyAccess({
      env: {}, channelModel: '', transport: { listModels: async () => ({ source: 'live', models: [] }) }, now: () => 9,
    })
    ok(verify.lastRunSummary() !== null && verify.lastRunSummary().tried === 0,
      '跑过一轮之后 lastRun 有形状，即使那一轮一个候选都没有（0 个候选也是"跑过"）')
    verify.resetLastRun()
  }

  console.log('\n[7] 接线：真起服务问 /health 与 /model-verify，通道没就绪时零候选、零外呼')
  {
    const gates = read('test/gates.js')
    ok(gates.includes("run('模型接入自证 model-verify-check.js', 'model-verify-check.js')"),
      'gates.js 把这道门跑进清单（写了判据没人跑等于没有）')
    const srv = read('server.js')
    for (const anchor of ["if (req.url === '/model-verify')", 'modelVerify: lastRunSummary(),',
      'modelRoles: rolesSummary(', 'verifyTransportFor(process.env)', 'blockedNote: assembled.reason']) {
      ok(srv.includes(anchor), `server.js 的接线锚点在位：「${anchor}」`)
    }
    ok(/if \(!status\.ready\) \{\s*\n\s*return \{ channel, transport: null/.test(srv),
      '真通道"没就绪就不装配"——否则没凭据时也会往外发一次')
    ok(/source: site \? 'live' : 'none'/.test(srv),
      'Studio 的内置兜底清单判成 none（冒充站点目录就是把结论建在假目录上）')

    const server = await ensureServer()
    try {
      const health = await fetch(`${server.base}/health`).then((r) => r.json())
      const h = health && health.result
      ok(h && h.modelRoles && h.modelRoles.declared === 3, '/health 交出三档摘要（真实服务，不是合成形状）')
      ok(h && h.modelVerify === null, '刚起的服务上 modelVerify 是 null——没跑过自证，不写四个 0')
      ok(Array.isArray(h.endpoints) && h.endpoints.includes('POST /model-verify'),
        '端点清单里这道门在位（能力面与真实路由不一致是 D5-T-152 那一族）')
      const res = await fetch(`${server.base}/model-verify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      const body = await res.json()
      ok(res.status === 200 && body.ok === true, `/model-verify 应答形状是 {ok,result}（实际 ${res.status}）`)
      const run = body.result
      ok(run && run.channel === 'rule', `测试环境里两条通道都没开 ⇒ 选中的是规则替身（实际 ${run && run.channel}）`)
      ok(run && run.candidates.length === 0 && run.summary.tried === 0,
        '没就绪时一个候选都不试（不拿"没通道"冒充"模型坏了"，更不凭空发请求）')
      ok(/规则替身/.test(run.blockedReason || ''), `没就绪的原因随结果交出（${run.blockedReason}）`)
      const after = await fetch(`${server.base}/health`).then((r) => r.json())
      ok(after.result.modelVerify && after.result.modelVerify.tried === 0,
        '跑过一轮之后 /health 念得出"跑过、0 个候选"——与上面的 null 是两种形状')
      ok(!JSON.stringify(after.result.modelVerify).includes('reason'),
        '健康面不带原因字段（逐候选原因是按需那条接口的事）')
    } finally {
      server.child.kill()
    }
  }

  console.log('\n[8] 尺子自检：哑判据必须被期望表判红（C-023）')
  {
    const expectation = [
      ['ok:true 判 passed', () => verify.judgeCandidate({ model: 'm', role: '主' }, { ok: true }).outcome, 'passed'],
      ['ok:false 判 failed', () => verify.judgeCandidate({ model: 'm', role: '主' }, { ok: false, kind: 'auth' }).outcome, 'failed'],
      ['含糊判 unverified', () => verify.judgeCandidate({ model: 'm', role: '主' }, {}).outcome, 'unverified'],
      ['上限就是 3', () => verify.MAX_CANDIDATES, 3],
    ]
    const against = (judge) => expectation.filter(([, get, want]) => judge(get) !== want).length
    ok(against((get) => get()) === 0, '真实判据在期望表四格上全部成立')
    ok(against(() => 'passed') > 0 && against(() => 'failed') > 0,
      '永远说"过了"与永远说"没过"两种哑判据都被判红（否则上面那句只是空证书）')
  }

  console.log(`\n== 结果：${checks - failures}/${checks} 通过${failures ? `，${failures} 条失败 ✗` : '，0 条失败 ✓'} ==`)
  process.exit(failures ? 1 : 0)
}

main().catch((error) => {
  console.error(`\n门禁异常终止：${error && error.stack ? error.stack : error}`)
  process.exit(2)
})
