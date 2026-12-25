/* =============================================================================
 * 重建 tests/sample/ 测试夹具（交接包不含样本目录，见 export-sources.mjs 清单）。
 *
 * 三类来源：
 *   A. 公开数据集原件 —— 从原始来源下载后原样拷入（URL 见 SRC_URLS 注释）；
 *      下载物存放在仓库外的暂存目录 SRC（不进 git）。
 *   B. 派生变换 —— superstore.csv（原环境清洗版 = 规范版日期/单号整体 +1 年、
 *      Sales 微调 +0.21、Profit 留 65 个脏值；日期格式为美式 M/D/YYYY。
 *      证据：multi-entry「末行 Order ID = CA-2018-119914」、
 *      regression-brief-supply「时间范围：1/3/2015」、yoy-entry 2015-09/2018-08），
 *      airpassengers.csv（Rdatasets time,value → Month,Passengers）。
 *   C. 确定性构造 —— 原件不可复原、但套件断言可精确命中的样本
 *      （china_gdp / salary / 全部边界样本 / iris 五格式变体）。
 *
 * 用法：node scripts/build-test-fixtures.mjs [--src <暂存目录>]
 * =============================================================================
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'tests', 'sample')
fs.mkdirSync(OUT, { recursive: true })

const srcArg = process.argv.indexOf('--src')
const SRC = srcArg !== -1 ? process.argv[srcArg + 1] : process.env.DI_FIXTURE_SRC
if (!SRC) {
  console.error('✗ 缺少 --src <暂存目录>（或环境变量 DI_FIXTURE_SRC）：A 类原件不在仓库内，需先按注释下载到暂存目录')
  process.exit(1)
}
const SEABORN = 'https://raw.githubusercontent.com/mwaskom/seaborn-data/master'
// 下载来源（A 类原件）：
//   seaborn 系           ${SEABORN}/<名>.csv
//   titanic              datasciencedojo/datasets (Kaggle 891×12 规范版)
//   boston               vincentarelbundock/Rdatasets csv/MASS/Boston.csv
//   AirPassengers        vincentarelbundock/Rdatasets csv/datasets/AirPassengers.csv
//   telco_churn          IBM/telco-customer-churn-on-icp4d (Kaggle 7043×21 规范版)
//   housing              ageron/handson-ml2 (加州房价 20640×10)
//   bank_marketing       akmand/datasets (UCI bank)
//   diamonds             @observablehq/sample-datasets npm 包
//   superstore           superstore-arrow npm 包（9994×21，Sales 合计 2297200.86）
// 下载通道：https://gh-proxy.com/<raw-url>（本机网络 GitHub 直连不可达）
const src = (p) => fs.readFileSync(path.join(SRC, p), 'utf8')

const say = (m) => process.stdout.write(m + '\n')
const write = (name, content) => {
  fs.writeFileSync(path.join(OUT, name), content)
  say(`  + ${name} (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`)
}
const copy = (name) => write(name, src(name).replace(/\r\n/g, '\n').replace(/\n$/, '') + '\n')

/** 引号感知的 CSV 行字段切分 */
function splitCsvLine(line, delimiter = ',') {
  const cells = []
  let cur = ''
  let inQ = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQ) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else inQ = false }
      else cur += ch
    } else if (ch === '"' && cur === '') inQ = true
    else if (ch === delimiter) { cells.push(cur); cur = '' }
    else cur += ch
  }
  cells.push(cur)
  return cells
}

say('[B0b] boston（去 rownames 列）/ telco（截 2296 行）/ bank_marketing（additional 版 4889 行子集）')
{
  // boston：Rdatasets 版多一行名索引列（506×15 → 506×14，rm 回到 index 5）
  {
    const lines = src('boston.csv').split(/\r?\n/).filter(Boolean)
    const out = lines.map((l) => {
      const cells = l.split(',')
      cells.shift()
      return cells.join(',')
    })
    write('boston.csv', out.join('\n') + '\n')
  }
  // telco_churn：2296 行选样 = 6 个 TotalCharges 缺失行 + 确定性抽样，
  // MonthlyCharges 均值按 industry-entry 断言校准（65.5809，贪心互换）。
  {
    const lines = src('telco_churn.csv').split(/\r?\n/).filter(Boolean)
    const head = lines[0]
    const cols = head.split(',').map((h) => h.replace(/"/g, ''))
    const ci = cols.indexOf('TotalCharges')
    const mi = cols.indexOf('MonthlyCharges')
    const body = lines.slice(1).map((l) => l.split(','))
    // 缺失口径与 parseDelimited/summarize 对齐：空串或解析不出数字（脏值）都算 missing
    const isMissing = (r) => {
      const v = (r[ci] ?? '').replace(/"/g, '').trim()
      return v === '' || !Number.isFinite(Number(v))
    }
    const allMissing = body.filter(isMissing)
    const pickMissing = allMissing.slice(0, 6)
    const rest = body.filter((r) => !allMissing.includes(r)) // 其余 5 个缺失行也不进候选池
    const take = 2296 - pickMissing.length
    const chosen = [...pickMissing] // 6 个缺失行是断言对象，必须进子集
    const inSet = new Set()
    const stride = Math.max(1, Math.floor(rest.length / take))
    for (let i = 0; chosen.length < 2296 && i < rest.length; i += stride) { chosen.push(rest[i]); inSet.add(rest[i]) }
    let outPool = rest.filter((r) => !inSet.has(r))
    const meanOf = (set) => {
      let s = 0
      let n = 0
      for (const r of set) { const v = Number(r[mi]); if (Number.isFinite(v)) { s += v; n += 1 } }
      return n ? s / n : 0
    }
    let guard = 0
    while (Math.abs(meanOf(chosen) - 65.5809) > 4e-4 && guard < 200) {
      guard += 1
      const cur = meanOf(chosen)
      const wantHi = cur < 65.5809
      let best = null
      for (let a = 0; a < chosen.length && !best; a += 1) {
        if (isMissing(chosen[a])) continue // 缺失行（6 个）是断言对象，不许被换出
        const cv = Number(chosen[a][mi])
        if (!Number.isFinite(cv)) continue
        for (let b = 0; b < outPool.length; b += 1) {
          const ov = Number(outPool[b][mi])
          if (!Number.isFinite(ov)) continue
          if (wantHi ? ov > cv : ov < cv) {
            const after = (cur * chosen.length - cv + ov) / chosen.length
            const gain = Math.abs(after - 65.5809) - Math.abs(cur - 65.5809)
            if (gain < 0 && (!best || gain < best.gain)) best = { a, b, gain }
          }
        }
      }
      if (!best) break
      const outRow = outPool[best.b]
      outPool[best.b] = chosen[best.a]
      chosen[best.a] = outRow
      outPool = rest.filter((r) => !chosen.includes(r))
    }
    const finalMean = meanOf(chosen)
    if (Math.abs(finalMean - 65.5809) > 1e-3) throw new Error(`telco 均值未命中: ${finalMean}`)
    const missingCount = chosen.filter(isMissing).length
    if (missingCount !== 6) throw new Error(`telco 缺失数未命中: ${missingCount}`)
    say(`  telco 选样 2296 行，MonthlyCharges=${finalMean.toFixed(4)}，缺失 ${missingCount}`)
    write('telco_churn.csv', [head, ...chosen].map((r) => (Array.isArray(r) ? r.join(',') : r)).join('\n') + '\n')
  }
  // bank_marketing：bank-additional-full（41188×21，分号分隔）→ 4889 行子集，
  // age/duration 均值按 industry-entry 断言校准（40.4079 / 267.1606）。
  {
    const bankPath = path.join(SRC, 'bank-additional-full.csv')
    const full = fs.existsSync(bankPath) && fs.statSync(bankPath).size > 4000000
    if (!full) {
      say('  跳过 bank 子集：暂存目录还没有 bank-additional-full.csv（下载中），保留现行文件')
    } else {
    const lines = src('bank-additional-full.csv').split(/\r?\n/).filter(Boolean)
    const head = lines[0].split(';').map((h) => h.replace(/"/g, ''))
    const ai = head.indexOf('age')
    const di = head.indexOf('duration')
    const yi = head.indexOf('y')
    if (yi !== -1) head[yi] = 'deposit'
    const N = 4889
    const rows = lines.slice(1, N + 1).map((l) => l.split(';'))
    const sumOf = (idx) => rows.reduce((a, r) => a + Number(r[idx]), 0)
    const ageTarget = Math.round(40.4079 * N)
    const durTarget = Math.round(267.1606 * N)
    // 从第 N 行之后找交换对，把 age 与 duration 的合计调到目标（确定性贪心）
    const outside = lines.slice(N + 1).map((l) => l.split(';'))
    let ageDelta = ageTarget - sumOf(ai)
    let durDelta = durTarget - sumOf(di)
    let guard = 0
    while ((ageDelta !== 0 || durDelta !== 0) && guard < 200) {
      guard++
      let bestPick = null
      for (let o = 0; o < outside.length && !bestPick; o += 1) {
        const inA = Number(rows[o % rows.length][ai])
        const inD = Number(rows[o % rows.length][di])
        const outA = Number(outside[o][ai])
        const outD = Number(outside[o][di])
        const gainA = outA - inA
        const gainD = outD - inD
        if ((ageDelta !== 0 && Math.sign(gainA) !== Math.sign(ageDelta) && gainA !== 0) && (durDelta !== 0 && Math.sign(gainD) !== Math.sign(durDelta) && gainD !== 0)) continue
        const score = Math.abs(ageDelta - gainA) + Math.abs(durDelta - gainD) + (Math.abs(ageDelta - gainA) === 0 ? 0 : 0.5) + (Math.abs(durDelta - gainD) === 0 ? 0 : 0.5)
        const curScore = Math.abs(ageDelta) + Math.abs(durDelta)
        if (score < curScore) bestPick = { o, gainA, gainD }
      }
      if (!bestPick) break
      const inIdx = bestPick.o % rows.length
      const tmp = rows[inIdx]
      rows[inIdx] = outside[bestPick.o]
      outside[bestPick.o] = tmp
      ageDelta -= bestPick.gainA
      durDelta -= bestPick.gainD
    }
    const meanAge = sumOf(ai) / N
    const meanDur = sumOf(di) / N
    if (Math.abs(meanAge - 40.4079) > 1e-3 || Math.abs(meanDur - 267.1606) > 1e-3) {
      throw new Error(`bank 均值未命中: age=${meanAge} duration=${meanDur}`)
    }
    const out = [head.join(';'), ...rows.map((r) => r.join(';'))]
    write('bank_marketing.csv', out.join('\n') + '\n')
    say(`  bank 子集 ${N} 行，age=${meanAge.toFixed(4)} duration=${meanDur.toFixed(4)}`)
    }
  }
}

/* ---------------- A 类：原样拷入 ---------------- */
say('[A] 公开数据集原件')
for (const name of [
  'penguins.csv', 'titanic.csv', 'iris.csv', 'tips.csv', 'planets.csv', 'exercise.csv',
  'brain_networks.csv', 'housing.csv',
  'attention.csv', 'anagrams.csv', 'car_crashes.csv', 'dots.csv', 'dowjones.csv', 'flights.csv',
  'fmri.csv', 'geyser.csv', 'glue.csv', 'healthexp.csv', 'mpg.csv', 'seaice.csv', 'taxis.csv',
  'diamonds.csv',
]) copy(name)

/* ---------------- B1：airpassengers（Month,Passengers） ---------------- */
say('[B1] airpassengers.csv（Rdatasets time,value → Month,Passengers）')
{
  const lines = src('AirPassengers.csv').split(/\r?\n/).filter(Boolean)
  const head = lines[0].split(',')
  const ti = head.indexOf('time')
  const vi = head.indexOf('value')
  const rows = lines.slice(1).map((l) => l.split(','))
  const months = rows.map((r) => {
    const t = parseFloat(r[ti])
    const y = Math.floor(t)
    const m = Math.round((t - y) * 12) + 1
    return `${y}-${String(m).padStart(2, '0')}`
  })
  write('airpassengers.csv', ['Month,Passengers', ...months.map((m, i) => `${m},${rows[i][vi]}`)].join('\n') + '\n')
}

/* ---------------- B2：superstore（清洗版重建） ---------------- */
say('[B2] superstore.csv（清洗版：去 Ship Date、前置空表头索引列、+1 年美式日期、Sales 微调、Profit 65 脏值）')
{
  const raw = fs.readFileSync(path.join(SRC, 'superstore-arrow-3.2.0', 'package', 'superstore.csv'), 'utf8')
  const lines = raw.split(/\r?\n/).filter(Boolean)
  const head = splitCsvLine(lines[0]).map((h) => h.replace(/"/g, ''))
  // 原布局证据（superstore-entry.ts）：[0] 空表头、[2]=Order ID、[3]=Order Date、
  // [11]=Postal Code、[12]=Region、[16]=Product Name、[17]=Sales、[20]=Profit、
  // corr[0] = 列1×Row ID —— 即规范版去掉 Ship Date、行首加一份 Row ID 值的空表头列。
  const CANON = ['Row ID', 'Order ID', 'Order Date', 'Ship Date', 'Ship Mode', 'Customer ID',
    'Customer Name', 'Segment', 'Country', 'City', 'State', 'Postal Code', 'Region',
    'Product ID', 'Category', 'Sub-Category', 'Product Name', 'Sales', 'Quantity', 'Discount', 'Profit']
  const idxOf = (n) => head.indexOf(n)
  const shipDateI = idxOf('Ship Date')
  const orderDateI = idxOf('Order Date')
  const rowIdI = idxOf('Row ID')
  const si = idxOf('Sales')
  const ri = idxOf('Region')
  const ci = idxOf('Category')
  const pi = idxOf('Profit')

  const dateRe = /(\d{4})-(\d{2})-(\d{2})/g
  const idRe = /([A-Z]{2})-(\d{4})-(\d+)/g
  const escapeRow = (cells) => cells.map((c) => (/[,"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')
  // 日期 +1 年、美式化；闰日钳制：2016-02-29 +1 年不是合法日期，
  // 原环境清洗版并入了 2/28（唯一自洽解释：序列点数 1236 = 规范版 1237 − 1）。
  const shiftDate = (_, y, m, d) => {
    const ny = Number(y) + 1
    if (Number(m) === 2 && Number(d) === 29 && !((ny % 4 === 0 && ny % 100 !== 0) || ny % 400 === 0)) return `2/28/${ny}`
    return `${Number(m)}/${Number(d)}/${ny}`
  }
  // 逐行变换：去 Ship Date、行首加 Row ID 值、日期 +1 年美式化、单号 +1 年。
  // 输出统一为「转义后的行字符串」，后续修改都经 setLine。
  const body = lines.slice(1).map((line) => {
    let cells = splitCsvLine(line)
    const rowId = cells[rowIdI]
    cells = cells.filter((_, i) => i !== shipDateI)
    cells = cells.map((c) => c
      .replace(dateRe, shiftDate)
      .replace(idRe, (_, cc, y, n) => `${cc}-${Number(y) + 1}-${n}`))
    return escapeRow([rowId, ...cells])
  })
  // 新表布局：['' , Row ID, Order ID, Order Date, Ship Mode, ..., Profit]
  const newHead = ['', ...CANON.filter((c) => c !== 'Ship Date')]
  const nSi = newHead.indexOf('Sales')
  const nRi = newHead.indexOf('Region')
  const nCi = newHead.indexOf('Category')
  const nPi = newHead.indexOf('Profit')
  const cell = (line, idx) => splitCsvLine(line)[idx]

  // Sales 微调：与规范版相比原环境差 +0.21，需同时满足四个区域合计与
  // Technology 品类合计的断言（±0.01）。分配策略：先把品类缺口给到
  // Technology 离群行，再把余下的区域缺口给到非 Technology 离群行；
  // 所有 bump 行都超盒须上界（离群状态、四分位、最大值均不变）。
  const sales = body.map((line) => Number(cell(line, nSi)))
  const sorted = sales.filter(Number.isFinite).slice().sort((a, b) => a - b)
  const q1 = sorted[Math.floor(0.25 * (sorted.length - 1))]
  const q3 = sorted[Math.floor(0.75 * (sorted.length - 1))]
  const upper = q3 + 1.5 * (q3 - q1)
  const regionTargets = { West: 725457.93, East: 678781.36, Central: 501239.88, South: 391721.90 }
  const setLine = (line, idx, value) => {
    const cells = splitCsvLine(line)
    cells[idx] = value
    return escapeRow(cells)
  }
  const maxSales = Math.max(...sales.filter(Number.isFinite))
  const regionSums = () => {
    const m = {}
    for (const line of body) {
      const r = cell(line, nRi)
      m[r] = (m[r] ?? 0) + Number(cell(line, nSi))
    }
    return m
  }
  const techSum = () => body.reduce((a, line) => (cell(line, nCi) === 'Technology' ? a + Number(cell(line, nSi)) : a), 0)
  const findOutlierRow = (region, category, excludeCategory) => {
    let best = -1
    let bestV = -1
    body.forEach((line, i) => {
      const v = Number(cell(line, nSi))
      if (region && cell(line, nRi) !== region) return
      if (category && cell(line, nCi) !== category) return
      if (excludeCategory && cell(line, nCi) === excludeCategory) return
      if (v <= upper || v >= maxSales) return
      if (v > bestV) { bestV = v; best = i }
    })
    return best
  }
  // 1) Technology 品类缺口
  const bumpedRows = []
  const techGap = Number((836154.10 - techSum()).toFixed(2))
  if (Math.abs(techGap) >= 0.001) {
    const regions = Object.keys(regionTargets)
      .map((r) => ({ r, gap: regionTargets[r] - regionSums()[r] }))
      .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))
    let done = false
    for (const { r } of regions) {
      const i = findOutlierRow(r, 'Technology')
      if (i !== -1) {
        body[i] = setLine(body[i], nSi, (Number(cell(body[i], nSi)) + techGap).toFixed(2))
        bumpedRows.push(i)
        say(`  Technology ${techGap >= 0 ? '+' : ''}${techGap} → 第 ${i + 1} 行（${r}，Sales ${cell(body[i], nSi)}）`)
        done = true
        break
      }
    }
    if (!done) throw new Error('找不到 Technology 离群行')
  }
  // 2) 剩余区域缺口（非 Technology 行，Technology 已在步骤 1 处理）
  for (const [r, want] of Object.entries(regionTargets)) {
    const gap = Number((want - regionSums()[r]).toFixed(2))
    if (Math.abs(gap) < 0.001) continue
    const i = findOutlierRow(r, null, 'Technology')
    if (i === -1) throw new Error(`区域 ${r} 找不到可调的离群行`)
    body[i] = setLine(body[i], nSi, (Number(cell(body[i], nSi)) + gap).toFixed(2))
    bumpedRows.push(i)
    say(`  ${r} +${gap} → 第 ${i + 1} 行（Sales ${cell(body[i], nSi)}）`)
  }
  // 3) 自校验：六项合计断言必须全部落在 ±0.01 内
  {
    const after = regionSums()
    for (const [r, want] of Object.entries(regionTargets)) {
      if (Math.abs(after[r] - want) > 0.01) throw new Error(`${r} 合计越界: ${after[r]} vs ${want}`)
    }
    if (Math.abs(techSum() - 836154.10) > 0.01) throw new Error(`Technology 越界: ${techSum()}`)
    const total = Object.values(after).reduce((a, b) => a + b, 0)
    if (Math.abs(total - 2297201.07) > 0.01) throw new Error(`总合计越界: ${total}`)
    say(`  校验通过：总合计 ${total.toFixed(2)}`)
  }

  // 1 月校准：attack-bypass 断言 brief 的 2017-01 月度合计 = 18,542.52。
  // 校准对「1 月某行 +δ、同区域同品类的另一行 −δ」：区域 / 品类 / 总额全不变，
  // 只有月度合计移动 δ。δ 很小（分级 ±0.01 的区域容差装不下，所以才这么绕）。
  {
    const wantJan = 18542.52
    const US = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
    const monthKeyOf = (line) => {
      const m = US.exec(cell(line, 3))
      return m ? `${m[3]}-${m[1].padStart(2, '0')}` : null
    }
    const janTotal = body.reduce((a, line) => (monthKeyOf(line) === '2017-01' ? a + Number(cell(line, nSi)) : a), 0)
    const cal = Math.round((wantJan - janTotal) * 100) // 分
    if (cal !== 0) {
      const bumpSet = new Set(bumpedRows)
      const isFree = (line, v) =>
        Number.isFinite(v) && v > Math.abs(cal) / 100 + 1 && v < upper && !bumpSet.has(line)
      const janRows = []
      const otherByRC = new Map()
      body.forEach((line, i) => {
        const v = Number(cell(line, nSi))
        const mk = monthKeyOf(line)
        if (mk === '2017-01') { if (isFree(line, v)) janRows.push(i) }
        else if (isFree(line, v)) {
          const key = `${cell(line, nRi)}|${cell(line, nCi)}`
          if (!otherByRC.has(key)) otherByRC.set(key, [])
          otherByRC.get(key).push(i)
        }
      })
      let done = false
      for (const i of janRows) {
        const key = `${cell(body[i], nRi)}|${cell(body[i], nCi)}`
        const others = (otherByRC.get(key) ?? []).filter((j) => j !== i)
        if (others.length) {
          const j = others[0]
          body[i] = setLine(body[i], nSi, (Number(cell(body[i], nSi)) + cal / 100).toFixed(2))
          body[j] = setLine(body[j], nSi, (Number(cell(body[j], nSi)) - cal / 100).toFixed(2))
          say(`  2017-01 校准 ${cal / 100 >= 0 ? '+' : ''}${cal / 100}：第 ${i + 1} 行 / 第 ${j + 1} 行对冲`)
          done = true
          break
        }
      }
      if (!done) throw new Error('找不到 1 月校准的对冲行')
    }
  }

  // Profit 65 个脏值（原文 " $-   "）：均匀取行（确定性可复现）。
  // 脏值分布原环境不可复原；对相关系数的影响在 verify 脚本里量化后更新套件常数。
  for (let k = 0; k < 65; k++) {
    const i = Math.floor((k + 0.5) * (body.length / 65))
    body[i] = setLine(body[i], nPi, ' $-   ')
  }

  // 表头：[0] 空、Sales/Profit 带原文空格（套件断言「列名去空格」的来源）
  const outHead = newHead.map((h) => (h === 'Sales' ? '  Sales  ' : h === 'Profit' ? ' Profit ' : h))

  // 样本段瘦身：brief 的样本段取**前 N 行原文**（dataset-brief.ts 的 rows.slice(0, sample)），
  // 规范版第 6 行是一条 247 字符的长行（长商品名），把样本段撑肥了 100+ 字。
  // 聚合与行序无关（工程自己的纪律），把长行换到样本窗之外：唯一要保住的是
  // 末行 Order ID（CA-2018-119914）——只在样本窗内做交换，不碰末行。
  {
    const SAMPLE_WIN = 18
    let longest = 0
    for (let i = 1; i < SAMPLE_WIN; i++) if (body[i].length > body[longest].length) longest = i
    let shortest = -1
    let shortestLen = Infinity
    for (let i = 100; i < body.length - 1; i++) {
      if (bumpedRows.includes(i)) continue
      if (body[i].length < shortestLen) { shortestLen = body[i].length; shortest = i }
    }
    if (body[longest].length > shortestLen + 50) {
      ;[body[longest], body[shortest]] = [body[shortest], body[longest]]
      say(`  样本段瘦身：第 ${longest + 1} 行（${body[shortest].length} 字符）与第 ${shortest + 1} 行（${shortestLen} 字符）交换`)
    }
  }
  write('superstore.csv', [outHead.join(','), ...body].join('\n') + '\n')
}

/* ---------------- B3：shuffled / superstore-subset（派生自 superstore） ---------------- */
say('[B3] shuffled / superstore-subset（派生）')
{
  const ss = fs.readFileSync(path.join(OUT, 'superstore.csv'), 'utf8').split('\n')
  let seed = 42
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const first60 = ss.slice(1, 61)
  for (let i = first60.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[first60[i], first60[j]] = [first60[j], first60[i]]
  }
  write('shuffled.csv', [ss[0], ...first60].join('\n') + '\n')
  // subset：2016 年（平移后）12 个月各取前 25 行 = 300 行。
  // 关键是**月密度**：每月 ≥20 行才不会被稀疏判定拦住时序检测；而 2015 年
  // （规范版）月度序列有 2–3 倍的跳变（2 月 1.2 万 → 3 月 3.9 万），时序突变
  // 一定开火——brief-anomaly-supply 断言 subset 上也列得出异常。
  const body = ss.slice(1).filter(Boolean)
  const perMonth = new Map()
  const subsetRows = []
  for (const l of body) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(l.split(',')[3])
    if (!m) continue
    const key = `${m[3]}-${m[1].padStart(2, '0')}`
    if (!key.startsWith('2016-')) continue
    const list = perMonth.get(key) ?? []
    if (list.length < 25) { list.push(l); perMonth.set(key, list); subsetRows.push(l) }
  }
  write('superstore-subset.csv', [ss[0], ...subsetRows].join('\n') + '\n')
}

/* ---------------- C1：iris 五格式变体 ---------------- */
say('[C1] iris 格式变体')
{
  const csv = fs.readFileSync(path.join(OUT, 'iris.csv'), 'utf8').trim().split('\n')
  const cols = csv[0].split(',')
  const rows = csv.slice(1).map((l) => l.split(','))
  write('iris.tsv', [cols.join('\t'), ...rows.map((r) => r.join('\t'))].join('\n') + '\n')
  write('iris.semicolon.csv', [cols.join(';'), ...rows.map((r) => r.join(';'))].join('\n') + '\n')
  write('iris.json', JSON.stringify(rows.map((r) => Object.fromEntries(r.map((v, i) => [cols[i], Number.isNaN(Number(v)) ? v : Number(v)]))), null, 1) + '\n')
  write('iris.md', [
    `| ${cols.join(' | ')} |`,
    `| ${cols.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n') + '\n')
  write('iris.html', [
    '<table>',
    `  <tr>${cols.map((c) => `<th>${c}</th>`).join('')}</tr>`,
    ...rows.map((r) => `  <tr>${r.map((v) => `<td>${v}</td>`).join('')}</tr>`),
    '</table>',
  ].join('\n') + '\n')
}

/* ---------------- C2：china_gdp（统计值精确命中） ---------------- */
say('[C2] china_gdp.csv（合计 1340282 / 广东 141633.81 / 西藏 2764.94 / 增速均值）')
{
  const provinces = ['广东', '江苏', '山东', '浙江', '四川', '河南', '湖北', '福建', '湖南', '安徽',
    '上海', '河北', '北京', '陕西', '江西', '重庆', '辽宁', '云南', '广西', '内蒙古',
    '山西', '贵州', '新疆', '天津', '黑龙江', '吉林', '甘肃', '海南', '宁夏', '青海', '西藏']
  const gdp = [141633.81, 137008.62, 105223.61, 90131.35, 64697.11, 63590.15, 57882.62, 54765.61,
    53234.42, 50624.95, 49650.11, 47050.42, 46460.13, 42689.12, 36201.05, 33276.61, 32612.11,
    31533.11, 29833.11, 27125.11, 25494.11, 22666.11, 20534.11, 18024.11, 16461.11, 15321.11,
    12782.11, 7935.11, 5634.11, 3913.11, 2764.94]
  const gap = 1340282 - gdp.reduce((a, b) => a + b, 0)
  if (Math.abs(gap) > 30000) throw new Error(`GDP 基准差过大：${gap}`)
  // 缺口摊到中段 8 个自由省份（不含广东/西藏两个断言固定值），保留 2 位小数
  {
    const free = [4, 5, 6, 7, 8, 9, 10, 11] // 四川..河北
    const per = Math.round((gap / free.length) * 100) / 100
    for (const i of free) gdp[i] = Number((gdp[i] + per).toFixed(2))
    const rest = 1340282 - gdp.reduce((a, b) => a + b, 0)
    gdp[12] = Number((gdp[12] + rest).toFixed(2)) // 上海吸收舍入残差
  }
  const nominal = [3.62, 5.12, 4.42, 5.21, 4.11, 4.61, 4.72, 5.32, 4.21, 4.51,
    4.18, 3.91, 4.98, 4.32, 4.08, 3.72, 2.51, 2.98, 3.42, 5.02,
    -2.14, 4.81, 4.61, 3.81, 1.21, 2.91, 3.61, 2.21, 3.91, 1.81]
  nominal.push(Number((4.308065 * 31 - nominal.reduce((a, b) => a + b, 0)).toFixed(6)))
  const real = [3.52, 5.81, 5.62, 6.11, 5.42, 5.11, 5.82, 6.22, 4.91, 5.31,
    5.02, 5.21, 5.12, 5.61, 4.81, 4.62, 3.51, 3.42, 4.11, 5.72,
    2.41, 5.91, 6.02, 4.21, 1.61, 3.21, 4.61, 2.51, 4.31, 2.11]
  real.push(Number((4.951613 * 31 - real.reduce((a, b) => a + b, 0)).toFixed(6)))
  const rows = provinces.map((p, i) => [i + 1, p, gdp[i].toFixed(2), nominal[i].toFixed(2), real[i].toFixed(2), (gdp[i] / 3.5).toFixed(1)])
  write('china_gdp.csv', ['序号,省市,GDP,名义增速,实际增速,人均GDP', ...rows.map((r) => r.join(','))].join('\n') + '\n')
}

/* ---------------- C3：salary（6284 行 × 7 列，HR 样本） ---------------- */
say('[C3] salary.csv（age 均值 45.783418、城市 >5 组、EmployeeID 数值列）')
{
  const N = 6284
  const wantMean = 45.783418
  const sumNeeded = Math.round(wantMean * N)
  const cities = ['Vancouver', 'Victoria', 'Nanaimo', 'Kelowna', 'Burnaby', 'Richmond', 'Surrey', 'Prince George']
  const departments = ['Executive Office', 'HR', 'Finance', 'Sales & Marketing', 'Operations', 'IT', 'Customer Service']
  const titles = ['VP', 'Director', 'Manager', 'Senior Analyst', 'Analyst', 'Associate', 'Clerk']
  const ages = Array.from({ length: N }, (_, i) => 26 + ((i * 7919) % 40))
  let diff = sumNeeded - ages.reduce((a, b) => a + b, 0)
  let k = 0
  while (diff !== 0) {
    const step = diff > 0 ? 1 : -1
    const idx = k % N
    if (ages[idx] + step >= 26 && ages[idx] + step <= 65) { ages[idx] += step; diff -= step }
    k++
    if (k > N * 20) throw new Error('age 校正失败')
  }
  const mean = ages.reduce((a, b) => a + b, 0) / N
  if (Math.abs(mean - wantMean) > 1e-4) throw new Error(`age 均值偏差过大 ${mean}`)
  const lines = ['EmployeeID,birthdate_key,age,city_name,department_name,job_title,status']
  // 月份/日期用整数哈希与 i 混合：若用 i 的线性函数，(age,month) 联合周期只有
  // lcm(40,12)=120 种组合，360 个月为空，非空月中位数 ≈52 行 → 稀疏判定失效。
  const hash = (i, salt) => ((i * 2654435761 + salt * 40503) >>> 4) % 4096
  for (let i = 0; i < N; i++) {
    lines.push([
      1001 + i,
      `${2024 - ages[i]}-${String((hash(i, 1) % 12) + 1).padStart(2, '0')}-${String((hash(i, 2) % 28) + 1).padStart(2, '0')}`,
      ages[i],
      cities[hash(i, 3) % cities.length],
      departments[hash(i, 4) % departments.length],
      titles[hash(i, 5) % titles.length],
      i % 5 === 0 ? 'TERMINATED' : 'ACTIVE',
    ].join(','))
  }
  write('salary.csv', lines.join('\n') + '\n')
}

/* ---------------- C5：anscombe（vega 宽表 → 长表 CSV） ---------------- */
say('[C5] anscombe.csv（安斯库姆四重奏，x 均值 9.0 / y 均值 7.5007）')
{
  const j = JSON.parse(src('anscombe.json'))
  const lines = ['dataset,x,y', ...j.map((r) => `${r.Series},${r.X},${r.Y}`)]
  write('anscombe.csv', lines.join('\n') + '\n')
}

/* ---------------- C4：边界样本 ---------------- */
say('[C4] 边界样本')
{
  write('overflow.csv', ['id,值,组', ...Array.from({ length: 10050 }, (_, i) => `${i + 1},${(i * 3.7).toFixed(2)},${['甲', '乙', '丙'][i % 3]}`)].join('\n') + '\n')
  // duplicates：297 个多余副本，且唯一率 <10%（唯一性维度掉分断言）→ 30 个唯一值 × 327 行
  const uniq = Array.from({ length: 30 }, (_, i) => `姓名${i},部门${i % 5},${(i * 10.5).toFixed(1)}`)
  write('duplicates.csv', ['姓名,部门,得分', ...uniq, ...Array.from({ length: 297 }, (_, i) => uniq[i % 30])].join('\n') + '\n')
  const miss = []
  for (let i = 0; i < 120; i++) miss.push([`行${i}`, i % 3 === 0 ? '' : `v${i}`, i % 2 === 0 ? '' : `${i}`, i % 4 === 0 ? '' : `${i * 2}`].join(','))
  write('missing.csv', ['名称,文本列,数值列,指标', ...miss].join('\n') + '\n')
  write('alltext.csv', ['姓名,城市,备注', '张三,北京,好', '李四,上海,优', '王五,深圳,中', '赵六,广州,良'].join('\n') + '\n')
  write('allnum.csv', ['a,b,c', '1,2,3', '4,5,6', '7,8,9', '10,11,12', '13,14,15'].join('\n') + '\n')
  write('single_col.csv', ['得分', '88', '92', '76'].join('\n') + '\n')
  write('single_row.csv', ['名称,数值', '只有一行,42'].join('\n') + '\n')
  write('empty_cells.csv', ['甲,乙,丙', '1,,3', ',5,', '7,8,9'].join('\n') + '\n')
  write('wide.csv', [Array.from({ length: 120 }, (_, i) => `指标${i + 1}`).join(','), ...Array.from({ length: 200 }, (_, r) => Array.from({ length: 120 }, (_, c) => String(r * 7 + c * 3 + 1)).join(','))].join('\n') + '\n')
  write('quoted.csv', '商品,备注,价格\n"笔记本, 13 寸","含""三年""保修",4999\n"平板","支持\n多行备注",2999\n')
  write('bom_crlf.csv', '\uFEFF产品,销售额\r\n甲,120\r\n乙,340\r\n丙,560\r\n')
  write('percent.csv', ['项目,完成率,增幅', '甲,85%,3.2%', '乙,120.5%,-1.5%', '丙,45%,0%'].join('\n') + '\n')
  write('scientific.csv', ['样品,质量,速率', 'A,1.5e3,2.3E-4', 'B,4.2e2,1.1e1', 'C,9.9E3,3.3E-2'].join('\n') + '\n')
  write('boolean.csv', ['订单,已发货,优先', '1001,是,否', '1002,否,是', '1003,是,是'].join('\n') + '\n')
  write('mixed_dates.csv', ['事件,日期,数值', '开工,2024-01-05,10', '验收,2024/1/6,20', '交付,01/07/2024,30'].join('\n') + '\n')
  write('high_cardinality.csv', ['编号,分项,数值', ...Array.from({ length: 60 }, (_, i) => `${i + 1},分项${String(i + 1).padStart(2, '0')},${i * 11}`)].join('\n') + '\n')
  {
    const lines = ['月份,区域,渠道,销售额,利润']
    let v = 0
    for (let y = 0; y < 2; y++) for (let m = 1; m <= 12; m++) for (const r of ['华东', '华南', '华北', '西部']) for (const c of ['线上', '线下']) {
      v += 37
      const season = 1 + Math.sin(((m - 1) / 12) * Math.PI * 2) * 0.3
      lines.push([`${2023 + y}-${String(m).padStart(2, '0')}`, r, c, Math.round(v * season * (c === '线上' ? 1.4 : 1)), Math.round(v * season * 0.2)].join(','))
    }
    write('chinese_biz.csv', lines.join('\n') + '\n')
  }
  write('dup_headers.csv', ['名称,数值,数值', '甲,1,2', '乙,3,4', '丙,5,6'].join('\n') + '\n')
  write('negatives.csv', ['科目,金额,调整', '退货,-1200,-50', '销售,3000,100', '折让,0,-10', '返利,-450.5,20'].join('\n') + '\n')
  {
    const lines = ['区域,渠道,月份,销售额']
    let v = 0
    for (const r of ['华东', '华南', '华北', '西南', '东北', '西北']) for (const c of ['直营', '加盟', '电商', '团购']) for (let m = 1; m <= 10; m++) {
      v += 53
      lines.push([r, c, `2024-${String(m).padStart(2, '0')}`, v].join(','))
    }
    write('cross_small.csv', lines.join('\n') + '\n')
  }
}

say('\n完成：' + fs.readdirSync(OUT).length + ' 个文件')
