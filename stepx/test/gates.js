/* =============================================================================
 * stepx/test/gates.js —— 一键跑出全绿结论（宿主契约闸门聚合器）
 *
 * 为什么需要：宿主侧的验证分两层——
 *   1) **本机自足**的门禁（最早是契约校验 / 能力口径 / 宿主运行时端到端三道，此后逐批只加不减，
 *      如今早已不止三道——**道数不抄在这里**，现取：跑一次看末行 `== 结果：N/N 通过，M 道不作数 ==`，
 *      或数本文件里的 `run(` 调用）；
 *   2) **需要插件仓**的两项跨仓检查（契约漂移 / 真实插件端到端）。
 * 分开跑容易漏，且"漏跑"和"跑不过"长得一样。本脚本把它们串成一次结论：
 *
 *   node stepx/test/gates.js                          # 跑满本机自足那一层（自足，不联网）
 *   node stepx/test/gates.js --plugin <插件仓路径>    # 加跑跨仓契约漂移检查
 *   node stepx/test/gates.js --plugin <路径> --plugin-bin <发行包 bin>
 *                                                    # 再加跑真实插件端到端
 *   DI_REAL_MODEL=1 node stepx/test/gates.js          # 加跑真模型真跑档（批 D-2）
 *                                                    # 凭据另需 STEPX_REAL_MODEL_* 四格，只从环境读
 *
 * 真模型那道为什么缺省不跑：它要联网、要真凭据，而 CI 永不联网（D3 既定）。缺省时它在汇总里
 * 单独打一行"跳过 ⇒ 这一道本轮没采证"——不进 results 就不参与 N/N 分母，但必须看得见；
 * 启用后它退出码 2（没跑满/没凭据/服务商不可达）会把整轮降成"不作数"，不许洗成绿。
 *
 * 退出码（C-040 三态，本批由 D5-T-165 引入）：
 *   0 全部通过；
 *   1 至少一道判据真红（真红优先——缺口再多也不把红洗成"不作数"）；
 *   2 一道真红都没有，但有门禁没采到证（退出码 2 的门禁）⇒ **本轮不作数**。
 * 2 与 1 一样是非零，下游"非 0 即拦"的读法不受影响；它多说的是一件必须分开的事：
 * "这一轮没证到"既不是"通过了"，也不是"产品有问题"。
 * 除 0/1/2 之外的退出（被信号杀掉、status 为 null 等）一律按真红挡住。
 * ========================================================================== */
'use strict'

const path = require('node:path')
const { spawnSync } = require('node:child_process')

const TEST_DIR = __dirname

/* 三态判读集中在这一个函数：新增门禁不需要各自再解释一遍退出码。 */
function verdictOf(status) {
  if (status === 0) return 'pass'
  if (status === 2) return 'gap'
  return 'red'
}

function run(label, script, args = []) {
  process.stdout.write(`\n──── ${label} ────\n`)
  const res = spawnSync(process.execPath, [path.join(TEST_DIR, script), ...args], {
    stdio: 'inherit',
    cwd: path.join(TEST_DIR, '..', '..'),
  })
  const verdict = verdictOf(res.status)
  results.push({ label, ok: verdict === 'pass', verdict, status: res.status })
  return verdict === 'pass'
}

const results = []

function argValue(flag) {
  const index = process.argv.indexOf(flag)
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null
}

const pluginRepo = argValue('--plugin')
const pluginBin = argValue('--plugin-bin')

/* 真模型那道只在显式启用时进清单（批 D-2）：它要联网、要凭据，CI 永不联网。
 * 关键是"不进清单"必须写成看得见的跳过，而不是让汇总里少一行——
 * 少一行和少一道绿长得一样，这是 C-040 三态里最容易骗人的一种。 */
const realModelOn = process.env.DI_REAL_MODEL === '1'

console.log('== DataInsight 宿主契约闸门 ==')
console.log(`· 十八道门禁：契约校验 / 能力口径 / 宿主运行时端到端 / 能力面体检 / 控制台契约 / 数据集落盘 / 智能体链路 / 回环鉴权与审计 / 模型驱动循环 / 模型通道 / Studio 应用内登录 / 运行指标与诊断包 / 多格式输入输出 / 平台件判据 / 加密分享 / 流式帧契约 / 模型接入自证 / AI 护栏红队`)
console.log(`· 跨仓检查：${pluginRepo ? '契约漂移 ✓ 已启用' : '契约漂移（未提供 --plugin，跳过）'}`)
console.log(`· 真实插件：${pluginBin ? '端到端 ✓ 已启用' : '端到端（未提供 --plugin-bin，跳过）'}`)
console.log(`· 真模型：${realModelOn ? '真跑档 ✓ 已启用（DI_REAL_MODEL=1，走真服务商，缺口一律记不作数）' : '真跑档（未提供 DI_REAL_MODEL=1，跳过 ⇒ 这一道本轮没采证，不算绿）'}`)

run('契约校验 validate.js', path.join('..', 'contract', 'validate.js'))
run('能力口径 checklist.js', 'checklist.js')
run('宿主运行时 host-check.js', 'host-check.js')
run('能力面体检 capability-audit.js', 'capability-audit.js')
run('控制台契约 console-check.js', 'console-check.js')
run('数据集落盘 persist-check.js', 'persist-check.js')
run('智能体链路 agent-check.js', 'agent-check.js')
run('回环鉴权 auth-check.js', 'auth-check.js')
run('模型循环 loop-check.js', 'loop-check.js')
run('模型通道 studio-check.js', 'studio-check.js')
run('Studio 应用内登录 studio-login-check.js', 'studio-login-check.js')
run('运行指标与诊断包 diag-check.js', 'diag-check.js')
run('多格式输入输出 format-check.js', 'format-check.js')
run('平台件判据 infra-check.js', 'infra-check.js')
run('加密分享 share-crypto-check.js', 'share-crypto-check.js')
run('流式帧契约 stream-check.js', 'stream-check.js')
run('模型接入自证 model-verify-check.js', 'model-verify-check.js')
run('AI 护栏红队 ai-redteam-check.js', 'ai-redteam-check.js')

if (realModelOn) run('真模型端到端 real-model-check.js', 'real-model-check.js')

if (pluginRepo) run('跨仓契约漂移 contract-drift.js', 'contract-drift.js', [pluginRepo])
if (pluginBin) run('真实插件端到端 real-plugin-check.js', 'real-plugin-check.js', [pluginBin])

const failed = results.filter((r) => r.verdict === 'red')
const gaps = results.filter((r) => r.verdict === 'gap')
const passed = results.filter((r) => r.verdict === 'pass')
console.log('\n== 闸门汇总 ==')
for (const r of results) {
  const mark = r.verdict === 'pass' ? '✓' : r.verdict === 'gap' ? '⚠' : '✗'
  const tail = r.verdict === 'pass' ? '' : r.verdict === 'gap' ? '（不作数：采证或装配缺口，退出码 2）' : `（判据真红或异常终止，退出码 ${r.status === null ? 'signal' : r.status}）`
  console.log(`  ${mark} ${r.label}${tail}`)
}
const skipped = []
if (!pluginRepo) skipped.push('跨仓契约漂移')
if (!pluginBin) skipped.push('真实插件端到端')
if (skipped.length) console.log(`  · 跳过：${skipped.join('、')}（需插件仓路径/发行包）`)
if (!realModelOn) console.log('  · 跳过：真模型端到端（未提供 DI_REAL_MODEL=1 ⇒ 不联网、不碰凭据；这一道本轮没采证，不计进"N/N 通过"，也不许藏成一道绿）')

if (failed.length) {
  console.log(`\n== 结果：${passed.length}/${results.length} 通过，${failed.length} 道判据真红 ✗${gaps.length ? `（另有 ${gaps.length} 道不作数）` : ''} ==`)
  process.exit(1)
}
if (gaps.length) {
  /* 这一行是本批要的东西：以前"漏跑"和"跑不过"长得一样，现在"没采到证"和
   * "全绿"也长得一样了——所以它绝不写 "N/N 通过 ✓"。 */
  console.log(`\n== 结果：${passed.length}/${results.length} 通过，${gaps.length} 道没采到证 ⇒ 本轮不作数 ⚠（不是通过，也不是产品缺陷）==`)
  process.exit(2)
}
console.log(`\n== 结果：${results.length}/${results.length} 通过，0 道不作数 ✓ ==`)
process.exit(0)
