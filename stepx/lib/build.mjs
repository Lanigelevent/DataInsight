/* 把 entry.ts 打成 Node 可用的 CJS 包（insight-lib.cjs）。
 * esbuild 取自 web 的 node_modules（vite 的依赖），stepx 自身零依赖。
 * 用法：node build.mjs（Node 22+；本机 node 路径见 docs/06-operations/OPERATIONS.md §1）
 * 注意：bundle 会被 require 缓存，重建后需要重启 mock 服务器。
 */
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { existsSync } from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(here, '..', '..', 'web')
if (!existsSync(path.join(webRoot, 'node_modules', 'esbuild'))) {
  throw new Error('web/node_modules/esbuild 不存在：先在 web 目录执行 npm install')
}

const requireFromWeb = createRequire(pathToFileURL(path.join(webRoot, 'package.json')))
const esbuild = requireFromWeb('esbuild')

await esbuild.build({
  entryPoints: [path.join(here, 'entry.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: path.join(here, 'insight-lib.cjs'),
  logLevel: 'info',
})
console.log('insight-lib.cjs 构建完成')
