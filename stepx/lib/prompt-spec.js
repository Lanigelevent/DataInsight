/* =============================================================================
 * stepx/lib/prompt-spec.js —— 版本化提示词资产的加载器（唯一 IO 落点）
 *
 * 安全口径（对齐 Prompty 2026-07 的两个洞，CVE-2026-53597 / CVE-2026-53598）：
 *   - 只从**随包固定路径** prompts/stragent-report.prompty 读取，路径不来自参数、
 *     不来自插件清单、不来自用户输入；没有"传个路径进来渲染"的入口。
 *   - 只做变量替换（见 prompt-template.js），不 eval、不执行 Jinja/Handlebars。
 *   - 读到文件后按 LF 归一化再算 sha256：Windows/Linux 检出的同一份资产得到同一个
 *     指纹，随结果回带的 promptSpec 才能跨设备核对。
 * ============================================================================= */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { parsePrompty } = require('./prompt-template')

const PROMPT_DIR = path.join(__dirname, '..', 'prompts')
const PROMPT_FILE = path.join(PROMPT_DIR, 'stragent-report.prompty')

let cached = null

/**
 * 载入并校验随包提示词资产（进程内缓存：资产是只读的，一台设备一份）。
 * @returns {{meta: object, body: string, spec: object}}
 */
function loadPromptAsset() {
  if (cached) return cached
  const source = fs.readFileSync(PROMPT_FILE, 'utf8').replace(/\r\n/g, '\n')
  const parsed = parsePrompty(source)
  cached = {
    meta: parsed.meta,
    body: parsed.body,
    spec: {
      id: parsed.meta.name,
      version: parsed.meta.version,
      format: parsed.meta.template,
      template: 'prompts/stragent-report.prompty',
      sha256: createHash('sha256').update(source).digest('hex'),
    },
  }
  return cached
}

/** 测试/热更新用：清掉缓存，下次重新读盘。 */
function resetPromptAssetCache() {
  cached = null
}

module.exports = { loadPromptAsset, resetPromptAssetCache, PROMPT_FILE }
