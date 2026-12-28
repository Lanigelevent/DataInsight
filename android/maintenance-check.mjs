#!/usr/bin/env node
/* 周期维护只读检查（PLAN-SUP-02，2026-12-28）
 *
 * 用法：
 *   node android/maintenance-check.mjs                 # 快速离线：SBOM+供应链/许可自证/来源证明/发布复核自证
 *   node android/maintenance-check.mjs --with-oss      # 加跑 oss-audit 全量（需先备 android/build/logs/ma51-deps-*.log）
 *   node android/maintenance-check.mjs --with-mirror   # 加跑公开镜像导出 dry-run（本地脱敏+排除+残留扫描，不上传）
 *   node android/maintenance-check.mjs --with-oss --with-mirror
 * 边界：只读/本地产物；不推送、不修改跟踪文件；公开镜像上传仍由人工确认后执行。
 * 退出码：0 全过 / 1 有检查失败 / 2 输入缺口（缺依赖图日志、python 或导出失败）。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')
const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const value = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const WITH_OSS = flag('--with-oss')
const WITH_MIRROR = flag('--with-mirror')
const DEPS_DIR = path.resolve(ROOT, value('--deps-dir', 'android/build/logs'))
const MIRROR_OUT = value('--mirror-out', '')
const PYTHON = value('--python', process.env.PYTHON || 'python')
const results = []
let gaps = 0

function runNode(rel, args, label) {
  const script = path.join(HERE, rel)
  console.log(`\n== ${label} ==`)
  const r = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: 'utf8', timeout: 300000 })
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim()
  if (out) console.log(out.split(/\r?\n/).slice(-12).join('\n'))
  if (r.status === 0) results.push({ label, ok: true })
  else if (r.status === 2) { results.push({ label, ok: false, gap: true, code: 2 }); gaps += 1 }
  else results.push({ label, ok: false, code: r.status ?? 1 })
}

runNode('supply-chain-audit.mjs', [], '供应链基线（SBOM + 已知高危版本拒绝）')
runNode('oss-audit.mjs', ['--self-test'], '许可证审计自证')
runNode('slsa-provenance.mjs', ['--selftest'], 'SLSA 来源证明自证')
runNode('release-verify.mjs', ['--selftest'], '发布物离线复核自证')

if (WITH_OSS) {
  const required = ['runtime', 'unit', 'benchmark'].map((s) => path.join(DEPS_DIR, `ma51-deps-${s}.log`))
  const missing = required.filter((p) => !fs.existsSync(p))
  console.log('\n== OSS 全量许可审计 ==')
  if (missing.length) {
    console.log(`[GAP] 缺少依赖图日志：${missing.map((p) => path.relative(ROOT, p)).join('、')} ⇒ 本轮不作数`)
    results.push({ label: 'OSS 全量许可审计', ok: false, gap: true, code: 2 })
    gaps += 1
  } else {
    runNode('oss-audit.mjs', ['--deps-dir', DEPS_DIR], 'OSS 全量许可审计')
  }
}

if (WITH_MIRROR) {
  const label = '公开镜像导出 dry-run（本地脱敏 + 排除 + 残留扫描）'
  console.log(`\n== ${label} ==`)
  const scriptsDir = path.join(ROOT, 'records', 'evidence', 'github-mirror-2026-12-24')
  const sanitize = path.join(scriptsDir, 'sanitize.py')
  if (!fs.existsSync(sanitize)) {
    console.log(`[GAP] 脱敏导出脚本不在：${path.relative(ROOT, sanitize)} ⇒ 本轮不作数`)
    results.push({ label, ok: false, gap: true, code: 2 })
    gaps += 1
  } else {
    const keep = MIRROR_OUT ? path.resolve(ROOT, MIRROR_OUT) : fs.mkdtempSync(path.join(os.tmpdir(), 'di-mirror-dry-'))
    if (MIRROR_OUT) fs.rmSync(keep, { recursive: true, force: true })
    const exp = spawnSync(PYTHON, [sanitize, 'export', 'HEAD', keep], { cwd: ROOT, encoding: 'utf8', timeout: 300000 })
    const expOut = `${exp.stdout || ''}${exp.stderr || ''}`.trim()
    if (exp.status !== 0) {
      console.log(expOut.split(/\r?\n/).slice(-8).join('\n'))
      console.log(`[GAP] 镜像导出失败（python=${PYTHON}）⇒ 本轮不作数`)
      results.push({ label, ok: false, gap: true, code: 2 })
      gaps += 1
    } else {
      const countLine = expOut.split(/\r?\n/).find((l) => /^exported \d+ files/.test(l)) || expOut.split(/\r?\n/).pop() || ''
      const m = /^exported (\d+) files, sanitized (\d+)/.exec(countLine)
      const exported = m ? Number(m[1]) : 0
      const sanitized = m ? Number(m[2]) : 0
      const forbidden = ['records', '.gitea', 'web/.diag', 'android/real-wipe-allowance.json']
      const present = forbidden.filter((p) => fs.existsSync(path.join(keep, p)))
      const leaks = []
      let binariesSkipped = 0
      const sensitive = /192\.168\.31\.(?:251|118)|YOUR_DEVICE01M692000B[UX]|C:\/Users\/ZCX|\/c\/Users\/ZCX/
      const walk = (dir) => {
        for (const name of fs.readdirSync(dir)) {
          const full = path.join(dir, name)
          const rel = path.relative(keep, full).replace(/\\/g, '/')
          if (fs.statSync(full).isDirectory()) { walk(full); continue }
          if (fs.statSync(full).size > 2 * 1024 * 1024) continue
          const raw = fs.readFileSync(full)
          if (raw.includes(0)) { binariesSkipped += 1; continue }
          if (sensitive.test(raw.toString('latin1'))) leaks.push(rel)
        }
      }
      walk(keep)
      const bad = []
      if (exported < 1000) bad.push(`导出文件数异常：${exported}`)
      if (!m) bad.push(`未读到 exported/sanitized 读数：${countLine}`)
      if (present.length) bad.push(`排除路径仍在：${present.join('、')}`)
      if (leaks.length) bad.push(`残留文本敏感模式：${leaks.slice(0, 10).join('、')}`)
      console.log(`exported=${exported} sanitized=${sanitized} excluded_present=${present.length} leak_hits=${leaks.length} binaries_skipped=${binariesSkipped}${MIRROR_OUT ? ` out=${MIRROR_OUT}` : ' out=<临时目录已清理>'}`)
      results.push({ label, ok: bad.length === 0 })
      if (bad.length) for (const b of bad) console.log(`[FAIL] ${b}`)
    }
    if (!MIRROR_OUT) fs.rmSync(keep, { recursive: true, force: true })
  }
}

const failed = results.filter((r) => !r.ok && !r.gap)
console.log('\n== 维护检查汇总 ==')
for (const r of results) {
  console.log(`  [${r.ok ? 'ok' : r.gap ? 'GAP' : 'FAIL'}] ${r.label}${r.ok ? '' : `（exit ${r.code ?? 1}）`}`)
}
const exit = failed.length ? 1 : gaps ? 2 : 0
console.log(`== 结果：${results.length} 项；失败 ${failed.length}；缺口 ${gaps}；exit=${exit} ==`)
process.exit(exit)
