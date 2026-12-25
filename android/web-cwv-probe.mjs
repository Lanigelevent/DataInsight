#!/usr/bin/env node
/* Web 构建产物 Core Web Vitals 本机探针（PLAN-WEB-01 机器可采部分）
 *
 * 用法：先在 web/ 执行 node scripts/build.mjs --client，再运行 node android/web-cwv-probe.mjs
 * 读取：无头 Edge（本机默认路径或 EDGE_BIN）打开本地静态服务上的构建产物，记录首屏
 *       LCP / CLS / FCP / TBT、一次真实鼠标点击导航的 event duration，以及 layout-shift 来源。
 * 边界：本机回环 + 无头 Edge + 合成移动视口，只作回归趋势；不等于真实网络/真机/用户的字段 CWV。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'dist', 'client', 'web')
if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
  console.error('缺少 web/dist/client/web/index.html：先在 web/ 跑 node scripts/build.mjs --client')
  process.exit(2)
}
const EDGE = process.env.EDGE_BIN || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' }
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
  let file = path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath)
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (!fs.existsSync(file + '.html')) { res.writeHead(404); res.end('not found'); return }
    file += '.html'
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' })
  fs.createReadStream(file).pipe(res)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const appPort = server.address().port
const dbgPort = 9333 + Math.floor(Math.random() * 100)
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-edge-cwv-'))
const child = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${userDir}`, '--window-size=412,915', 'about:blank',
], { stdio: 'ignore' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let ws
try {
  let targets = null
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${dbgPort}/json/list`)
      targets = await r.json()
      if (targets.some((t) => t.type === 'page')) break
    } catch {}
    await sleep(200)
  }
  const target = targets && targets.find((t) => t.type === 'page')
  if (!target) throw new Error('Edge DevTools target not ready')
  ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let seq = 0
  const pending = new Map()
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); if (msg.error) p.reject(new Error(JSON.stringify(msg.error))); else p.resolve(msg.result) }
  }
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })) })
  await call('Page.enable')
  await call('Runtime.enable')
  await call('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true })
  const probe = `
    window.__cwv = { lcp: 0, cls: 0, events: [], tbt: 0, fcp: 0, shifts: [], lcpEl: '' };
    try {
      new PerformanceObserver((list) => { for (const e of list.getEntries()) { window.__cwv.lcp = Math.max(window.__cwv.lcp, e.startTime); window.__cwv.lcpEl = e.element ? (e.element.tagName + ':' + (e.element.textContent||'').trim().slice(0,40)) : ''; } }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((list) => { for (const e of list.getEntries()) { if (!e.hadRecentInput) window.__cwv.cls += e.value; window.__cwv.shifts.push({ value: e.value, hadRecentInput: e.hadRecentInput, startTime: e.startTime, sources: (e.sources||[]).map(sr => ({ tag: sr.node && sr.node.nodeName, prev: sr.previousRect && [sr.previousRect.x,sr.previousRect.y,sr.previousRect.width,sr.previousRect.height], cur: sr.currentRect && [sr.currentRect.x,sr.currentRect.y,sr.currentRect.width,sr.currentRect.height] })).slice(0,4) }); } }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((list) => { for (const e of list.getEntries()) window.__cwv.events.push({ name: e.name, startTime: e.startTime, duration: e.duration }); }).observe({ type: 'event', buffered: true, durationThreshold: 16 });
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration > 50) window.__cwv.tbt += e.duration - 50; }).observe({ type: 'longtask', buffered: true });
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') window.__cwv.fcp = e.startTime; }).observe({ type: 'paint', buffered: true });
    } catch (e) { window.__cwv.err = String(e); }
  `
  await call('Page.addScriptToEvaluateOnNewDocument', { source: probe })
  await call('Page.navigate', { url: `http://127.0.0.1:${appPort}/` })
  await sleep(5000)
  const evalJs = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value
  const initial = await evalJs('JSON.stringify({ cwv: window.__cwv, text: document.body.innerText.slice(0,160) })')
  const targetRect = await evalJs(`(() => { const els=[...document.querySelectorAll('a,button,[role="tab"]')]; const el=els.find(e=>/分析|设置/.test((e.textContent||'').trim())); if (!el) return null; const r=el.getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2, text: (el.textContent||'').trim(), tag: el.tagName }; })()`)
  if (targetRect) {
    await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: targetRect.x, y: targetRect.y, button: 'left', clickCount: 1 })
    await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: targetRect.x, y: targetRect.y, button: 'left', clickCount: 1 })
  }
  const clicked = targetRect ? targetRect.text : null
  await sleep(2500)
  const after = await evalJs('JSON.stringify({ cwv: window.__cwv, text: document.body.innerText.slice(0,160) })')
  const nav = await evalJs(`(() => { const n=performance.getEntriesByType('navigation')[0]; return n ? { domContentLoaded: n.domContentLoadedEventEnd, load: n.loadEventEnd, transferSize: n.transferSize } : null; })()`)
  console.log(JSON.stringify({ appPort, clicked, targetRect, initial: JSON.parse(initial), after: JSON.parse(after), nav }, null, 2))
} finally {
  try { ws && ws.close() } catch {}
  try { child.kill() } catch {}
  server.close()
  await sleep(300)
  try { fs.rmSync(userDir, { recursive: true, force: true }) } catch {}
}
