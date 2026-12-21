/* 从 stepx/abilities/shudu_*.js 提取四条能力的契约（method/description/inputSchema/
 * timeout/execType），生成 AbilityContracts.kt——文案与 schema 与 stepx 逐字一致。
 * 用法：node scripts/sync-abilities.mjs（在 shudu/ 目录下）
 */
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(here, '..')
const STEPX = path.resolve(ROOT, '..', 'stepx')

const METHODS = [
  'shudu_import_table',
  'shudu_get_column_profile',
  'shudu_get_group_aggregate',
  'shudu_list_rows',
]

const requireFromStepx = createRequire(path.join(STEPX, 'server.js'))
const esc = (s) => s
  .replace(/\\/g, '\\\\')
  .replace(/"/g, '\\"')
  .replace(/\r\n/g, '\\n')
  .replace(/\n/g, '\\n')
  .replace(/\$/g, '\\$')

const out = []
out.push('package com.shudu.data')
out.push('')
out.push('/** 由 scripts/sync-abilities.mjs 从 stepx/abilities 生成——契约文案与 schema 逐字一致，勿手改 */')
out.push('data class AbilityContract(')
out.push('    val method: String,')
out.push('    val description: String,')
out.push('    val inputSchemaJson: String,')
out.push('    val timeoutSeconds: Int,')
out.push('    val execType: String,')
out.push(')')
out.push('')
out.push('val ABILITY_CONTRACTS: List<AbilityContract> = listOf(')
for (const method of METHODS) {
  const ability = requireFromStepx(path.join(STEPX, 'abilities', `${method}.js`))
  if (ability.method !== method) throw new Error(`method mismatch in ${method}`)
  out.push('    AbilityContract(')
  out.push(`        method = "${esc(ability.method)}",`)
  out.push(`        description = "${esc(ability.description)}",`)
  out.push(`        inputSchemaJson = "${esc(JSON.stringify(ability.inputSchema))}",`)
  out.push(`        timeoutSeconds = ${ability.timeout ?? 15},`)
  out.push(`        execType = "${esc(ability.execType ?? "LOCAL")}",`)
  out.push('    ),')
}
out.push(')')
writeFileSync(
  path.join(ROOT, '..', 'shudu-android', 'data', 'src', 'main', 'kotlin', 'com', 'shudu', 'data', 'AbilityContracts.kt'),
  out.join('\n') + '\n',
)
console.log('AbilityContracts.kt written:', METHODS.length, 'contracts')
