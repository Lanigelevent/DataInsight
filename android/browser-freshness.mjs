/* browser-freshness.mjs —— T-BCRED-1 ③（拍板 14，2026-11-23）的新鲜度算式。
 *
 * 语义：`browser-check` 的结论只对"它跑过之后没再动控制台"有效。
 * 留档由 `stepx/test/browser-check.js` 收尾写进系统临时目录（runAt/场景数/失败数）；
 * 本模块只做纯判定，文件与 mtime 的读取留在调用方（ci-probe 的 facet），
 * 这样变异自证能直接改这里的判句、由 facet 的每次动态导入吃到。
 *
 * 四态：missing（没有留档 ⇒ 未跑，不作数）/ bad（留档写坏 ⇒ 不作数）/
 *       stale（console 比留档新 ⇒ 本轮不作数）/ fresh（新鲜）。
 */
export function evaluate({ hasReceipt, receiptJson, newestAt }) {
  if (!hasReceipt) return { state: 'missing' }
  let rec = null
  try {
    rec = JSON.parse(receiptJson)
  } catch {
    return { state: 'bad', why: '留档不是 JSON' }
  }
  const runAt = Number(rec && rec.runAt)
  if (!Number.isFinite(runAt) || runAt <= 0) return { state: 'bad', why: 'runAt 不可用' }
  const stale = newestAt > runAt
  return { state: stale ? 'stale' : 'fresh', runAt, scenarios: rec.scenarios, failed: rec.failed }
}

/** 三样本自证（旧/新/零时刻）：守卫没有牙时这里先红，不依赖本机是否跑过 browser-check。 */
export function selfCheck() {
  const stale = evaluate({ hasReceipt: true, receiptJson: '{"runAt":1}', newestAt: 2 })
  const fresh = evaluate({ hasReceipt: true, receiptJson: '{"runAt":2}', newestAt: 1 })
  const zero = evaluate({ hasReceipt: true, receiptJson: '{"runAt":0}', newestAt: 1 })
  const bad = evaluate({ hasReceipt: true, receiptJson: '{坏', newestAt: 1 })
  const ok = stale.state === 'stale' && fresh.state === 'fresh' && zero.state === 'bad' && bad.state === 'bad'
  return { ok, detail: `自证：旧/新/零时刻/坏档 四样本现读 ${stale.state}/${fresh.state}/${zero.state}/${bad.state}` }
}