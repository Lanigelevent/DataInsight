/* DEV stand-in for str-agent 插件的 `stragent_import_table` 能力。
 * 真实实现在 str-agent 仓（com.stragent；现形态为 JVM 插件库 + 无头 MCP 桥进程）。本文件是宿主侧 DEV 替身，
 * 让宿主运行时无需插件进程即可按插件的 stragent_* 线协议真实执行——逻辑委托给宿主
 * insight_import_table 实现（口径单一事实源）。
 * 非产品能力：置于 _ 前缀目录，不会被 server.js / validate.js 当作宿主产品能力扫描；
 * 仅由 host/registry.js 经 host/manifests/str-agent.json 的 ref 显式加载（用于 host-check）。
 */
module.exports = (() => {
  const base = require('../insight_import_table.js')
  return {
    ...base,
    method: 'stragent_import_table',
    displayName: '智能体·导入表格',
    surface: 'builtin',
    description: '（str-agent 插件 DEV 替身）导入 CSV/TSV 并在本机统计，逻辑复用宿主 insight_import_table 口径。',
  }
})()
