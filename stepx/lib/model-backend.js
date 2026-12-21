/* =============================================================================
 * stepx/lib/model-backend.js —— 模型通道实况（/health 与诊断包 config 的唯一一份形状 · 批 E-4）
 *
 * 为什么要有这一层：批 E-1 把真模型通道接进了能力面，可**运行前的提示面**仍只描述 Studio
 * （`/health.modelBackend` 恰好四键 mode/enabled/ready/model）。于是出现了这样一段空白——
 * 用户把 `STEPX_REAL_MODEL_BACKEND` 写成 `real` 却忘了给 Key，能力会如实回落并在报告里
 * 写「已回落：真模型凭据缺失」；而开跑之前，界面只会说「模型后端：关」。**同一件事两个说法**，
 * 且提示面那个是错的（它把"另一条通道开着"读成了"什么都没开"）。
 *
 * 形状（六个键，旧四键**语义逐字不变**）：
 *   mode/enabled/ready/model —— Studio 的实况，原样来自 `studioStatus()`；
 *   real  —— 真模型通道的实况，四个键：
 *              state  'on' | 'off' | 'invalid'（写了但认不出 ⇒ invalid，**不是 off**）
 *              written 环境变量到底写没写（空白值折成"没写"⇒ false）
 *              ready 开了之后凭据与地址齐不齐（Key 只从环境读，这里只答真假）
 *              model 选中的模型名（仅 state==='on' 时非空；模型名是配置不是凭据）
 *   active 'real' | 'studio' | 'rule' —— **能力此刻会选哪条**（选中 ≠ 就绪）。
 *
 * 三件事刻意不在这里出现：Key 的值、base 地址、缺的是哪一格。原因与 `studioStatus()` 同一条——
 * `/health` 免鉴权，多说一个字都是泄漏面；要排查原因走能力结果的 `engine.note`（已脱敏）。
 *
 * `active` 为什么由引擎算：这是**对"这一轮谁来跑"的断言**，如果健康面、能力、界面各推一次，
 * 三者早晚会分叉（D5-T-185 的教训是"归属必须在发生地定"）。所以：
 *   · 能力 `stragent_generate_report` 用它决定装配哪条通道；
 *   · `/health` 与诊断包直接把它原样交出；
 *   · 界面只负责按它说话，不再自己推导。
 * 判据（ci-probe）钉住"能力与健康面读的是同一个函数"，而不是各写一遍相等的表达式。
 * ============================================================================= */
'use strict';

const { studioStatus } = require('./model-studio');
const { realModelStatus, realModelSwitchState } = require('./real-model');

/**
 * 这一轮能力会选哪条通道。
 *
 * 优先位是批 E-1 定的：真模型通道**显式**开启（real/on/1）就它就位，不再悄悄换成 Studio；
 * 写了但认不出（invalid）按"没开"处理（能力那一侧照样会在抬头写明"读不出开关状态"）。
 * `studio` 只表示"Studio 开关是开的"，**不表示**登录了——登录态另看 `ready`。
 *
 * @param {object} [env]
 * @returns {'real'|'studio'|'rule'}
 */
function activeModelChannel(env) {
  const vars = env || process.env;
  if (realModelSwitchState(vars).state === 'on') return 'real';
  return studioStatus(vars).enabled ? 'studio' : 'rule';
}

/**
 * `/health.modelBackend` 与诊断包 `config.modelBackend` 的实况。
 *
 * @param {object} [env]
 */
function modelBackendStatus(env) {
  const vars = env || process.env;
  const studio = studioStatus(vars);
  const sw = realModelSwitchState(vars);
  const real = realModelStatus(vars);
  return {
    mode: studio.mode,
    enabled: studio.enabled,
    ready: studio.ready,
    model: studio.model,
    real: {
      state: sw.state,
      written: sw.written,
      ready: real.ready,
      model: real.model,
    },
    active: activeModelChannel(vars),
  };
}

module.exports = { activeModelChannel, modelBackendStatus };
