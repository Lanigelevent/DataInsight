/* 测试隔离：把数据集落盘目录改指到系统临时目录，进程退出时删掉。
 *
 * 为什么必须有（D3-D-021 之后的新要求）：存储默认写盘，测试若不改目录，
 * ① 每跑一次门禁就往仓库里留几份用户表格明文（哪怕 .gitignore 挡着，也是脏文件）；
 * ② 更阴的是第二次跑会读到第一次的残留，"新导入的行为"可能被上一次的数据验成绿灯——
 *    测试之间的顺序依赖就是这么长出来的。
 *
 * 用法：在测试脚本**顶部** require 一次即可。存储模块是在首次使用时才读环境变量的，
 * 所以不必操心它比本文件先被 require 的情况。
 */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'datainsight-ds-'))
process.env.DATAINSIGHT_DATA_DIR = dir
/* 审计落盘（lib/host-audit.js）走同一条隔离带：把它的目录指进同一个临时根，
 * 否则每次跑门禁会在仓库里留一份审计文件——D3-D-021 挡住的正是这类残留。
 * 放在同一个根里还有个副作用要挡：审计与数据集不能共用一个目录（datasets.js
 * 按 `ds_<hex>` 认文件并做上限淘汰，混进别的文件会把盘点与淘汰口径带歪）。 */
process.env.DATAINSIGHT_AUDIT_DIR = path.join(dir, 'audit')
/* 多格式导出（insight_export_file）的 outbox 同样隔离：否则门禁每跑一次就
 * 在仓库里落一批 `di-*.docx`。与数据集/审计分目录是刻意的，别混淘汰口径。 */
process.env.DATAINSIGHT_OUTBOX_DIR = path.join(dir, 'outbox')
/* 模型用量台账（lib/model-usage.js，批 L-1）同样隔离：否则每跑一次门禁就在仓库里
 * 留一份当天的用量文件，而且第二次跑会读到第一次的读数——"今天跑了几次"会被
 * 上一轮的残留验成绿灯。与数据集/审计/outbox 分目录是刻意的，别混淘汰口径。 */
process.env.DATAINSIGHT_USAGE_DIR = path.join(dir, 'usage')

let cleaned = false
function cleanup() {
  if (cleaned) return
  cleaned = true
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    /* 临时目录删不掉不影响测试结论，交给系统回收 */
  }
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cleanup()
    process.exit(130)
  })
}

module.exports = { dir, cleanup }
