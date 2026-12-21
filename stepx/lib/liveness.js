/* =============================================================================
 * stepx/lib/liveness.js —— 连接活性的声明归一与心跳计时（D3-D-058 / T-BUDGET-OWNERSHIP-1）
 *
 * 两件事只住这一处，宿主与测试共用：
 *   · normalizeLiveness(decl, source)：把清单里的 `liveness` 归一成客户端读得懂的四键；
 *     没声明或不是两个正整数 ⇒ `declared:false` 且两数为 null——客户端据此**不判死活**，
 *     不许自己编一个"多久算死"。
 *   · startHeartbeat({ intervalMs, startedAt, write, now })：按声明节奏写心跳帧，返回停止函数。
 *     计时器 unref：一段请求结束后它不该拖住进程退出。
 *
 * 为什么单独成文件：心跳节奏是"agent 自报、宿主照办、客户端据此判活"这条链的中间层，
 * 它必须能被离线正反两试（间隔到了有没有写、停下后还写不写），而不能只靠真机那一轮。
 * ========================================================================== */
'use strict'

function isPositiveInt(v) {
  return Number.isInteger(v) && v > 0
}

/**
 * @param {{heartbeat_interval_ms?:*, liveness_grace_ms?:*}|null|undefined} decl
 * @param {string|null} [source]
 * @returns {{declared:boolean, heartbeat_interval_ms:number|null, liveness_grace_ms:number|null, source:string|null}}
 */
function normalizeLiveness(decl, source = null) {
  if (!decl || !isPositiveInt(decl.heartbeat_interval_ms) || !isPositiveInt(decl.liveness_grace_ms)) {
    return { declared: false, heartbeat_interval_ms: null, liveness_grace_ms: null, source: null }
  }
  return {
    declared: true,
    heartbeat_interval_ms: decl.heartbeat_interval_ms,
    liveness_grace_ms: decl.liveness_grace_ms,
    source: source || null,
  }
}

/**
 * @param {{intervalMs:number, startedAt:number, write:(data:{elapsed_ms:number})=>void, now?:()=>number}} opt
 * @returns {() => void} 停止函数（幂等）
 */
function startHeartbeat({ intervalMs, startedAt, write, now = Date.now }) {
  if (!isPositiveInt(intervalMs) || typeof write !== 'function') return () => {}
  const started = Number.isFinite(startedAt) ? startedAt : now()
  const timer = setInterval(() => {
    write({ elapsed_ms: Math.max(0, now() - started) })
  }, intervalMs)
  if (timer && typeof timer.unref === 'function') timer.unref()
  return () => {
    if (timer) clearInterval(timer)
  }
}

module.exports = { normalizeLiveness, startHeartbeat }
