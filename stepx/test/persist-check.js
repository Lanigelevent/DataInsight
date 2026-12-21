/* =============================================================================
 * stepx/test/persist-check.js —— 数据集落盘的专项门禁（决策见 D3-D-021）
 *
 * 这条门禁唯一不能省事的地方：**跨进程**。存储要是只在同一进程里"读得回"，
 * 那和原来的内存 Map 没有任何区别，判据必须让两个真实进程接手传递才算数。
 * 所以每个场景都起独立的 node 子进程，靠 DATAINSIGHT_DATA_DIR 指向同一份临时目录。
 *
 * 七类判据：
 *   1) 重启存活：进程 A 导入 → 进程 B 按 datasetId 取回，行与列一字不差
 *   2) 结论不漂移：进程 B 的 fullStats 口径结论与 A 相同（重启前后同一份数）
 *   3) 记账不写盘：读只更新内存里的使用时间，磁盘文件的 mtime 不许变
 *   4) 损坏隔离：坏文件点名报错且保留不删，同目录其它数据集照常可读
 *   5) 上限淘汰：超限丢的是最久未用的那份，其余仍在
 *   6) 关闭态降级：DATAINSIGHT_PERSIST=0 时新进程读不到，且错误文案说明是内存模式
 *   7) 口径与纪律：源码无盘符字面量、能力描述声明了落盘、测试脚本都做了目录隔离
 *   + 变异体自证：把"写盘"去掉，判据 1 必须变红——否则这条是给空气做的证书
 *
 * 用法：node stepx/test/persist-check.js
 * ============================================================================= */
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

require('./tmp-store') // 本脚本自己也不许往仓库目录写

const STEPX = path.join(__dirname, '..')
const ABILITY = (name) => path.join(STEPX, 'abilities', `${name}.js`).replace(/\\/g, '/')
const STORE = path.join(STEPX, 'lib', 'datasets.js').replace(/\\/g, '/')
const START_MS = Date.now() // 用于"本次跑有没有往仓库默认目录写东西"的时间基准

let pass = 0
let fail = 0
function check(name, ok, detail) {
  if (ok) {
    pass++
    console.log(`  ✔ ${name}`)
  } else {
    fail++
    console.log(`  ✘ ${name}${detail ? ` —— ${detail}` : ''}`)
  }
}

const roots = []
function freshDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'di-persist-'))
  roots.push(dir)
  return dir
}

// 起一个独立 node 进程跑给定源码，返回 {code, out, err, json}
function run(storeDir, body, extraEnv) {
  const env = { ...process.env, DATAINSIGHT_DATA_DIR: storeDir, ...(extraEnv || {}) }
  const res = spawnSync(process.execPath, ['-e', body], { env, encoding: 'utf8', cwd: STEPX })
  let json = null
  try {
    json = JSON.parse(res.stdout.trim().split('\n').pop())
  } catch {
    /* 非 JSON 输出由调用方按 err/code 判断 */
  }
  return { code: res.status, out: res.stdout, err: res.stderr, json }
}

const IMPORT_BODY = (csv) =>
  `const a=require(${JSON.stringify(ABILITY('insight_import_table'))});
   process.stdout.write(JSON.stringify(a.exec({csv:${JSON.stringify(csv)},name:'门禁数据'})))`

const ROWS_BODY = (id) =>
  `const l=require(${JSON.stringify(ABILITY('insight_list_rows'))});
   process.stdout.write(JSON.stringify(l.exec({datasetId:${JSON.stringify(id)},limit:50})))`

const SUM_BODY = (id) =>
  `const s=require(${JSON.stringify(ABILITY('insight_summarize_dataset'))});
   process.stdout.write(JSON.stringify(s.exec({datasetId:${JSON.stringify(id)}})))`

const ERR_BODY = (id) =>
  `const l=require(${JSON.stringify(ABILITY('insight_list_rows'))});
   try{l.exec({datasetId:${JSON.stringify(id)}});process.stdout.write(JSON.stringify({ok:true}))}
   catch(e){process.stdout.write(JSON.stringify({ok:false,error:e.message}))}`

const CSV_A = '门店,销售额\n东店,1200\n西店,900\n北店,-300'
const CSV_B = '城市,人口\n甲市,100\n乙市,200'
const CSV_C = '城市,人口\n丙市,300\n丁市,400'
const idOf = (csv) => {
  const crypto = require('node:crypto')
  return `ds_${crypto.createHash('sha256').update(csv).digest('hex').slice(0, 12)}`
}

console.log('== 持久化门禁：数据集落盘的四条口径 ==')

/* 1) 重启存活 + 2) 结论不漂移 + 3) 记账不写盘 —— 同一条链路，三个断言 */
{
  const dir = freshDir()
  const imp = run(dir, IMPORT_BODY(CSV_A))
  const id = imp.json && imp.json.datasetId
  check('进程 A 导入成功并返回 datasetId', imp.code === 0 && !!id, `code=${imp.code} err=${imp.err.slice(0, 160)}`)
  check('落盘形态是一个 <datasetId>.json', fs.existsSync(path.join(dir, `${id}.json`)), `目录内容：${fs.readdirSync(dir).join(',')}`)

  const got = run(dir, ROWS_BODY(id))
  check('进程 B（新进程）能按同一 datasetId 取回原始行', got.code === 0 && !!got.json, `code=${got.code} err=${got.err.slice(0, 200)}`)
  const itemsB = got.json && got.json.items
  check(
    '取回的行与导入时一字不差（不是重算出来的近似）',
    Array.isArray(itemsB) && itemsB.length === 3 && String(itemsB[2].cells).includes('-300') && itemsB[2].row === 3,
    `实际：${JSON.stringify(itemsB)}`,
  )

  const sa = run(dir, IMPORT_BODY(CSV_A)) // 同内容重导：幂等
  check('同一份表格在新进程重导回到同一 datasetId（内容寻址，不产生重复数据集）', sa.json && sa.json.datasetId === id)

  const statBefore = fs.statSync(path.join(dir, `${id}.json`)).mtimeMs
  run(dir, SUM_BODY(id))
  run(dir, ROWS_BODY(id))
  const statAfter = fs.statSync(path.join(dir, `${id}.json`)).mtimeMs
  check('读操作不为"最近使用"记账而写盘：文件 mtime 不变', statBefore === statAfter, `${statBefore} → ${statAfter}`)

  const sum = run(dir, SUM_BODY(id))
  const sumAgain = run(dir, SUM_BODY(id))
  check(
    '两个新进程各自给出的概要完全相同（fullStats 已固化，重启不改变结论）',
    sum.code === 0 && JSON.stringify(sum.json) === JSON.stringify(sumAgain.json),
  )
  const persisted = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'))
  check('磁盘上存的就是含 fullStats 的完整数据集（不是只存原始行）', !!persisted.fullStats && Array.isArray(persisted.fullStats.columns || persisted.columns))
}

/* 4) 损坏隔离：坏文件点名、保留不删、别的数据集不受影响 */
{
  const dir = freshDir()
  const okId = run(dir, IMPORT_BODY(CSV_B)).json.datasetId
  const badId = run(dir, IMPORT_BODY(CSV_C)).json.datasetId
  fs.writeFileSync(path.join(dir, `${badId}.json`), '{"rows": 这不是合法 JSON', 'utf8')

  const bad = run(dir, ERR_BODY(badId))
  const msg = (bad.json && bad.json.error) || ''
  check('读不出的数据集给出点名错误（不是笼统的"不存在"）', /存在但读不出/.test(msg), `实得：${msg}`)
  check('错误文案同时给出恢复办法（重导同一份表格、编号不变）', /重新导入/.test(msg) && /编号/.test(msg), `实得：${msg}`)
  check('坏文件保留在原地，不被静默删除', fs.existsSync(path.join(dir, `${badId}.json`)))
  const good = run(dir, ROWS_BODY(okId))
  check('一个坏文件不拖垮整库：同目录其它数据集照常可读', good.code === 0 && Array.isArray(good.json && good.json.items))

  const missing = run(dir, ERR_BODY(idOf(CSV_A)))
  check('真·不存在仍如实说"数据集不存在"（不把所有错误都写成读不出）', /数据集不存在/.test((missing.json && missing.json.error) || ''))

  /* 数据集发现能力必须把"读不出"这件事本身报出来（C-014：降级可见）——
   * 只报"本机有 1 份数据"而不说有一份文件在但打不开，等于把故障藏进清单里。 */
  const listed = run(dir, `const a=require(${JSON.stringify(ABILITY('insight_list_datasets'))});process.stdout.write(JSON.stringify(a.exec({})))`)
  check('清单把"文件在但读不出"的编号如实列进 store.unreadableIds（点名到编号）',
    !!listed.json && listed.json.store.unreadable === 1 && listed.json.store.unreadableIds.includes(badId),
    `实得 ${JSON.stringify(listed.json && listed.json.store)}`)
  check('坏的一份不进 total，好的一份照常列出（清单既不撒谎也不连坐）',
    !!listed.json && listed.json.total === 1 && listed.json.items.length === 1 && listed.json.items[0].datasetId === okId,
    `实得 ${JSON.stringify(listed.json && { total: listed.json.total, items: listed.json.items })}`)
}

/* 4b) BOM：Windows 默认编码写出的文件带 U+FEFF（D5-T-006），JSON.parse 会整帧失败。
 *     这是行为判据，不是 grep 源码——把真文件的开头加上 BOM，新进程必须照样读得出。 */
{
  const dir = freshDir()
  const id = run(dir, IMPORT_BODY(CSV_B)).json.datasetId
  const file = path.join(dir, `${id}.json`)
  fs.writeFileSync(file, `﻿${fs.readFileSync(file, 'utf8')}`, 'utf8')
  const got = run(dir, ROWS_BODY(id))
  check('带 BOM 的落盘文件照样读得出（不是把整库判成"读不出"）', got.code === 0 && Array.isArray(got.json && got.json.items), `err=${got.err.slice(0, 200)}`)
}

/* 5) 上限淘汰：丢的是最久未用的那份 */
{
  const dir = freshDir()
  const env = { DATAINSIGHT_MAX_DATASETS: '2' }
  const i1 = run(dir, IMPORT_BODY(CSV_A), env).json.datasetId
  const i2 = run(dir, IMPORT_BODY(CSV_B), env).json.datasetId
  const i3 = run(dir, IMPORT_BODY(CSV_C), env).json.datasetId
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.json'))
  check('超过上限后目录里只保留声明的份数（2 份）', files.length === 2, `实得 ${files.length} 份：${files.join(',')}`)
  check('被淘汰的是最早导入且再没用过的那份', !files.includes(`${i1}.json`), `仍在：${files.join(',')}`)
  check('后两份仍在（淘汰有方向，不是随便丢）', files.includes(`${i2}.json`) && files.includes(`${i3}.json`))

  const evicted = run(dir, ERR_BODY(i1))
  check('被淘汰的编号读不回时如实说"不存在"并带出目录（不谎报损坏）', /数据集不存在/.test((evicted.json && evicted.json.error) || '') && /数据集目录/.test((evicted.json && evicted.json.error) || ''))

  const badMax = run(dir, `const s=require(${JSON.stringify(STORE)});process.stdout.write(JSON.stringify(s.storeStatus()))`, { DATAINSIGHT_MAX_DATASETS: 'abc' })
  check('上限写错（非正整数）退回默认 20，而不是把库变成 0 份', badMax.json && badMax.json.max === 20, `实得 max=${badMax.json && badMax.json.max}`)

  /* 盘点不许改淘汰的账：insight_list_datasets 是只读能力，但它遍历的正是 LRU 记账的对象。
   * 时间间隔不是形式主义：usedAt 记的是 Date.now()（毫秒），四次操作挤在同一毫秒里时
   * rank 全部相等，淘汰只能按 Map 的插入序挑——那时"丢 A 还是丢 B"取决于哈希文件名，
   * 判据就成了碰运气。所以 get(a) 前显式等 10ms，让"最近用过"真的晚于 B。
   * 若实现写成"逐个 datasets.get(id)"，光是列一遍就把所有数据集记成最近用过，淘汰会挑中
   * **真正在用的那份**。判据是行为级的，且天然可反证：
   *   导入 A → 导入 B → 再读一次 A（A 变成最近用过，B 是最久未用）→ 列一遍 → 导入 C
   *   ⇒ 该丢的是 B；如果"列"动了账，丢的就换成 A。 */
  const acct = run(
    freshDir(),
    `const S=require(${JSON.stringify(STORE)});
     const imp=require(${JSON.stringify(ABILITY('insight_import_table'))});
     const list=require(${JSON.stringify(ABILITY('insight_list_datasets'))});
     const a=imp.exec({csv:${JSON.stringify(CSV_A)},name:'a'}).datasetId;
     const b=imp.exec({csv:${JSON.stringify(CSV_B)},name:'b'}).datasetId;
     Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10); // 拉开时间戳：Date.now() 是毫秒的，同一毫秒内的两次"用"分不出先后
     S.datasets.get(a);
     const seen=list.exec({}).items.map((x)=>x.datasetId);
     const c=imp.exec({csv:${JSON.stringify(CSV_C)},name:'c'}).datasetId;
     const still=S.datasets.keys();
     process.stdout.write(JSON.stringify({seenBoth:seen.includes(a)&&seen.includes(b),stillA:still.includes(a),stillB:still.includes(b),stillC:still.includes(c),size:still.length}))`,
    { DATAINSIGHT_MAX_DATASETS: '2' },
  )
  check('列一遍数据集不改变淘汰的账：该丢的仍是最久未用的 B（盘点没有副作用）',
    !!acct.json && acct.json.stillA === true && acct.json.stillB === false && acct.json.stillC === true && acct.json.size === 2,
    `实得 ${JSON.stringify(acct.json)} / err=${acct.err.slice(0, 160)}`)
  check('盘点当场能看到两份都在（淘汰发生之前，清单不预先漏报）',
    !!acct.json && acct.json.seenBoth === true, `实得 ${JSON.stringify(acct.json && acct.json.seenBoth)}`)
}

/* 6) 关闭态降级：PERSIST=0 只存内存，且降级看得见 */
{
  const dir = freshDir()
  const env = { DATAINSIGHT_PERSIST: '0' }
  const imp = run(dir, IMPORT_BODY(CSV_A), env)
  const id = imp.json && imp.json.datasetId
  check('PERSIST=0 下导入照样可用（关闭的是持久化，不是能力）', imp.code === 0 && !!id)
  check('PERSIST=0 下确实没往磁盘写文件', fs.readdirSync(dir).length === 0, `目录：${fs.readdirSync(dir).join(',')}`)
  const err = run(dir, ERR_BODY(id), env)
  const msg = (err.json && err.json.error) || ''
  check('关闭态的错误文案说明"仅内存、重启即丢"（C-014 降级可见）', /DATAINSIGHT_PERSIST=0/.test(msg) && /内存/.test(msg), `实得：${msg}`)
  check('PERSIST=0 时新进程确实读不到（证明上面那条不是自说自话）', err.code === 0 && err.json && err.json.ok === false)
}

/* 7) 口径与纪律 */
{
  const dir = freshDir()
  const store = fs.readFileSync(path.join(STEPX, 'lib', 'datasets.js'), 'utf8')
  check('存储源码里没有任何盘符/绝对路径字面量（C-013：目录只由 __dirname 与环境变量推出）', !/[A-Za-z]:[\\/]|\/home\/|\/Users\/|C:\\\\/.test(store) && /__dirname/.test(store))
  check('默认目录从 __dirname 相对解析，且落在 .gitignore 覆盖的 stepx/.data 下', /path\.join\(__dirname,\s*'\.\.',\s*'\.data',\s*'datasets'\)/.test(store) && /stepx\/\.data\//.test(fs.readFileSync(path.join(STEPX, '..', '.gitignore'), 'utf8')))
  check('写盘走"临时名 + 改名"，进程中途被杀不会留下半个数据集', /\.tmp/.test(store) && /renameSync/.test(store))
  // 运行产物（服务日志 / pid）也必须被 git 挡住：本轮真实踩过——规则写成
  // stepx/console-server.*.log 时，名叫 console-server.log 的实际文件匹配不上，
  // 差点头对头进提交。所以这里用 git 自己判，不去 grep 规则文本。
  const isIgnored = (p) => spawnSync('git', ['check-ignore', '-q', p], { cwd: path.join(STEPX, '..'), encoding: 'utf8' }).status === 0
  check('服务运行产物（console-server.log / .pid）实测被 git 忽略（问 git，不猜规则写法）',
    isIgnored('stepx/console-server.log') && isIgnored('stepx/console-server.pid'))
  check('上一条不是空证书：受版本管理的真实文件喂进同一判定，必须判为「未被忽略」',
    !isIgnored('stepx/test/persist-check.js'))
  check('读盘有 BOM 剥离函数并在解析前调用（行为判据见 4b，这里只锁实现位置）', /stripBom/.test(store) && /JSON\.parse\(stripBom/.test(store))

  const desc = run(freshDir(), `const a=require(${JSON.stringify(ABILITY('insight_import_table'))});process.stdout.write(JSON.stringify({d:a.description}))`).json.d
  check('导入能力的描述声明了"落本机 + 重启可读"（C-015：描述就是产品表面）', /落在本机/.test(desc) && /重启后/.test(desc))
  check('描述同时给出三个可调环境变量，调用方不必翻代码', /DATAINSIGHT_DATA_DIR/.test(desc) && /DATAINSIGHT_MAX_DATASETS/.test(desc) && /DATAINSIGHT_PERSIST/.test(desc))

  // 与实况相反的旧口径只能出现在"历史记录"里（D3/D4/D5 会引用被取代的措辞，且就地标注），
  // 描述当前状态的表面（代码、README、INDEX、架构与运维文档）一个字都不许留。
  const ROOT = path.join(STEPX, '..')
  /* 2026-11-13 文档重整把 docs/ 换成八类目录，下面这两条从那以后一直指不到东西——
   * 而再下面的 `.filter(fs.existsSync)` 会把指不到的表面**静默丢掉**，于是这条锁悄悄少扫两份文档，
   * 门禁照报 17/17 通过（收口链 crlf 那一趟先撞出来的，见 D5 同日那条）。
   * 规矩：**先数"该在的在不在"，再谈扫不扫**——缺席必须是红，不是少扫一遍。 */
  const currentSurfaces = [
    path.join(ROOT, 'README.md'),
    path.join(ROOT, 'docs', 'ARCHITECTURE.md'),
    path.join(ROOT, 'docs', 'OPERATIONS.md'),
    path.join(ROOT, 'memory', 'INDEX.md'),
    path.join(ROOT, 'memory', 'M3-conventions.md'),
    path.join(STEPX, 'README.md'),
  ]
  const absentOf = (list) => list.filter((p) => !fs.existsSync(p))
  const absentSurfaces = absentOf(currentSurfaces)
  check(`"描述当前状态"的 ${currentSurfaces.length} 个表面全在场（少一个就是这条锁自己缩水，不是扫过了）`,
    absentSurfaces.length === 0, `缺席：${absentSurfaces.map((p) => path.relative(ROOT, p)).join(', ') || '无'}`)
  // 有牙自证：同一条谓词喂进一条假路径必须被点出来，否则上面那句只是空证书（C-023 同口径）
  const surfaceCanary = path.join(ROOT, 'docs', 'no-such-surface-9f3a.md')
  const surfaceTooth = absentOf([currentSurfaces[0], surfaceCanary])
  check('在场核对有牙：不存在的表面会被同一条谓词点名',
    surfaceTooth.length === 1 && surfaceTooth[0] === surfaceCanary, `实得 ${surfaceTooth.length} 条`)
  const codeFiles = []
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === '.data') continue
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.js')) codeFiles.push(p)
    }
  }
  walk(STEPX)
  const staleNeedle = /服务重启后内存数据会清空|重启即丢（能力 description|目前是\*\*内存 Map\*\*/
  const staleHits = [...currentSurfaces, ...codeFiles]
    .filter((p) => p !== __filename && fs.existsSync(p))
    .filter((p) => staleNeedle.test(fs.readFileSync(p, 'utf8')))
  check('描述当前状态的表面里不再有"内存 Map／重启即丢"这类与实况相反的旧口径', staleHits.length === 0, `仍出现在：${staleHits.map((p) => path.relative(ROOT, p)).join(', ')}`)

  const testDir = path.join(STEPX, 'test')
  const needing = fs
    .readdirSync(testDir)
    .filter((n) => n.endsWith('.js'))
    .filter((n) => {
      const src = fs.readFileSync(path.join(testDir, n), 'utf8')
      // 只认"真的会加载能力代码"的三种方式；文件名里出现 server.js 字样不算
      return (
        /require\([^)]*host\/registry/.test(src) ||
        /require\([^)]*abilities/.test(src) ||
        /require\([^)]*lib\/datasets/.test(src) ||
        /['"]server\.js['"]/.test(src)
      )
    })
  const missingIso = needing.filter((n) => !/require\(['"]\.\/tmp-store['"]\)/.test(fs.readFileSync(path.join(testDir, n), 'utf8')))
  check('凡会加载能力模块或起 mock server 的测试脚本都做了落盘目录隔离', missingIso.length === 0, `缺隔离：${missingIso.join(',')}`)
  check('隔离判据本身有牙：被它点名的那几个脚本确实 require 了 tmp-store', needing.length >= 3 && needing.includes('simulate-app.js'))

  const iso = run(dir, `const s=require(${JSON.stringify(STORE)});process.stdout.write(JSON.stringify(s.storeStatus()))`)
  check('本进程的数据集目录就是环境变量指定的隔离目录（隔离真的生效了）', iso.json && iso.json.dir === dir, `实得 ${iso.json && iso.json.dir}`)
  // 默认目录允许存在（那是用户自己导入的数据），但**本次跑门禁期间**一个字节都不许写进去：
  // 判据用文件时间戳卡在本进程启动之前，而不是简单要求"目录不存在"（那样一跑过控制台就常红）。
  const defaultDir = path.join(STEPX, '.data', 'datasets')
  const wroteDuringRun = fs.existsSync(defaultDir)
    ? fs
        .readdirSync(defaultDir)
        .filter((n) => n.endsWith('.json'))
        .filter((n) => fs.statSync(path.join(defaultDir, n)).mtimeMs >= START_MS)
    : []
  check('本次门禁没有往仓库默认目录写数据集（跑门禁不留痕）', wroteDuringRun.length === 0, `本进程新写了：${wroteDuringRun.join(',')}`)
}

/* 变异体自证：判据 1 必须有牙 */
{
  const dir = freshDir()
  const mutDir = freshDir()
  const mutFile = path.join(mutDir, 'datasets-no-write.js')
  const store = fs.readFileSync(path.join(STEPX, 'lib', 'datasets.js'), 'utf8')
  const mutated = store.replace('if (config().persist) write(id, dataset)', '/* 变异：去掉写盘 */')
  check('变异体确实被改到了（去掉写盘这一行）', mutated !== store)
  fs.writeFileSync(mutFile, mutated, 'utf8')
  // 变异体在**同一进程**里照样读得到（缓存命中），所以判据必须看磁盘上到底有没有文件：
  // 若"跨进程读回"这条断言其实是靠进程内缓存蒙过的，这里就会一起绿——那才是真证书。
  const body = `const {datasets}=require(${JSON.stringify(mutFile.replace(/\\/g, '/'))});
    datasets.set('ds_aaaaaaaaaaaa',{columns:['a'],rows:[['1']]});
    process.stdout.write(JSON.stringify({inProcessReadable:!!datasets.get('ds_aaaaaaaaaaaa'),size:datasets.size}));`
  const mut = run(dir, body)
  check('变异体自身没坏：同进程内 set 后仍读得到（排除"因为代码崩了才没落盘"的假红）', mut.code === 0 && mut.json && mut.json.inProcessReadable === true, `code=${mut.code} err=${mut.err.slice(0, 200)}`)
  const filesLeft = fs.readdirSync(dir).filter((n) => n.endsWith('.json'))
  check('去掉写盘后目录里一份文件都没有 —— 证明"跨进程读回"这条判据会因此变红', filesLeft.length === 0, `居然留下：${filesLeft.join(',')}`)
}

/* 8) 显式删除（第十二条能力 insight_delete_dataset，D3-D-025）
 *    这条判据的全部价值在于**跨进程**：只在删除发生的那个进程里"看不到"太容易作弊
 *    （清一下缓存就成功了），必须让新进程重读目录后既取不回、文件也不在。 */
{
  const list = (params) =>
    `const l=require(${JSON.stringify(ABILITY('insight_list_datasets'))});process.stdout.write(JSON.stringify(l.exec(${JSON.stringify(params || {})})))`
  const delBody = (expr) =>
    `const d=require(${JSON.stringify(ABILITY('insight_delete_dataset'))});
     try{process.stdout.write(JSON.stringify({ok:true,r:d.exec(${expr})}))}
     catch(e){process.stdout.write(JSON.stringify({ok:false,error:e.message}))}`

  const dir = freshDir()
  const id = run(dir, IMPORT_BODY(CSV_A)).json.datasetId
  const file = path.join(dir, `${id}.json`)

  const noFlag = run(dir, delBody(`{datasetId:${JSON.stringify(id)},confirmId:${JSON.stringify(id)}}`))
  check('没传 confirm 直接拒绝（缺省不等于放行）', noFlag.json && noFlag.json.ok === false && /confirm/.test(noFlag.json.error || ''), `实得 ${JSON.stringify(noFlag.json && noFlag.json.error)}`)
  const notTrue = run(dir, delBody(`{datasetId:${JSON.stringify(id)},confirm:false,confirmId:${JSON.stringify(id)}}`))
  check('confirm=false 拒绝，且文案点名"不可逆"（要调用方知道删了就删不回来）', notTrue.json && notTrue.json.ok === false && /不可逆/.test(notTrue.json.error || ''), `实得 ${JSON.stringify(notTrue.json && notTrue.json.error)}`)
  const strTrue = run(dir, delBody(`{datasetId:${JSON.stringify(id)},confirm:'true',confirmId:${JSON.stringify(id)}}`))
  check('字符串 "true" 不算确认（只认真布尔，否则任意真值都能放行）', strTrue.json && strTrue.json.ok === false)
  check('三次被拒绝的删除一个字节都没动：盘上文件仍在', fs.existsSync(file))
  const listedDeny = run(dir, list({}))
  check('被拒绝后盘点照常列出它（"拒绝执行"必须是什么都没做，而不是做了一半）',
    !!listedDeny.json && listedDeny.json.total === 1 && listedDeny.json.items[0].datasetId === id,
    `实得 ${JSON.stringify(listedDeny.json && listedDeny.json.total)}`)

  const del = run(dir, delBody(`{datasetId:${JSON.stringify(id)},confirm:true,confirmId:${JSON.stringify(id)}}`))
  const r = del.json && del.json.r
  check('确认后删除成功：removedKind=dataset、fileRemoved=true、freedBytes>0、remaining=0',
    !!r && r.deleted === true && r.removedKind === 'dataset' && r.fileRemoved === true && r.freedBytes > 0 && r.remaining === 0,
    `实得 ${JSON.stringify(r && { k: r.removedKind, f: r.fileRemoved, b: r.freedBytes, n: r.remaining })}`)
  check('删除回执交出被删数据集的名称与体量（调用方要能核对删的是不是自己要删的那份）',
    !!r && r.name === '门禁数据' && r.rows === 3 && r.columns === 2, `实得 ${JSON.stringify(r && { n: r.name, rows: r.rows, cols: r.columns })}`)
  check('本进程返回时盘上文件已经消失（同步删除，不是"标记待删、下次淘汰"）', !fs.existsSync(file), `目录：${fs.readdirSync(dir).join(',')}`)

  const back = run(dir, ERR_BODY(id))
  check('新进程按同一编号取不回，并如实说"不存在"（删除跨进程成立，不是只清了缓存）',
    /数据集不存在/.test((back.json && back.json.error) || ''), `实得 ${JSON.stringify(back.json && back.json.error)}`)
  const afterList = run(dir, list({}))
  check('新进程盘点不再列出它（total 归零，store.datasets 同步）',
    !!afterList.json && afterList.json.total === 0 && afterList.json.store.datasets === 0, `实得 ${JSON.stringify(afterList.json && { t: afterList.json.total, d: afterList.json.store.datasets })}`)

  /* 删除应当**当场**腾出上限名额。判据不能只看份数：把 max 设成 2，导入两份、删掉早的那份、
   * 再导入第三份 —— 若删除没腾出名额，第三次导入会把"最久未用"的第二份淘汰掉；
   * 腾出了才应该留下 2 与 3。这个方向是反证得出的，不是自说自话。 */
  const quotaDir = freshDir()
  const quotaEnv = { DATAINSIGHT_MAX_DATASETS: '2' }
  const q1 = run(quotaDir, IMPORT_BODY(CSV_A), quotaEnv).json.datasetId
  const q2 = run(quotaDir, IMPORT_BODY(CSV_B), quotaEnv).json.datasetId
  run(quotaDir, delBody(`{datasetId:${JSON.stringify(q1)},confirm:true,confirmId:${JSON.stringify(q1)}}`), quotaEnv)
  const q3 = run(quotaDir, IMPORT_BODY(CSV_C), quotaEnv).json.datasetId
  const quotaFiles = fs.readdirSync(quotaDir).filter((n) => n.endsWith('.json'))
  check('删除腾出的名额当场可用：第三次导入没有把还在的 q2 挤掉（淘汰的是已删的那份的位置）',
    quotaFiles.includes(`${q2}.json`) && quotaFiles.includes(`${q3}.json`) && !quotaFiles.includes(`${q1}.json`),
    `目录：${quotaFiles.join(',')}`)
  const q2Alive = run(quotaDir, SUM_BODY(q2), quotaEnv)
  check('删除一份不影响同库其它数据集（不连坐）', q2Alive.code === 0 && !!q2Alive.json, `err=${q2Alive.err.slice(0, 160)}`)

  /* 读不出的坏文件也要能按编号清掉 —— 这类文件以前只能等 LRU 淘汰或手工去目录里删，
   * 而手工删要绕过所有口径。判据看两件事：名单同步归零、名称/体量给 null（读不出就没有可信数字）。 */
  const dir2 = freshDir()
  const badId = run(dir2, IMPORT_BODY(CSV_C)).json.datasetId
  fs.writeFileSync(path.join(dir2, `${badId}.json`), '{"rows": 这不是合法 JSON', 'utf8')
  const beforeBad = run(dir2, list({}))
  check('前置：坏文件在盘点名单里点名可见', !!beforeBad.json && beforeBad.json.store.unreadableIds.includes(badId), `实得 ${JSON.stringify(beforeBad.json && beforeBad.json.store)}`)
  const delBad = run(dir2, delBody(`{datasetId:${JSON.stringify(badId)},confirm:true,confirmId:${JSON.stringify(badId)}}`))
  check('坏文件按编号清得掉：removedKind=unreadable-file、fileRemoved=true',
    delBad.json && delBad.json.ok === true && delBad.json.r.removedKind === 'unreadable-file' && delBad.json.r.fileRemoved === true,
    `实得 ${JSON.stringify(delBad.json && { ok: delBad.json.ok, r: delBad.json.r })}`)
  check('读不出的那份不编数字：name/rows/columns 一律 null（取不到 ≠ 空 ≠ 正常）',
    delBad.json && delBad.json.ok === true && delBad.json.r.name === null && delBad.json.r.rows === null && delBad.json.r.columns === null,
    `实得 ${JSON.stringify(delBad.json && delBad.json.r)}`)
  const afterBad = run(dir2, list({}))
  check('清理后 unreadable/unreadableIds 同步归零（盘点里不留幽灵条目）',
    !!afterBad.json && afterBad.json.store.unreadable === 0 && afterBad.json.store.unreadableIds.length === 0,
    `实得 ${JSON.stringify(afterBad.json && afterBad.json.store)}`)

  /* 仅内存模式下"删文件"无从谈起，但能力照样要可用，且不许把没删成说成删了。
   * ⚠ 导入与删除必须在**同一个子进程**里：PERSIST=0 的数据集只活在导入它的那个进程内存里，
   *   跨进程本来就读不到（那是第 6 节已经证过的口径），拿跨进程的样子测它只会测到一个假失败。 */
  const dir3 = freshDir()
  const memEnv = { DATAINSIGHT_PERSIST: '0' }
  const memDel = run(
    dir3,
    `const imp=require(${JSON.stringify(ABILITY('insight_import_table'))});
     const d=require(${JSON.stringify(ABILITY('insight_delete_dataset'))});
     const id=imp.exec({csv:${JSON.stringify(CSV_A)},name:'门禁数据'}).datasetId;
     process.stdout.write(JSON.stringify(d.exec({datasetId:id,confirm:true,confirmId:id})))`,
    memEnv,
  )
  check('PERSIST=0 下删除仍然可用（内存副本清掉了，remaining=0）', memDel.code === 0 && memDel.json && memDel.json.deleted === true && memDel.json.remaining === 0, `实得 ${JSON.stringify(memDel.json)} err=${memDel.err.slice(0, 140)}`)
  check('仅内存模式如实报 fileRemoved=false / freedBytes=null（不写 0 冒充"删了个空文件"）',
    memDel.json && memDel.json.fileRemoved === false && memDel.json.freedBytes === null,
    `实得 ${JSON.stringify(memDel.json && { f: memDel.json.fileRemoved, b: memDel.json.freedBytes })}`)
  check('PERSIST=0 下删除没有偷偷往磁盘写东西', fs.readdirSync(dir3).length === 0, `目录：${fs.readdirSync(dir3).join(',')}`)

  /* 检索（D7-T-OPT-6 ①）也要跨进程成立：新进程重读目录后按名称/时间筛得出同一批编号。 */
  const dir4 = freshDir()
  const s1 = run(dir4, IMPORT_BODY(CSV_A)).json.datasetId
  const s2 = run(dir4, `const a=require(${JSON.stringify(ABILITY('insight_import_table'))});process.stdout.write(JSON.stringify(a.exec({csv:${JSON.stringify(CSV_B)},name:'另一个名字'})))`).json.datasetId
  const filtered = run(dir4, list({ nameContains: '另一个' }))
  check('新进程按名称片段筛：只命中那一份，total 仍是全库两份',
    !!filtered.json && filtered.json.matched === 1 && filtered.json.total === 2 && filtered.json.items[0].datasetId === s2,
    `实得 ${JSON.stringify(filtered.json && { m: filtered.json.matched, t: filtered.json.total })}`)
  const past = run(dir4, list({ importedTo: '2020' }))
  check('新进程按时间筛到过去的区间：命中 0 而 total 不变（筛选不改全库口径）',
    !!past.json && past.json.matched === 0 && past.json.total === 2, `实得 ${JSON.stringify(past.json && { m: past.json.matched, t: past.json.total })}`)
  const byDefaultName = run(dir4, list({ nameContains: '门禁数据' }))
  check('按另一个名称片段筛：命中的是缺省名那份（片段匹配不吞掉别的编号）',
    !!byDefaultName.json && byDefaultName.json.matched === 1 && byDefaultName.json.items[0].datasetId === s1,
    `实得 ${JSON.stringify(byDefaultName.json && byDefaultName.json.items)}`)
  const typoTime = run(dir4, list({ importedFrom: '2020/2020' }))
  check('时间文本写错格式时跨进程也报可读错误（不静默返回空集）',
    /时间文本/.test(typoTime.out + typoTime.err), `实得 ${(typoTime.out + typoTime.err).slice(0, 120)}`)
}

/* 变异体自证 B：删除的"文件真的没了"这条判据必须有牙 */
{
  const dir = freshDir()
  const mutDir = freshDir()
  const mutFile = path.join(mutDir, 'datasets-no-rm.js')
  const store = fs.readFileSync(path.join(STEPX, 'lib', 'datasets.js'), 'utf8')
  const mutated = store
    .replace('    fs.rmSync(file, { force: true })', '    /* 变异：摘掉 removeDataset 里的删文件 */')
    .replace('    fs.rmSync(fileOf(id), { force: true })', '    /* 变异：摘掉 drop 里的删文件 */')
  check('两处删文件都被摘掉（drop() 也会删文件，只摘一处会"变异没生效却以为测到了"）',
    /摘掉 removeDataset/.test(mutated) && /摘掉 drop/.test(mutated) && mutated !== store)
  fs.writeFileSync(mutFile, mutated, 'utf8')
  const id = run(dir, IMPORT_BODY(CSV_A)).json.datasetId
  const file = path.join(dir, `${id}.json`)
  const body = `const d=require(${JSON.stringify(path.join(mutDir, 'abilities-no-rm.js').replace(/\\/g, '/'))});
    process.stdout.write(JSON.stringify(d.exec({datasetId:${JSON.stringify(id)},confirm:true,confirmId:${JSON.stringify(id)}})))`
  // 变异体用的是同一份能力文件，只是 require 的存储模块换成摘掉 rmSync 的那份
  const abilitySrc = fs.readFileSync(path.join(STEPX, 'abilities', 'insight_delete_dataset.js'), 'utf8').replace(
    "require('../lib/datasets')",
    `require(${JSON.stringify(mutFile.replace(/\\/g, '/'))})`,
  )
  fs.writeFileSync(path.join(mutDir, 'abilities-no-rm.js'), abilitySrc, 'utf8')
  const mut = run(dir, body)
  check('变异体自身没坏：同进程内删除照样返回 deleted=true（排除"因为代码崩了才没删成"的假红）',
    mut.code === 0 && mut.json && mut.json.deleted === true, `code=${mut.code} err=${mut.err.slice(0, 160)}`)
  check('摘掉删文件后盘上仍在 —— 证明"文件真的没了"那条判据会因此变红', fs.existsSync(file), '文件居然被删了，说明变异没生效')
  check('这条不是空证书：变异体的返回值仍说 fileRemoved=true（只看返回值就会是一片假绿，必须问文件系统）',
    !!mut.json && mut.json.deleted === true && mut.json.fileRemoved === true && fs.existsSync(file),
    `实得 ${JSON.stringify(mut.json && { d: mut.json.deleted, f: mut.json.fileRemoved })}`)
}

for (const dir of roots) {
  try {
    fs.rmSync(dir, { recursive: true, force: true })
  } catch {
    /* 交给系统回收 */
  }
}

console.log(`\n== 结果：持久化门禁 ${pass} 项通过 / ${fail} 项失败 ${fail === 0 ? '✓' : '✘'} ==`)
process.exit(fail === 0 ? 0 : 1)
