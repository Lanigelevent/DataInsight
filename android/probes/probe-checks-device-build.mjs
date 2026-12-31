/* 自动拆分自 ci-probe.mjs：device-build 域的静态判据（19 条）。 */
export function createDeviceBuildChecks(env) {
  const { EVIDENCE_CASES, FP_CASES, FP_VERDICTS, GUARD_CASES, createRequire, existsSync, extractFnBody, join, mkdirSync, mkdtempSync, pathToFileURL, readFileSync, readdirSync, relative, rmSync, statSync, stripComments, tmpdir, writeFileSync } = env
  return [
  {
    id: 'device-guard',
    title: '设备回归判据（device-guard）：读不到≠空、只删本轮造的、目标身份先对齐、模型不许可就停',
    run: async (ctx) => {
      const src = ctx.read('device-guard.mjs')
      const bad = []
      /* 判据模块必须是**纯的**：一旦它 import 了 child_process/fs/net 或读 process.env，
       * 它就从"可以离线正反两试的尺子"退化成"必须接上设备才能验的动作"，
       * 而 CI 上没有设备（也没有用户的手机）——那时这些判据就永远只被真机跑过，
       * 等于没有闸门。所以这一条先看源码，再跑固定输入。 */
      for (const forbidden of ['node:child_process', 'node:fs', 'node:net', 'node:http', 'node:dgram', 'process.env']) {
        if (src.includes(forbidden)) bad.push(`device-guard 引进了副作用（${forbidden}）：这把尺子将无法离线正反两试`)
      }
      if (!src.includes("'parseSelectedAccess'")) bad.push('parseSelectedAccess 不在 JUDGMENTS 名册里 ⇒ 覆盖与纯度尺子看不见它')
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      /* A1 的词表对账**整臂退役**（批 CT-1-f）：它的前提是"Kotlin 有一个两档 slug 枚举、
       * device-guard 里那份是镜像"。运行面退役后只剩一条路，枚举与 prefs 开关都已真删 ⇒
       * 两处词表这件事不再存在，继续比就是拿空集合对空集合（C-023 / C-129 那一族的恒真）。
       * ✅ 取代者已落地（设备侧 D1）：那份两档词表与它的 prefs 解析器已从 device-guard 删除，
       * 模型闸改吃本机权威（files/studio/config.json + session.json，生产者 readLocalStudioAuthority），
       * 报告出来之后那一路对账**去掉了进程内豁免档**（收紧，不是放宽）。
       * 仍欠：device-check 第 [6]–[16] 步的引擎载体与 CV 逐格去向，归 T-DEVICE-INPROCESS-1。 */
      const ktPath = join(ctx.android, 'app/src/main/java/zcx/datainsight/platform/agent/AnalysisPaths.kt')
      const ktSrc = existsSync(ktPath) ? readFileSync(ktPath, 'utf8').replace(/\r\n/g, '\n') : ''
      if (!/const val IN_PROCESS_SLUG = "in-process"/.test(ktSrc)) {
        bad.push('本机那条路的 slug 常量不在场（AnalysisPaths.IN_PROCESS_SLUG）：诊断包 config 与设备侧镜像就没有权威出处了')
      }
      if (/enum class AnalysisPath\b/.test(ktSrc)) {
        bad.push('两档路径枚举又长回来了：运行面已退役，留一个选不到东西的开关就是死控件（本仓 2026-11-13 刚照出过同形的「重启引擎」）')
      }
      /* 批 CT-1-f / D2：驱动第 [8] 步那个 LOCAL_AGENT_ID 是 Kotlin 常量的**镜像**，
       * 两处都在定义就要对账（C-036）：逐字比，且两侧都要读到（读不到算红，不算"一致"）。 */
      const idKt = (/const val IN_PROCESS_AGENT_ID = "([^"]+)"/.exec(ktSrc) ?? [])[1]
      const dcSrc = stripComments(ctx.read('device-check.mjs'))
      const idDc = (/const LOCAL_AGENT_ID = '([^']+)'/.exec(dcSrc) ?? [])[1]
      if (!idKt || !idDc) {
        bad.push(`本机智能体 id 的镜像对账缺料（Kotlin=${idKt ?? '读不到'} · 驱动=${idDc ?? '读不到'}）：读不到不许折成"一致"`)
      } else if (idKt !== idDc) {
        bad.push(`本机智能体 id 两处不一致：Kotlin「${idKt}」vs 驱动「${idDc}」——追问归属与报告会话会对不上号`)
      }
      const reportSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessReports.kt'))
      const nameKt = (/const val AGENT_NAME = "([^"]+)"/.exec(reportSrc) ?? [])[1]
      const nameDc = (/const LOCAL_AGENT_NAME = '([^']+)'/.exec(dcSrc) ?? [])[1]
      if (!nameKt || !nameDc) {
        bad.push(`本机智能体名字的镜像对账缺料（Kotlin=${nameKt ?? '读不到'} · 驱动=${nameDc ?? '读不到'}）：读不到不许折成"一致"`)
      } else if (nameKt !== nameDc) {
        bad.push(`本机智能体名字两处不一致：Kotlin「${nameKt}」vs 驱动「${nameDc}」——界面声明与报告抬头会对不上号`)
      }
      for (const c of GUARD_CASES) {
        let got
        try {
          got = c.call(g)
        } catch (e) {
          bad.push(`${c.name}：判据函数自己抛错（${e.message}）`)
          continue
        }
        if (!c.expect(got)) bad.push(`${c.name} —— 期望「${c.why}」，实得 ${JSON.stringify(got).slice(0, 160)}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`${GUARD_CASES.length} 条固定输入全部落在期望分支（含五种"读不到"都不许冒充空清单）`],
      }
    },
  },
  {
    id: 'inprocess-device-debt',
    title: '进程内设备判据债：追问同源与报告行程就绪各有纯层判定（D-080/159）',
    run: async (ctx) => {
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const dc = stripComments(ctx.read('device-check.mjs'))
      const registry = stripComments(ctx.read('judgment-registry.mjs'))
      const bad = []
      const cases = [
        ['追问同源', g.judgeFollowupSameSource({ answerTag: '答案取自本仓事实账本', frame: '答案取自本仓事实账本；与那份报告同一套算法', previousCount: 0, currentCount: 1 }), true, 'same-source'],
        ['追问缺同源声明', g.judgeFollowupSameSource({ answerTag: '答案取自本仓事实账本', frame: '普通回答', previousCount: 0, currentCount: 1 }), false, 'different-source'],
        ['追问无答复帧', g.judgeFollowupSameSource({ answerTag: '', frame: '' }), false, 'unreadable'],
        ['追问只读到旧回答', g.judgeFollowupSameSource({ answerTag: '答案取自本仓事实账本', frame: '答案取自本仓事实账本；与那份报告同一套算法', previousCount: 1, currentCount: 1 }), false, 'stale-answer'],
        ['追问已到达但证据行计数不增（问题气泡下方取证）', g.judgeFollowupSameSource({ answerTag: '答案取自本仓事实账本', frame: '答案取自本仓事实账本；与那份报告同一套算法', previousCount: 1, currentCount: 1, arrived: true }), true, 'same-source'],
        ['报告行程齐', g.judgeInProcessRunReady({ chatEntered: true, settingsOpen: true, goalLocated: true, goalSent: true, startTapped: true }), true, 'ready'],
        ['报告没进聊天', g.judgeInProcessRunReady({ chatEntered: false, settingsOpen: true, goalLocated: true, goalSent: true, startTapped: true }), false, 'not-ready'],
        ['报告目标没定位', g.judgeInProcessRunReady({ chatEntered: true, settingsOpen: true, goalLocated: false, goalSent: false, startTapped: true }), false, 'not-ready'],
      ]
      for (const [name, got, ok, state] of cases) {
        if (got.ok !== ok || got.state !== state) bad.push(`${name} 落到 ${got.ok}/${got.state}，应为 ${ok}/${state}`)
      }
      for (const need of [
        'judgeFollowupSameSource({ answerTag, frame: xml, previousCount: answerMarksBefore, currentCount: answerMarksAfter, arrived: arrival.arrived })',
        'judgeInProcessRunReady({ chatEntered, settingsOpen, goalLocated: Boolean(goalBox), goalSent: typedGoal.sent, startTapped: Boolean(started) })',
      ]) if (!dc.includes(need)) bad.push(`device-check 没接 ${need}`)
      if (dc.includes('沿用设定：电商零售 · 数据快讯 · 详尽')) bad.push('D-080 仍找已退役 Node 引擎的旧文案')
      if (!registry.includes('追问答复与报告同一套事实算法')) bad.push('D-080 新标题未进台账')
      if (!dc.includes("findNodes(uiDump(), '收起设置', { exact: true })")) bad.push('D-159 不认新聊天默认展开态')
      if (!/const settingsOpen =[\s\S]*const startFrame = await reveal(?:Sweep)?\('开始分析'/.test(dc)) bad.push('D-159 设置态没在点开始分析前快照')
      if (!/function seedInProcessFixture\(\)/.test(dc) || !/if \(!emulatorMode \|\| !target\.dedicated\)/.test(dc)) bad.push('第 ⑰ 段前没有“仅专用 AVD 重建夹具”的守卫：空态清场后夹具消失会假绿/假红')
      if (!/const seeded = seedInProcessFixture\(\);/.test(dc) || !/skipGroup\('进程内那一段（专用夹具重建失败）'/.test(dc)) bad.push('第 ⑰ 段夹具重建失败没有整组按未跑宣布')
      if (!/const fixtureCleanup = cleanupInProcessFixture\(\);/.test(dc)) bad.push('第 ⑰ 段结束后没有清掉重建夹具：专用 AVD 会累积测试数据')
      if (!/if \(!runReady\.ok\) \{\s*skipGroup\('进程内报告段未起跑/.test(dc)) bad.push('D-159 未起跑仍走两态 record：旧报告抬头会造成假绿')
      if (!registry.includes('from: "追问沿用这轮分析设定"')) bad.push('D-080 改名未写 RENAMES')
      return { ok: bad.length === 0, detail: bad.length ? bad : ['10 条固定输入 + 三条接线 + D-080 改名迁移全部对上'] }
    },
  },
  {
    id: 'device-guard-wiring',
    title: '回归脚本真的接了判据：不取第一台、不删别人的数据、动手前先过身份闸',
    run: async (ctx) => {
      const dc = stripComments(ctx.read('device-check.mjs'))
      const rc = stripComments(ctx.read('emulator/run-check.mjs'))
      const le = stripComments(ctx.read('emulator/launch-emulator.mjs'))
      const reg = stripComments(ctx.read('judgment-registry.mjs'))
      /* 批 AD：这条 facet 也要用纯层尺子本身（`findLongUiWaitGaps`），不是只读文本——
       * 覆盖对不对是**算**出来的，数正则表达式数出来的那个数只描述行文。 */
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const bad = []
      if (!dc.includes("from './device-guard.mjs'")) bad.push('device-check 没接 device-guard（判据又写回动作行文里了）')
      for (const need of ['planCleanup({', 'verifyRemoval({', 'resolveTarget({', 'preflight({', 'assertModelIsolation({', 'bindCardButton({', 'selectFixtureCard(', 'stateSafety({', 'parseHistoryCount(', 'parseLatestArchivedReport(', 'parseArchivedReportJson(', 'judgeArchivedReportPurity(', 'judgeFollowupPurity(', 'parseSelectedAccess(', 'judgeCleanupScope({', 'sourceDisposition(', 'packageVerdictOf(', 'evidenceForApk(', 'realDeviceAdmission({', 'realWipeAdmission({', 'judgeBackupReceipt({', 'judgeRestoreByteEqual({', 'pickWipeAllowance({', 'normalizeForTyping(', 'filterApkFreshnessInputs(']) {
        if (!dc.includes(need)) bad.push(`device-check 里找不到 ${need}（那一步的安全判定消失了）`)
      }
      if (!dc.includes('readLatestArchivedReportRaw(') || !dc.includes('files/reports')) {
        bad.push('device-check 仍只从 prefs report.history 读归档：S-1 起归档在 files/reports/*.json，D-174 会判不出、D-162 会被 session.cache 误成全')
      }
      if (!dc.includes("record('最新归档正文不含过程性续写推理', archivedPurity.ok, archivedPurity.note)")) {
        bad.push('最新归档正文纯净度没有真实进账：预览层读到同一份不代表那份正文干净')
      }
      if (!dc.includes('readAccessSelectedFromFile') || !dc.includes("Buffer.from('access.selected').toString('hex')")) {
        bad.push('模型闸的选中来源仍只读 SharedPreferences：应用当前把 access.selected 落在 files/agent/prefs（2026-12-02 真机轮实测）')
      }
      if (!dc.includes('No such file') || !dc.includes('Permission denied')) {
        bad.push('模型闸读 FilePrefsStore 时不分辨 cat 的报错文本（会把错误串当选中来源）')
      }
      if (!/const selectedAccess = parseSelectedAccess\(selectedPrefs\.code === 0 \? selectedPrefs\.buf\.toString\('utf8'\) : '', accessSelectedFile\);/.test(dc)) {
        bad.push('模型闸没有把 FilePrefsStore 的 access.selected 交给解析器（Studio 会被误报成不使用 AI 模型）')
      }
      /* 2026-12-02 真机轮实测：帧读不到由谁生成时回退读归档，但归档是**新在前**。
       * 取末条会拿最旧那份对账（闸真模型 vs 旧规则档）⇒ 假矛盾提前收场；必须读第一条。 */
      if (!dc.includes('engineLine = `由谁生成：${hits[0][1]}`')) {
        bad.push('由谁生成归档回退没取最新一条（归档新在前，取末条读到最旧 ⇒ 假矛盾停手）')
      }
      /* 2026-12-02 真机轮：进程内 Studio 报告的由谁生成标签是「模型智能体 · auto」；
       * 2026-12-18 AVD：OpenAI 兼容报告是「真模型 · …」。两类认不出都会落进"支读不出"。 */
      if (!dc.includes('|模型智能体/') || !dc.includes('|真模型|')) {
        bad.push('由谁生成分支识别词缺「模型智能体」或「真模型」（对应报告会落进"支读不出"）')
      }
      /* 第 ⑫ 段的卡归属：钉**那一条绑定本身**。第 ⑰ 段也有一处同名调用（ipIdBind），
       * 只查"文件里出现过 selectFixtureCard(" 会被那一处顶替——变异实测就是"没有牙"。 */
      if (!/const idBind = selectFixtureCard\(findNodes\(xml, datasetId, \{ exact: true \}\), \{ datasetId \}\);/.test(dc)) {
        bad.push('第 ⑫ 段的卡归属绑定不在（编号核销被摘 ⇒ 回到只认标题）')
      }
      /* 2026-11-15（D5-T-419）：模型闸必须同时量"用户选中的是哪一枚"——
       * 许可只说明"可以花额度"，花不花看选中项。只传 status/allowModel 的写法会让
       * "选中不使用 AI 模型"的一轮被记成真模型（真机轮当场照出：闸说真模型、归档说不使用 AI 模型）。 */
      if (!/const selectedAccess = parseSelectedAccess\(/.test(dc)) {
        bad.push('驱动不再解析 access.selected（选中来源这一路又成了盲区）')
      }
      if (!/assertModelIsolation\(\{ status: studioProbe, allowModel, selected: selectedAccess \}\)/.test(dc)) {
        bad.push('模型闸没把"选中来源"交给断言（selected 缺失 ⇒ 选中不使用 AI 模型的一轮会被记成真模型）')
      }
      /* 批 CT-0a-D：权威换面之后"本机有几份"只能来自沙箱。这里钉两侧——
       *   正面：五个产品清单读点走 `sandboxInventory()`，两处删除走 `deleteSandboxDataset()`，
       *         而删除的口径必须是三件（上一批的 glob 顺带吃掉 .meta.json 却漏下 .csv，
       *         清完留下的正是"清单里看不见、界面上删不掉"那枚孤儿）；
       *   反面：同一批读点不许退回引擎清单——那份读数答的是临时副本，不是权威。
       * 批 CT-1-f 第六片：确认闸对照换到本机界面 + 沙箱之后，驱动里 `parseInventory(` 归零，
       * 所以钉的是**具体读点**，不是数出现次数：写死的计数一改就红，那是刹车不是判据。 */
      for (const need of [
        'const idsRaw = sandboxInventory()',
        'const inv = sandboxInventory()',
        'const baseline = sandboxInventory()',
        'const preWipe = sandboxInventory()',
        'const after = sandboxInventory()',
        'const del = deleteSandboxDataset(datasetId)',
        'const r = deleteSandboxDataset(id)',
        "['.json', '.csv', '.meta.json', '.source', '.source.name']",
        'foldLateFreezeReds()',
        'frameTitles: [...frameEvidenceTitles]',
        "'红的来历：收场回灌",

        '删完读不回目录',
      ]) if (!dc.includes(need)) bad.push(`产品清单/清场有一个读点没换到沙箱口径：${need}`)
      for (const back of [
        'const baseline = parseInventory(', 'const preWipe = parseInventory(', 'const after = parseInventory(',
        'const idsRaw = parseInventory(', 'const inv = parseInventory(',
      ]) if (dc.includes(back)) bad.push(`${back} 又回到引擎清单：那是临时副本，拿它当权威会得到一串归因错误的红绿`)
      if (!stripComments(ctx.read('device-guard.mjs')).includes('export function parseSandboxListing(')) {
        bad.push('device-guard 里没有 parseSandboxListing：清单换面又写成"动作里现编一份读数"，判据面就没人管孤儿与读不出那两档')
      }
      /* 批 BI（**D5-T-330**）：APK 新鲜度的"哪些文件算界面"只准住纯层一处。第二十一轮拦错就是因为
       * 驱动自己把 `app/src/**` 整个当输入（含 `src/test`），而打包权威表 `GROUPS` 说 test 不进包。
       * 这里钉两件事：调用点确实过纯层（上面那条 need 列表）、驱动里不许再留内联的 assets 排除。 */
      if (/path\.join\(ANDROID_DIR, 'app', 'src', 'main', 'assets'\)\)\s*walk\(p\)/.test(dc)) {
        bad.push('驱动里又出现内联的 assets 排除 ⇒ 排除规则两处权威（一处判、一处漏），纯层那份成了装饰；测试源码那一半正是上次漏掉的那一半')
      }
      /* EX-12 第 6 步：来源五态的去向由 device-guard 的**处置表**决定，脚本只按结果动手。
       * 判词一旦长在 `if (state === …)` 里，同一张表就有两份答案，而离线闸门喂五态喂的是表——
       * 改了行文，闸门还在测那条已经不存在的路径。（话术里的状态词不参与这条判定。） */
      for (const need of ['disp.unknown', 'disp.judged', 'disp.ok', 'disp.stop']) {
        if (!dc.includes(need)) bad.push(`device-check 没用到处置表的 ${need} 那一格（处置规则又长回脚本行文里了）`)
      }
      /* EX-11 第 4 步的取证接线：批 CT-1-f 之后**重启那一半整体退役**——设备内引擎进程不再存在，
       * 没有"重启引擎"这个动作，也就没有"旧进程还在 / 旧令牌没作废"这两件要取证的事。
       * 随之真删的四件：重启判定的调用点、probeWithToken（不重试的取证通道）、acceptState、
       * enginePidGone（旧引擎生死观察）。**清场那一半留着**，它取的是设备外观察值这条口径不变。
       * 纯函数本体与它的 9 条固定输入、3 支变异、5 条合成样本已于 2026-11-15 同批摘净
       * （T-ENGINE-PURE-ORPHAN-1），两份源文件里现读 0 处。 */
      /* 🔴 这一格也随载体退役（批 CT-1-f）：`pidof` 的唯一消费者是 appPid()（重启前后比宿主 pid），
       * `ps` 的唯一消费者是 enginePidGone()（旧引擎生死）——两者都已真删。
       * "设备外观察"这条口径本身没退：清场那一半仍由 verifyRemoval 删完重新列目录核对，
       * 它取的就是设备外的读数，不需要 pid。留一条钉着已删函数的断言只会恒红。 */
      /* 证据进账的标题必须是字面量。把标题塞进变量再从循环里喂，`record('…')` 与
       * `evidence('…')` 两种静态形状都抠不到它，那条判据就能不登记 ID 直接领工资。
       * 只查 evidence 不查 record：唯一的 `record(变量, …)` 就在 evidence 的定义体里，
       * 那是这条间接的落点本身，查它等于把自己的实现判成违规。
       * 批 AK 加了第二层转发（`recordSeen` / `recordGone` 内部按变量调 `evidence`），
       * 所以放的不再是"只许 evidence 一处"，而是**必须是标题转发者**，三条同时成立：
       * ① 它是 `function 名字(title, …)` 这个形状（第一个参数就叫 title）；
       * ② 它的**每个调用点**第一参数都是字面量（台账才数得到人——转发者自己泄标题是最坏的走法）；
       * ③ 它体内确实走三态判定并且看 `captureFailed()`（否则"转发"只是把两态 record 换个名字）。 */
      const forwarders = [...dc.matchAll(/^function (record[A-Za-z]+)\(title, ([^\)]*)\) \{/gm)].map((m) => m[1])
      const forwarderBody = (name) => {
        const def = dc.indexOf(`function ${name}(title,`)
        if (def < 0) return null
        const next = dc.indexOf('\nfunction ', def + 1)
        return dc.slice(def, next < 0 ? dc.length : next)
      }
      const insideForwarder = (index) => forwarders.some((name) => {
        const body = forwarderBody(name)
        if (!body) return false
        const def = dc.indexOf(body)
        return index > def && index < def + body.length
      })
      for (const m of dc.matchAll(/(?<!function )evidence\(\s*([^)'"]+)/g)) {
        if (!insideForwarder(m.index) && !/^evidence\(\s*'/.test(m[0])) {
          bad.push(`device-check 里出现 evidence(变量, …)（${m[1].trim().slice(0, 20)}…）：判据标题必须是调用点的字面量（台账才数得到人）`)
        }
      }
      for (const name of forwarders) {
        const calls = [...dc.matchAll(new RegExp(`(?<!function )\\b${name}\\(`, 'g'))]
        const nonLiteral = calls.filter((c) => dc.slice(c.index + name.length + 1, c.index + name.length + 2) !== "'")
        if (nonLiteral.length) bad.push(`${name} 有 ${nonLiteral.length} 个调用点的标题不是字面量：转发者只许"调用点带字面量、内部按变量转"这一种用法`)
        const body = forwarderBody(name) ?? ''
        if (!/judgePresence\(|judgeAbsence\(|coverList\(/.test(body) || !/captureFailed\(\)/.test(body)) {
          bad.push(`${name} 的体内不再走三态判定或不看 captureFailed()：那它只是把两态 record 改了个名字，帧观察又回到"没采到就是缺陷"`)
        }
      }
      if (forwarders.length < 2) bad.push(`标题转发者只剩 ${forwarders.length} 个（recordSeen / recordGone 两个都在才算接线）：界面帧判据的出口又被拆回一地`)
      /* 批 AK：转发者**用起来**了才算收口。只钉"包装在场且被调用"这一件事——
       * 哪一条判据走哪个入口由 `judgeFrameEvidence`（在 frame-geometry 那一步）按取数来历判，
       * 这里不数文案，免得下一次改一句话就红一片。 */
      const seenCalls = (dc.match(/(?<!function )recordSeen\(\s*'/g) ?? []).length
      const goneCalls = (dc.match(/(?<!function )recordGone\(\s*'/g) ?? []).length
      if (seenCalls === 0) bad.push('recordSeen 一个调用点都没有：包装只是躺在文件里，界面帧判据没接上')
      if (goneCalls === 0) bad.push('recordGone 一个调用点都没有：那一面"该不在场"的判据还在用 judgePresence（读到就返回通过 ⇒ 冻住的一帧能把"不在"写成通过）')
      /* 缺席那一面不许有人拿 `judgePresence` 顶替：写法上是 `found: !X.includes(` / `found: X.length === 0`。 */
      const absenceInPresence = [...dc.matchAll(/judgePresence\(\s*\{[\s\S]{0,160}?found:\s*(?:!\s*[\w$]\w*\.includes|[\w$]\w*\.length\s*===\s*0)/g)]
      if (absenceInPresence.length) {
        bad.push(`${absenceInPresence.length} 处把"该不在场"的判据塞进 judgePresence：它在 found 为真时先返回通过、不看采集状态 ⇒ 冻结的一帧能把"没采到"写成通过（要走 recordGone / judgeAbsence）`)
      }
      /* 抽取器不许把注释里的例子当成调用点：本步第一版就红在「台账外的判据标题「…」」上，
       * 那是注释里举的一个 record('…') 例子。反向也要成立：被注释掉的调用点不该再算数。 */
      const REG = await import(pathToFileURL(join(ctx.android, 'judgment-registry.mjs')).href)
      const commentProbe = REG.extractJudgmentTitles("// record('这是一条注释里的假判据')\nrecord('真判据')")
      if (commentProbe.recordTitles.length !== 1 || commentProbe.recordTitles[0] !== '真判据') {
        bad.push(`extractJudgmentTitles 没剥注释：注释里的例子会被当成调用点（实得 ${JSON.stringify(commentProbe.recordTitles)}）`)
      }
      const evidenceProbe = REG.extractJudgmentTitles("evidence('走 evidence 的判据', item)")
      if (!evidenceProbe.recordTitles.includes('走 evidence 的判据')) {
        bad.push('extractJudgmentTitles 不认 evidence(字面标题, …)：各自成像的新判据会被误报成"登记了却没有调用点"')
      }
      /* 批 AC：留证七格的标题走 `shotRecord('标题', 图名)`——同一个进账形状问题，认漏一种就是
       * 七条"登记了却没人跑"的假红（与上面那条 evidence 同族，也同一条规矩：标题必须是字面量）。 */
      const shotProbe = REG.extractJudgmentTitles("shotRecord('走 shotRecord 的留证判据', 'home')")
      if (!shotProbe.recordTitles.includes('走 shotRecord 的留证判据')) {
        bad.push('extractJudgmentTitles 不认 shotRecord(字面标题, 图名)：七格留证截图会被误报成"登记了却没有调用点"')
      }
      /* 批 AK 的第四、五种进账形状：`recordSeen('标题', 读到没有, 备注)` / `recordGone('标题', 真不见了吗, 备注)`。
       * 这一步把 34 条界面帧判据并进这两个入口，台账要是认不出它们，一次性变成 34 条
       * "登记了却没有调用点"的假红——同一条规矩（认漏一种形状 = 集体假红）第四次生效。 */
      const akProbe = REG.extractJudgmentTitles("recordSeen('走 recordSeen 的判据', true, 'n')\nrecordGone('走 recordGone 的判据', true, 'n')")
      for (const t of ['走 recordSeen 的判据', '走 recordGone 的判据']) {
        if (!akProbe.recordTitles.includes(t)) {
          bad.push(`extractJudgmentTitles 不认 ${t.replace('走 ', 'record…(字面标题, …) 里的 ')}：界面帧判据改走包装后被误报成"登记了却没有调用点"`)
        }
      }
      /* 三处旧缺陷的形态必须**不在场**，而不是"改了新写法就行"：
       *   ① 计数相等当删干净；② 点第一颗同名按钮；③ 没许可就清场。 */
      if (dc.includes('cleared.length === existingIds.length')) {
        bad.push('清空判据退回"计数相等"（删错一份 + 漏删一份能同时对上）')
      }
      if (/tapNode\(xml, '交给智能体分析'/.test(dc)) {
        bad.push('数据集页退回"点第一颗交给智能体分析"（点到的可能不是本轮夹具）')
      }
      if (!/allowWipe: \(allowWipe && wipeGate\.proceed\)( \|\| realWipe\.admitted)?,/.test(dc)) {
        bad.push('--allow-wipe 不再经过清场闸（专用登记 + qemu 自证这条链断了；批 X 之后真机那一支另成一道闸，两道都不许多余）')
      }
      /* 批 CT-1-f 第六片：这一格随载体退役。`params: { limit: 50 }` 是**引擎那条列目录能力**的分页参数
       * （缺省 20 ⇒ 不显式给就只拿到半份，所以当年要有这条锁）。本机权威读的是目录
       * （`ls files/datasets`，一次读全、没有分页截断）⇒ 这条正面锁没有对象了。
       * "清单必须读全"这件事现在由上面那条 `sandboxInventory()` 调用点 + `parseSandboxListing` 在场守着，
       * 那把尺有四档（读不出 / 目录没建 / 有孤儿 / 空库），拿不到正面读数就是红而不是恒绿。
       * 顺带记一笔：这条锁被摘时现读**没有一支变异指着它**——摘一条锁要说清它量的是谁，
       * 而不只是把它删掉（口径见 memory「锚点有效 ≠ 靶尺存在」的反向那一面）。 */
      /* 写进 app 私有目录的两条命令必须是**一整串**（引号由宿主掌握）。拆成数组形式
       * `['sh','-c',命令]` 时，adb 会把 shell 之后的参数用空格拼成一条命令交给设备侧 shell 重新解析，
       * 本地这层引号在拼接中丢掉 ⇒ `> 文件` 的重定向落在设备 shell 自己的 cwd（`/`）上：
       * `run-as` 换的是 uid，不是调用方的重定向。2026-10-31 专用模拟器首跑抓到这条实况——
       * prefs 还原一次都没生效过（设备回 `can't create shared_prefs/…: No such file or directory`），
       * 而那条判据只比字节长度，还报"51986 字节对得上"。
       * 同一条链的下一环：还原不能只验"一样长"——长度相同、内容不同是写得出来的，
       * 所以设备侧 sha256 与本地备份逐字比那一格也要在场（D-121）。 */
      if (/'sh',\s*'-c'/.test(dc + rc)) {
        bad.push("device-check / run-check 里出现 ['sh','-c',命令] 的数组形式：adb 拼串后本地引号丢失，重定向落在设备 shell 的 cwd（写不进私有目录）")
      }
      for (const need of [`sh -c 'mkdir -p shared_prefs'`, `sh -c 'cat > shared_prefs/`]) {
        if (!dc.includes(need)) bad.push(`prefs 还原不再走整串 ${need}（2026-10-31 踩空的正是这条写入路径，别改回数组形式）`)
      }
      if (!dc.includes('sha256sum shared_prefs/datainsight.ui.xml')) {
        bad.push('还原后不再逐字节对哈希（只比长度：一样长≠回到了备份那一份）')
      }
      /* 高危删除的第二道（D5-T-197 三级风险确认）：脚本自己删数据时也要**亲手再写一遍编号**。
       * 2026-10-31 模拟器首跑抓到一处协议落地时漏改的收场调用（D-085 红在「缺少必填参数：confirmId」）
       * ——后果不是判据难看，是每跑一轮就在机器上留一份样本。故意不带确认标记的那次对照探测
       * （D-116 的形状）里没有 `confirm` 字样，落在下面这条规则之外，正是它该有的形状。 */
      for (const [src, label] of [[dc, 'device-check'], [rc, 'run-check']]) {
        for (const m of src.matchAll(/method: 'insight_delete_dataset',\s*params: \{([^}]*)\}/g)) {
          if (m[1].includes('confirm') && !m[1].includes('confirmId')) {
            bad.push(`${label} 里有一处 insight_delete_dataset 带了 confirm 却没带 confirmId：高危第二道没走，引擎拒收、样本留在机上`)
          }
        }
      }
      if (rc.includes('firstEmulator')) bad.push('run-check 还留着"取第一台在线模拟器"（配置与设备可能对不上台）')
      if (!rc.includes('resolveTarget({')) bad.push('run-check 没有目标身份核验就装机推数据')
      if (!rc.includes('dedicated-avds.json')) bad.push('run-check 不读专用登记簿（破坏性动作失去许可来源）')
      if (!rc.includes('!dedicated')) bad.push('推样本前不判这台机器是不是专用机（会覆盖别人的真实数据）')
      /* 批 CT-1-f 现读（2026-11-13 两轮白跑的成因）：默认端口不许写死成 5554——
       * 本机常驻别人的模拟器占着 5554，登记过的专用 AVD 可能在别的端口 ⇒ 不带 `--port` 的那一轮
       * 在身份闸前停手（闸是对的：零写入、零装机），整轮作废。取法必须是"现读专用机在线端口"，
       * 一台都不在线才回落 5554 让 launcher 去启那台。 */
      if (!rc.includes('dedicatedPort()')) bad.push('run-check 的默认端口不再现读专用机在线端口（写死回 5554 就又白跑一轮）')
      if (/argValue\('--port',\s*'5554'\)/.test(rc)) bad.push("run-check 仍把 '5554' 当缺省值：默认值这条路径没走登记簿现读")
      /* 必须是"取第一台"的那个**单数**函数不在场。用 includes('function onlineEmulator')
       * 会被新加的 onlineEmulators()（只列清单、不挑目标）前缀误伤 ⇒ 假红。 */
      if (/function onlineEmulator\(/.test(le)) bad.push('launcher 还在用"第一台在线模拟器"当目标')
      if (!le.includes('onlineEmulators()')) bad.push('launcher 不再列出所有在线模拟器（多台同跑时无从发现"另一台"）')
      /* 闸必须排在**第一处写盘**之前。锚点只能取调用点：`function ensureAvd()` 的定义
       * 行本身就含 `ensureAvd()`，用 indexOf 会把"定义"当成"写盘动作"，
       * 于是顺序判定必假红（第一版就红在这里）。行首缩进 = 调用点。 */
      const gateCall = /^[ \t]+[^\n]*= preflightIdentity\(\);/m.exec(le)
      const writeCall = /^[ \t]+ensureAvd\(\);/m.exec(le)
      if (!gateCall) bad.push('launcher 不再问身份闸（preflightIdentity() 的调用点消失了）')
      if (!writeCall) bad.push('launcher 找不到 ensureAvd() 的调用点（无法判定闸是否先于写盘）')
      else if (gateCall && gateCall.index > writeCall.index) {
        bad.push(`launcher 的身份闸没排在第一处写盘之前（闸 ${gateCall.index} / 写盘 ${writeCall.index}：不合格也会先改 config.ini）`)
      }
      if (!le.includes('avdNameOf(serial)')) bad.push('开机后没再核一次 AVD 身份（设备写动作可能下发到另一台）')
      /* 批 X（T-REALWIPE-1）：真机清场这套能力接进脚本之后，四件事必须**静态**可见——
       * 它一旦断开，设备上少的是用户的表，而 CI 上没有设备来发现这件事。 */
      /* ① 轮前数据集备份必须在第 ⑦ 步、首次导入之前完成；第 ⑯ 步只复用这份回执。
       *    晚期备份会漏掉容量淘汰的轮前数据，而"过滤后的清单"仍可能自证 complete。 */
      const backupCall = /^[ \t]+datasetBackup = backupDatasets\(beforeIds\);/m.exec(dc)
      const firstWrite = /const REGRESSION_FIXTURE =/.exec(dc)
      const admitCall = /^[ \t]+const admission = realWipeAdmission\(\{/m.exec(dc)
      if (!backupCall) bad.push('第 ⑦ 步不再做轮前数据集备份：晚期备份可能缺件却仍报 complete')
      else if (firstWrite && backupCall.index > firstWrite.index) bad.push('轮前数据集备份排到首次导入之后：容量淘汰会让备份缺件')
      if (!/const backup = datasetBackup \?\?/.test(dc)) bad.push('第 ⑯ 步不再复用第 ⑦ 步备份：测试写入后的清单会取代轮前基线')
      if (!admitCall) bad.push('device-check 不再问五件闸（realWipeAdmission() 的调用点消失了）')
      else if (backupCall && backupCall.index > admitCall.index) {
        bad.push(`备份没排在许可之前（备份 ${backupCall.index} / 许可 ${admitCall.index}）：先判许可，那一问只能答"还没备份"`)
      }
      if (!/const missingBaselineIds = baselineIds\.filter/.test(dc)) bad.push('备份不再逐枚核对轮前 baseline ID：被淘汰的轮前数据会从 listed 里消失并伪装成完整回执')
      else if (!/missingBaselineIds\.length\) receipt =/.test(dc)) bad.push('备份缺轮前基线时不再 fail-closed：清场会在无法还原用户数据时继续')
      if (!/if \(!inv\.readable \|\| !Array\.isArray\(baselineIds\)\)/.test(dc)) bad.push('清场备份在轮前数据集基线缺失时不再 fail-closed：读不出备份范围也会继续清场')
      /* ② 还原必须在**每条退出路径**上：按"在 finishEarly 函数体里"判，不是数出现次数——
       *    两处都写在正常路径上也能凑够两次，而提前收场那条恰恰是没做的那条（2026-11-01 静音
       *    那一格就是这么漏的，见本文件 205 行那段）。 */
      const earlyBody = /function finishEarly\(stopReason\) \{([\s\S]*?)\n\}/.exec(dc)
      if (!earlyBody) bad.push('找不到 finishEarly 的函数体（无法判定提前收场这条路径还做不做还原）')
      else if (!/restoreDatasets\(\)/.test(earlyBody[1])) {
        bad.push('finishEarly 不再还原数据集：清过场而提前收场 ⇒ 用户的表留在"已删"状态走了，台账上还看不出来')
      } else if (!/restoreUiState\(\)/.test(earlyBody[1])) {
        bad.push('finishEarly 不再还原 prefs：报告产出后提前退出会留下本轮归档，历史满时还会挤掉用户旧条目')
      }
      if (!/^let uiRestoreState = null/m.test(dc)) bad.push('uiRestoreState 不在 finishEarly 之前以 let 置空：提前退出读取备份状态会踩 TDZ')
      if (!/function restoreUiState\(\)/.test(dc)) bad.push('正常/提前退出不再共用 prefs finalizer：两条路径会各自漂移')
      if (!/uiRestoreState = uiBackupOk \?/.test(dc)) bad.push('prefs 备份完成后没有保存可复用状态：正常/提前退出无法共用同一 finalizer')
      /* 批 AI：同一条路径也得**说话**——来源凭据与"外部动线未接线"那句宣告过去只长在正常收场段，
       * 走 finishEarly 的轮次（短轮、包过期、模型闸拒）整轮日志里查不到"装的哪枚包"。
       * 第十轮就是这么露出来的：我为批 AH 加的 `matchedBy` 那一栏当时根本没打印。 */
      if (earlyBody && !/printRoundNotices\([A-Za-z_$][\w$]*(?:,\s*\{[^)]*\})?\);/.test(earlyBody[1])) {
        bad.push('finishEarly 不再打印来源与宣告：提前收场的轮次日志里查不到"装的哪枚包、证据怎么配上的、哪条动线没接"')
      }
      /* 批 AP：往 `/sdcard/Download/` 推的那枚 OCR 夹具也是**改过的外部状态**——
       * "改了外部状态就要在每条退出路径上还原"这一条对本仓不例外（静音与数据集都守了，
       * 新加的第三样如果只在正常收场还原，提前收场那一轮就把垃圾留在测试机上，
       * 而且下一轮"最近"里同时躺着两枚同名条目，读数会开始互相顶包）。 */
      if (earlyBody && !/removeSafFixture\(\)/.test(earlyBody[1])) {
        bad.push('finishEarly 不再还原本轮推上去的夹具：提前收场的轮次会把外部状态留在测试机上（每条退出路径都要还原）')
      }
      const noticeCalls = (dc.match(/^\s*printRoundNotices\([A-Za-z_$][\w$]*(?:,\s*\{[^)]*\})?\);$/gm) ?? []).length
      if (noticeCalls !== 2) bad.push(`printRoundNotices 的调用点应有 2 处（正常收场 + 提前收场），现 ${noticeCalls} 处：少一处就有一条路径看不见这两行`)
      const sourcePrints = (dc.match(/console\.log\(`?\s*\[来源\]/g) ?? []).length
      if (sourcePrints > 1) bad.push(`[来源] 那行有 ${sourcePrints} 处 console.log（同一份凭据两处打印迟早各说各话——批 W-2 的抬头就是这一形）`)
      /* 批 AI 的坑要钉在声明位置上：`sourceEvidence` 必须先以 `let` 置空、之后才赋值，
       * 否则第 ①② 步的 finishEarly 一读它就踩暂时性死区（第七轮 `wakeGuard` 同一形，那次整轮当场停）。 */
      if (!/^let sourceEvidence = null/m.test(dc)) bad.push('sourceEvidence 不再在 finishEarly 之前以 let 声明：提前收场路径读它会踩 TDZ（第七轮 wakeGuard 就是这么崩的）')
      if (!/const restored = restoreDatasets\(\);/.test(dc)) bad.push('正常收场那条路径不再还原数据集')
      if (!/const rows = inv\.rows;/.test(dc)) bad.push('轮前备份没有收全当时既有文件：非 ds_ 文件会被漏备份并在收场当新增件删除')
      if (!/const sessionBaselineReading = sessionInventory\(\);[\s\S]*?sessionBaseline = sessionBaselineReading;/.test(dc)) bad.push('第 ⑦ 步不再建立轮前会话基线：收场无法区分用户会话与本轮新建会话')
      if (earlyBody && !/cleanupNewSessions\(\)/.test(earlyBody[1])) bad.push('finishEarly 不再清理本轮新建会话：提前收场会把测试会话留在用户机上')
      if (!/const sessionsRestore = cleanupNewSessions\(\);/.test(dc)) bad.push('正常收场不再清理本轮新建会话')
      if (earlyBody && !/cleanupExports\(\)/.test(earlyBody[1])) bad.push('finishEarly 不再清理本轮导出包：第 ⑭ 步导出后提前退出会把回归包留在用户机上')
      if (!/const exportsRestore = cleanupExports\(\);/.test(dc)) bad.push('正常收场不再清理本轮导出包')
      const step17 = /console\.log\('\\n\[17\/17\]/.exec(dc)
      if (!step17) bad.push('找不到第 ⑰ 步段首：无法证明会话/prefs/导出清理覆盖该段全部写入')
      else for (const [needle, label] of [
        ['const restored = restoreDatasets();', '数据集还原'],
        ['const uiRestore = restoreUiState();', 'prefs 还原'],
        ['const sessionsRestore = cleanupNewSessions();', '会话清理'],
        ['const exportsRestore = cleanupExports();', '导出包清理'],
      ]) {
        const at = dc.indexOf(needle)
        if (at < 0 || at < step17.index) bad.push(`${label}仍排在第 ⑰ 步之前：该段随后产生的报告/追问/诊断包不会被本轮 finalizer 覆盖`)
      }
      const restoreBody = /function restoreDatasets\(\) \{([\s\S]*?)\n\}/.exec(dc)
      if (!restoreBody) bad.push('找不到 restoreDatasets 函数体：空库还原与新增件清理无法核对')
      else if (/if \(rows\.length === 0\)\s*return/.test(restoreBody[1])) bad.push('空库还原提前返回：轮前零数据时，本轮新建的数据集不会被清理')
      else if (!/const scanExtras = \(\) =>/.test(restoreBody[1]) || !/if \(!absent\) readable = false;/.test(restoreBody[1])) bad.push('还原后读不回目录不再 fail-closed：读不出会被当成没有新增件')
      else if (!/const afterExtras = scanExtras\(\);/.test(restoreBody[1]) || !/leftExtras\.length === 0/.test(restoreBody[1])) bad.push('新增件删除后没有重读目录：rm 退出码不能证明文件真的消失')
      else if (!/const extrasOk = beforeExtras\.readable && afterExtras\.readable && leftExtras\.length === 0/.test(restoreBody[1])) bad.push('新增件清理结果没有独立保留：停机重写会把删除失败洗成逐字节通过')
      else if (!/verdict\.state === 'invalid' && extrasOk/.test(restoreBody[1])) bad.push('停机重写不再受 extrasOk 约束：空库或删除失败会被第二次字节核对洗绿')
      else if (!/readable: dev\.code === 0 && st\.code === 0/.test(restoreBody[1])) bad.push('单文件读取失败没有保留 readable=false：空哈希会被折成字节不同的 invalid，gap 分支到不了')
      else if (!restoreBody[1].includes("adb(['push', local, tmp]") || !restoreBody[1].includes("adb(['shell', 'run-as', PACKAGE, 'cp', tmp, r.rel]")) bad.push('数据集还原退回 adb shell stdin：二进制 DOCX 会被截断，D-132 的逐字节还原名存实亡')
      const sessionForwards = (dc.match(/本轮新建会话按轮前基线清理（不删轮前已有会话）/g) ?? []).length
      if (sessionForwards !== 5) bad.push(`D-170 的标题字面量在驱动里有 ${sessionForwards} 处（要 5 处：正常/提前各 record + 三种 no-basis 宣布）`)
      if (!/if \(sessionsRestore\.state === 'gap' \|\| sessionsRestore\.state === 'no-basis'\)/.test(dc)) bad.push('正常会话清理的 gap/no-basis 被两态 record 折成产品失败')
      if (earlyBody && !/if \(sessions\.state === 'gap' \|\| sessions\.state === 'no-basis'\)/.test(earlyBody[1])) bad.push('提前会话清理的 gap/no-basis 被两态 record 折成产品失败')
      if ((dc.match(/if \(restored\.state === 'gap'\)/g) ?? []).length !== 1 || (dc.match(/if \(datasets\.state === 'gap'\)/g) ?? []).length !== 1) bad.push('数据集还原的 gap 没有在正常/提前两条路径分别按 no-basis 宣布')
      if ((dc.match(/if \(uiRestore\.state === 'gap'\)/g) ?? []).length !== 1 || (dc.match(/if \(uiEarly\.state === 'gap'\)/g) ?? []).length !== 1) bad.push('prefs 还原的 gap 没有在正常/提前两条路径分别按 no-basis 宣布')
      if ((dc.match(/if \(exportsRestore\.state === 'gap'\)/g) ?? []).length !== 1 || (dc.match(/if \(exportsEarly\.state === 'gap'\)/g) ?? []).length !== 1) bad.push('导出包清理的 gap 没有在正常/提前两条路径分别按 no-basis 宣布')
      if (!/id: "D-170", step: 16, title: "本轮新建会话按轮前基线清理（不删轮前已有会话）"/.test(reg)) bad.push('D-170 没登记进台账：会话清理这条新增判据会落成台账外')
      const sessionSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/session/SessionRepository.kt'))
      const diagSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/DiagnosticsBundle.kt'))
      if (!/const SESSION_MAX = 50;/.test(dc) || !/const val DEFAULT_MAX = 50/.test(sessionSrc)) bad.push('会话容量镜像与 SessionRepository.DEFAULT_MAX 分家：预留容量可能挡住错误的上限')
      if (!/const SESSION_RESERVE = 3;/.test(dc)) bad.push('会话预留容量不再显式声明：报告/追问/空态三次新建会话可能把轮前会话挤掉')
      if (!/const sessionCapacityOk = sessionBaseline\.safe && sessionBaseline\.ids\.length <= SESSION_MAX - SESSION_RESERVE;/.test(dc)) bad.push('会话容量不足时不再 fail-closed：轮前会话被淘汰后 D-170 仍可能假 clean')
      if (!/const artifactSafetyOk = uiSafety\.canRunArtifactProducingChecks && sessionCapacityOk;/.test(dc) || !/if \(!artifactSafetyOk\)/.test(dc)) bad.push('会话容量闸没有接进报告产出前置：离线判据在场但真树仍会产报告')
      if (!/record\('本轮产报告不会挤掉用户会话（容量不足时零产出）', true/.test(dc)) bad.push('D-171 没有登记调用点：会话容量安全没有自己的台账读数')
      if (!/id: "D-171", step: 9, title: "本轮产报告不会挤掉用户会话（容量不足时零产出）"/.test(reg)) bad.push('D-171 没登记进台账')
      if (!/const EXPORT_MAX = 10;/.test(dc) || !/const val MAX_BUNDLES = 10/.test(diagSrc)) bad.push('导出保留上限镜像与 DiagnosticsBundle.MAX_BUNDLES 分家：满 10 份时继续导出会淘汰用户包')
      if (!dc.includes("if (absent) return { safe: true, names: [], bundles: [], note: 'files/export 不存在")) bad.push('导出目录不存在不再按空基线结：全新安装会被误当成读取失败')
      if (!dc.includes('return { safe: false, names: [], bundles: [], note: `files/export 读不回')) bad.push('导出清单真实读取失败不再 fail-closed：用户既有包会被当新增包删除')
      if (!/const canExportDiagnostics = \(\) =>/.test(dc) || !/now\.bundles\.length >= EXPORT_MAX/.test(dc)) bad.push('导出前没有基线/容量双闸：读不回或满 10 份时仍会导出')
      if (!/const missingBaseline = exportsBaseline\.names\.filter/.test(dc)) bad.push('导出清理不再保护轮前全部既有文件名：保留策略淘汰的旧包不会被发现')
      if (!/const unowned = after\.bundles\.filter/.test(dc) || !/createdExportNames\.has\(n\)/.test(dc)) bad.push('导出清理又回到目录差集：并发新建的用户诊断包会被误删')
      if (!/function registerCreatedExport\(name\)/.test(dc) || !/exportsBaseline\.names\.includes\(value\)/.test(dc)) bad.push('回执包名登记不再排除轮前基线：旧回执会被当本轮包')
      if (!/const created = \[\.\.\.createdExportNames\]\.filter\(\(n\) => !exportsBaseline\.names\.includes\(n\)\);/.test(dc)) bad.push('清理端没有再次排除轮前基线名：登记误判仍会删除用户旧包')
      if (!/const recheck = listExports\(\);/.test(dc)) bad.push('导出包删除后没有重读：rm 退出码冒充文件已消失')
      /* ③ 外部许可只能来自真闸：planCleanup 收到的那份必须是**从 admission 结论折出来的**。
       *    写死一个 {proceed:true} 等于在五件闸背后开一扇没人看的门——而它看起来还在"过闸"。 */
      if (!/externalAdmission: realWipe\.admitted \? \{ proceed: true/.test(dc)) {
        bad.push('planCleanup 的 externalAdmission 不再由 realWipe.admitted 折出：真机那条许可接不进清场计划（能力只剩拒绝那一半）')
      }
      if (/externalAdmission: \{ proceed: true/.test(dc)) bad.push('externalAdmission 被写死成恒过：五件闸在脚本里被绕开了')
      /* 批 AA（用户 2026-11-02 授权扩到 prefs）：真机回写 prefs 这一路必须**由五件闸折出**，
       * 而且备份回执要按**逐字节**判——`verifyBackup()` 至今比的是字节数，长度相同内容不同那种
       * 备份恰好从它底下走过去（D-121 当年立的正是这条）。 */
      if (!/const canRestoreUi = uiBackupOk && \(target\.dedicated === true \|\| prefsAdmission\.proceed === true\);/.test(dc)) {
        bad.push('真机回写 prefs 的许可不再由 prefsAdmission 折出：要么退回"恒不回写"（能力名存实亡），要么变成恒过（绕开五件闸）')
      }
      if (!/deviceHashes: \[\[prefsName, prefsDeviceHash\]\],/.test(dc)) {
        bad.push('prefs 备份回执不再带设备侧哈希：逐字节这一格没被核对过，只剩比长度')
      }
      if (!/record\('真机上回写 prefs 走的是有凭据的许可/.test(dc)) bad.push('许可本身不进台账：D-135 空转，"没还原"与"按许可不该还原"同形')
      if (!/skipGroup\('真机 prefs 回写那一格/.test(dc)) bad.push('开关没给时不再宣布跳过：D-135 会变成一笔没人解释的欠账')
      /* 批 AA-2：凭据的**挑选**也是判据。同机多格（上一轮那条按规矩留成已过期记录）时，
       * 按 `find()` 取第一条会挑中过期那格——真机第五轮就是这条：备份做完了、逐份哈希对上了，
       * 闸引用昨天那条说"已过期"，整轮设备窗口白烧。 */
      if (!/const prefsEntry = wipePick\.entry;/.test(dc)) bad.push('prefs 那一档不再从挑好的凭据取（回到挑第一条＝挑中上一轮那条过期记录）')
      if (!/const entry = wipePick\.entry;/.test(dc)) bad.push('清场那一档不再从挑好的凭据取（同上）')
      /* 这条锁守的是**挑许可表**那一件事（同机多格不许按 find 取第一条），不是"任何叫 entries 的东西"。
       * 2026-11-13 因另一处同名变量（诊断包 zip 的 `bundleZip.entries.find(...)`）误红过一次——
       * 形状相同、语义无关，正是"钉实现字符串"的那一种失真，所以这里显式排除那一处而不是改产品代码。 */
      if (/\.entries\.find\(/.test(dc.replace(/bundleZip\.entries\.find\(/g, ''))) {
        bad.push('许可表又按 find 取第一条：同机多格时会挑到已过期那格（真机第五轮实抓的形状）')
      }
      if (!/skipGroup\('真机清场后的逐字节还原/.test(dc)) bad.push('许可被拒时不再宣布 D-132 为什么没跑：留成一笔没人解释的欠账')
      /* 批 AB 两处接线：黑帧检测与轮中息屏复查——两处都是"红过之后才发现尺子没在看画面"。 */
      if (!/const stats = pngStats\(png\);/.test(dc) || !/const proof = judgeScreenshotProof\(stats\);/.test(dc)) {
        bad.push('快门不再量画面内容：全黑截图回到"字节够大就算证据"那一格（真机第六轮实测 0.00% 亮像素仍打 ✓）')
      }
      if (!/await wakeGuard\('第 ⑪ 步/.test(dc)) bad.push('界面段开头不再复查屏幕：息屏之后那二十多条假红会原样再来一次')
      /* 批 AC 两处接线。① 每张留证**各自**过黑帧检测：第六轮那张全黑图在自己的单格里打的仍是 ✓，
       *    只有末尾 D-136 会红——单格那句"这一屏用户看到了"其实从没被核对过。
       * ② 息屏复查要落进长等待**本身**：段首那一次查完，后面 90 秒里屏幕照样按时锁掉。 */
      if (/shoot\('[a-z-]+'\)\s*>\s*5000/.test(dc)) bad.push('留证截图又回到只看字节数：单格黑帧只能等末尾汇总兜，"看到了"这句没被核对')
      if (!/record\(title, proof\.ok === true,/.test(dc)) bad.push('shotRecord 那一格不再由检测结果折出（恒记成过）：单张黑帧在自己判据上打 ✓，只剩 D-136 一处兜底')
      const shotRecords = (dc.match(/shotRecord\('/g) ?? []).length
      if (shotRecords < 7) bad.push(`按快门的落点只有 ${shotRecords} 处走 shotRecord（应至少 7：六张页面图 + 主界面那张）：漏掉的那张不进 shotsLog，也不过黑帧检测`)
      /* 批 AD：息屏复查的覆盖**不再数调用点**。计数只钉住今天的形状——明天新加一个 45×2s 的
       * UI 轮询而忘了复查，计数照样 ≥8 ⇒ 绿。现在打的是意图：凡"预算够长且消费 UI 帧"的循环、
       * 以及 `reveal*` 那一族（行程由调用方传参，静态算不出预算），块体里必须自己复查过屏幕。 */
      const waitCover = g.findLongUiWaitGaps({ source: dc })
      if (!waitCover.ok) bad.push(`长等待的屏幕复查覆盖不完整：${waitCover.note}`)
      if (waitCover.required < 7) bad.push(`需要复查的长等待／滑动段只剩 ${waitCover.required} 处（本轮实测应有 ≥7：四处具名长轮询 + reveal 三兄弟）：少的那一处不是"没写复查"，是**尺子看不见它了**`)
      /* 批 AF：跨 App 归因层（SAF / DocumentsUI）现在**故意没接线**——那就让它自己把这件事报出来。
       * 带开关的判据不许静默跳过：未接线必须是被宣布过的状态，而不是某天发现的一条空白。 */
      const dgSrc = stripComments(ctx.read('device-guard.mjs'))
      const panelWiring = g.judgePanelWiring({
        exported: /function judgeExternalPanelStep\(/.test(dgSrc),
        /* 纯尺子的登记册是 device-guard 自己那份 JUDGMENTS 名单（不是判据台账——台账记的是 D- 格，
           这一层还没有设备判据）；数不到名字的尺子等于不存在。 */
        registered: dgSrc.includes("'judgeExternalPanelStep'"),
        callSites: (dc.match(/judgeExternalPanelStep\(/g) ?? []).length,
        declared: /\[宣布\] 外部面板动线/.test(dc),
      })
      /* 批 AF 立这一层时**故意不接线**，所以只钉"没接线就必须宣布"。批 AP 把它接上了（第 ⑮ 段
       * 驱动 PickActivity），于是这条锁要同时管两个方向：接了线还宣布"本轮未接线"是撒谎，
       * 没接线又不宣布是静默跳过——两个方向都得红，才算一条锁。
       * （批 AF 当时那支写成了 `wired && !declared` 却配一句"还在打未接线宣告"的文案，
       *   条件与文案相反、从没咬过任何东西；批 AP 顺着那条真红把它回正，并各配一支变异。） */
      if (!panelWiring.ok) bad.push(`外部面板归因层的形状不符：${panelWiring.why}`)
      const announce = /console\.log\('(\s*· \[宣布\] 外部面板动线[^']*)'\)/.exec(dc)
      if (!announce) bad.push('不再宣布外部面板动线的状态：带开关的判据不许静默跳过，接没接都要说出来')
      else if (panelWiring.wired && /本轮\*\*未接线\*\*/.test(announce[1])) {
        bad.push('已经接了调用点，却还宣布"本轮未接线"：读数会同时说两件相反的事（该说的是还剩哪一路没跑）')
      } else if (!panelWiring.wired && !/未接线/.test(announce[1])) {
        bad.push('一个调用点都没有，宣布里却不再写"未接线"：未接线与"接了但坏"必须在产物里长得不一样')
      }
      /* 批 AP：**前台窗口也是外部状态**。w31 那次"读不到模型后端状态"的早停，根因是我做侦察
       * 探针时把 PickActivity 留在屏上几十分钟——下一轮只会看到一句不含现场的话。所以驱动面板
       * 那一段必须自己收场（按 BACK 退掉并复查），这一条钉的就是"退过且复查过"。 */
      if (!/let panelUpAtEnd = isPanelFocus\(focusLine\(\)\)/.test(dc)) {
        bad.push('面板那一段不再检查"结束时面板是否还留在前台"：下一轮的模型闸会读到一句不含现场的"读不到状态"')
      }
      /* 复查那一行必须**卡行首**：`let panelUpAtEnd = …` 这串本身就包含
       * `panelUpAtEnd = …` 这个子串，不卡行首时第一条锁自己就把第二条喂绿了
       * （第一版正是这样——变异删掉整个收场循环，两条锁却都还在）。 */
      if (!/(^|\n)[ \t]*panelUpAtEnd = isPanelFocus\(focusLine\(\)\);/.test(dc)) {
        bad.push('按了 BACK 却不再复查前台（"我退过了"变成猜测）：外部状态的还原动作一律要读过实况才算还原')
      }
      /* 2026-11-04 真机实测：面板的包名**不是一台机器的事实**——模拟器是 `com.google.android.documentsui`，
       * 真机 PZ261A 是 `com.android.documentsui`。写死成前者时，真机上**面板起来了也会被判成没起来**；
       * 标志性文本同理（`打开文档` 只在那台模拟器的标题上，真机那一屏写的是 `最近`）。 */
      const panelList = (/const PANEL_PKGS = \[([^\]]*)\]/.exec(dc)?.[1]) ?? ''
      for (const pkg of ['com.google.android.documentsui', 'com.android.documentsui', 'com.stepos.filemanager']) {
        /* 只认名单字面量内部的出现：`panelPkg === 'com.stepos.filemanager'` 那类代码行还在时，
         * 全文 includes 会让"把 OEM 从名单删掉"的变异被那一行顶绿（2026-11-26 定向探针实抓）。 */
        if (!panelList.includes(`'${pkg}'`)) bad.push(`面板包名名单里少了 ${pkg}：换一台机器（模拟器 / 真机互换 / OEM 选择器）就会把"面板起来了"读成"没起来"`)
      }
      if (!/const isPanelFocus = \(line\) => PANEL_PKGS\.some\(/.test(dc)) {
        bad.push('认面板身份不再走名单（`isPanelFocus`）：焦点那一行只要换一种包名写法就会漏判')
      }
      const panelUses = (dc.match(/isPanelFocus\(/g) ?? []).length
      if (panelUses < 4) bad.push('isPanelFocus 只用了 ' + panelUses + ' 处（应 ≥4：面板起来没起来 / 收场复查 / 唤起前清场 / 早退现场）：少一处就有一种走法读不到面板')
      if (dc.includes(`'打开文档'`)) {
        bad.push("标志性文本里又放回了「打开文档」：它只属于那台模拟器的标题（真机那一屏是「最近」），放回来等于让真机上的面板永远算 `panel-changed`")
      }
      /* 2026-11-26 真机实测：OEM 选择器（com.stepos.filemanager）的标题是「选择文件」、有「搜索」，
       * 没有 DocumentsUI 的「显示根目录」。标志按面板包名选；这一格不在，OEM 面板起来了也算 panel-changed。 */
      if (!dc.includes("oemMarkers: ['选择文件', '搜索'],")) {
        bad.push('OEM 文件管理器（com.stepos.filemanager）的标志性文本不在：面板起来了也会算 panel-changed（它的标题是「选择文件」，没有「显示根目录」）')
      }
      /* D-109：报告状态、样报名、正文标题必须同帧；样报名也出现在顶栏，
       * 不能单独证明报告已生成。过程内容已移入折叠区，不再要求首屏同帧。 */
      if (!dc.includes('if (hasReport() && hasHighlights() && hasSample()) break;')) {
        bad.push('D-109 空态一键又回到"一见正文就 break"：报告身份晚一帧会被误记')
      }
      if (!dc.includes('ranFromEmpty = hasReport() && hasHighlights() && hasSample();')) {
        bad.push('D-109 结论不再要求顶栏「有报告」：页面样报名会被误当报告身份')
      }
      if (!dc.includes('if (failBanner.some((b) => ranFrame.includes(b)) || hasAgentError()) break;')) {
        bad.push('D-109 不认 agentError：分析失败会等满 90 秒并被误报成报告卡缺内容')
      }
      if (!dc.includes('device-check-d109-${logStamp}.xml')) {
        bad.push('D-109 最终帧不再留盘：失败后仍无法区分缺报告与缺同帧信号')
      }
      if (!dc.includes('const safDeviceName = `t-${Date.now().toString(36)}.png`;')) {
        bad.push('OEM 夹具名又回到长名/旧名：卡片中间截断/旧日期组 ⇒ 取标器永远找不到')
      }
      if (!dc.includes("panelAdb(['shell', 'touch', SAF_FIXTURE.device]")) {
        bad.push('OEM 夹具 push 后不再 touch：旧 mtime 会被归进旧日期组')
      }
      if (!dc.includes('content query --uri content://media/external/images/media') || !dc.includes('content delete --uri content://media/external/images/media/${mid}')) {
        bad.push('OEM 夹具不再清媒体行：今天组会留死条目')
      }
      if (!dc.includes('for (let i = 0; i < 3 && picked.readable && !target.found && !target.authHit; i++) {')) {
        bad.push('OEM 面板目标不再重读：列表晚到会直接 action-missing')
      }
      /* 上一次留下的系统面板会霸占任务栈（2026-11-04 实测）：拉起之前必须清场，且**清场条件必须真的
       * 在问"前台是不是面板"**（写成恒定 false 的循环＝没清）。位置按"在拉起那一行之前"判——
       * 不能用 `force-stop` 当路标：`finishEarly` 里也有一处同名调用，第一版就是被它误判成"没清"。 */
      const clearanceOk = /for \(let i = 0; isPanelFocus\(focusLine\(\)\) && i < 2; i\+\+\) \{/.test(dc)
      const launchAt = dc.lastIndexOf("const launch = adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);")
      const cleanupAt = dc.indexOf('stalePanelTaps')
      if (!clearanceOk || cleanupAt < 0 || launchAt < 0 || cleanupAt > launchAt) {
        bad.push('拉起应用之前不再清掉上一次留下的系统面板（或清场条件写成恒假）：它会把任务栈顶占住，之后每一次 dump 读到的都是别人的树')
      }
      /* 批 AP 的到达判定（w33 之后补，锁的是那一句"没滑进屏"背后的三件事）：
       * 那一轮第 ⑮ 段只交出一句「App 侧那颗按钮没滑进屏」，于是**没切到数据集页**与
       * **切到了、但入口在视口之上**这两种形状在产物里长成一个样——而它们的修法一个是导航、
       * 一个是滚动，混在一起就只能猜（`D-124` 同轮明明逐字读到过同一句文案 ⇒ 文案不是原因）。
       * 现在钉三条：① 找入口之前先按**顶栏副标题**证到自己在那一页（副标题住在不滚动的 header，
       * 列表里的按钮会被滚走，不能当页身份）；② 那颗入口排在 LazyColumn 最上面 ⇒ 必须先回顶——
       * `reveal` 只会把内容往上推，永远回不了头（`revealTop` 立案时量过同一形状）；
       * ③ 两种形状各有一句读数，且早退那一条也要交出焦点（w33 的第二行读成"没读到"，
       * 其实是那条 return 根本没取焦点——"没取"与"取不到"不许同形）。 */
      const safBody = stripComments((dc.match(/async function runSafOcrFlow\(\)[\s\S]*?\n\}/) ?? [''])[0])
      if (!safBody) {
        bad.push('第 ⑮ 段的驱动函数体抠不出来（函数形状变了？）：这一段现在归本闸门管，抠不出＝没人在看')
      } else {
        if (!safBody.includes("anchorText('datasets-subtitle')")) {
          bad.push('找入口之前不再按顶栏副标题认页：一句"入口没滑进屏"又把"没到那一页"与"到了但滚过头"混成一格')
        }
        if (!/revealTop\(/.test(safBody)) {
          bad.push('第 ⑮ 段不再回顶就找入口：入口排在整页最上面，而 `reveal` 只会单向往下扫——同一格会再红一轮')
        } else if (safBody.lastIndexOf('revealTop(') > safBody.indexOf("reveal(anchorText('ocr-image-entry')")) {
          bad.push('有一次回顶被挪到单向往下扫之后（顺序倒了）：往下扫只会把视口推得离页顶更远，事后回顶救不回已经错过的那一格')
        }
        const shapes = ['已在「分析」页', '没切到「分析」页'].filter((s) => safBody.includes(s))
        if (shapes.length < 2) {
          bad.push(`"入口没找到"那句只说出 ${shapes.length} 种形状（应有 2）：归因要能指着"是导航没成还是滚动没成"，不许合成一句"没滑进屏"`)
        }
        if (!/focus: focusLine\(\)/.test(safBody)) {
          bad.push('早退那条不交焦点：`[面板] 焦点=` 会把"没取过"读成"取不到"（w33 第二行正是这样空的）')
        }
        /* w37 那一轮落到"没切到「分析」页"这一形，可它还是分不开**底部导航不在这一屏**与**导航在、
         * 点下去没换页**——两种的修法一个在动线、一个在手势。所以"现场"必须是**抄来的**而不是**猜来的**：
         * 按 bounds 取顶栏与底部两条带的文本，读得到什么就写什么。这两格被删掉，下一轮又会回到只能猜。 */
        for (const [needle, label] of [['顶栏读到', '顶栏那条带读到的原文'], ['底部那条带读到', '底部那条带读到的原文']]) {
          if (!safBody.includes(needle)) bad.push(`早退那句不再交出${label}：只剩"没读到副标题"就分不开"导航不在这屏"与"导航在但没换页"`)
        }
        if (!/bandTexts\(app, 0, 0\.13\)/.test(safBody) || !/bandTexts\(app, 0\.82, 1\)/.test(safBody)) {
          bad.push('两条带不再按 `bounds` 取（改成整帧抓文本就等于没抓）：顶栏与底部导航各在一条带里，混进整帧的文本既认不出谁是谁，也会把列表里的按钮当成页身份')
        }
        /* w37 的现场是**空的**（两条带什么都没抄到），2026-11-04 干净重放却一次到位 ⇒
         * "没切到那一页"必须再分一层：**帧是空的**（采不到）还是**点了没换页**（动线）。 */
        if (!/导航点过 \$\{safNav\.taps\} 次/.test(dc) || !/读树空帧 \$\{safNav\.emptyFrames\} 次/.test(dc)) {
          bad.push('面板那一段不再打印"导航点过几次 / 读树空了几帧"：w37 那种"两条带都是空"的形状又只能靠猜')
        }
        /* 键盘开着时底部导航被抬走，"底部带是空的"就有了第二种解释（批 AT）——这一格必须读，
         * 且**读不出来要记"读不到"**，不许折成"没开"（没观察到 ≠ 观察到了否，C-040）。 */
        if (!/软键盘=\$\{panelIme === null/.test(dc)) {
          bad.push('面板那一段不再交出软键盘状态：底部那条带空着时分不开"导航不在"与"导航被键盘抬走了"')
        }
        const imeBody = (dc.match(/function imeShown\(runner = adb\)[\s\S]{0,420}?\n\}/) ?? [''])[0]
        if (!imeBody) bad.push('imeShown 的函数体抠不出来：这一格的三态归属从此没人核（改名或搬走了要同步这条锁）')
        else if (!/: null\s*$/.test(imeBody.trim().split('\n').slice(-2).join('\n').trim()) && !imeBody.includes(': null')) {
          bad.push("imeShown 把「读不到」折成 false（=没开）：三态塌成两态，键盘那一格会在读不到 dumpsys 时被说成确认过没开")
        } else if (!/imeShown\(panelAdb\)/.test(dc)) {
          bad.push('面板那一段不再传 `panelAdb`：跨 App 一侧的 dumpsys 失败会经 guardFromError 把整轮判成掉线（那是本应用界面那一侧的规矩）')
        } else if (!/keyboardOpen === null/.test(dc)) {
          bad.push('追问那一格把"键盘读不到"接回成"已收起"：消费点折掉第三态时，函数返回 null 也没有用（读数是谁念它谁负责说清）')
        }
        /* 2026-11-04 补：`D-073` 那句"点开了…也没读到"把"点空"与"表开了但树里没有"说成一件。
         * 同轮 `D-075` 的读数（界面已展开 · 17587 字节 / 48 节点）与本格可能同根、也可能无关——
         * 所以这一格必须抄出"表开没开 / 这一帧多大 / 点击前后帧有没有变"。 */
        for (const [needle, label] of [
          ['表=${sheetOpen', '表开没开'],
          ['字节 / ${(String(auditFrame', '这一帧多大 / 几个节点'],
          ['点击前后帧${tapChanged', '点击有没有产生位移'],
        ]) {
          if (!dc.includes(needle)) bad.push(`写作审计那格读不到时不再交出「${label}」：点空与"树里没有"又混成一句"点开了也没读到"`)
        }
        /* 批 CB（**D5-T-339**）：上面那三件里"表开没开"上一轮读的是裸"收起"两个字，而同一屏此刻
         * 还站着「收起调用轨迹」（`D-071` 刚点开的）与「收起提示词」（后面 `D-075` 那颗）——
         * 别人的切换件替这一格作了证，于是"这一下点空"被产物写成"表开了、是树里没写"。
         * 展开态从此只认**这一颗自己的名字**，且旧的读法不许复活。 */
        if (!/const sheetIsOpen = \(frame\) => findNodes\(frame, '收起口径与依据', \{ exact: true \}\)\.length > 0/.test(dc)) {
          bad.push('展开态不再按「收起口径与依据」这一颗判：同一屏还有轨迹与提示词两颗"收起"，谁都能替这一格作证')
        }
        if (/sheetOpen = \/收起\/\.test\(/.test(dc)) {
          bad.push('又回到用裸"收起"判展开：本格那一屏同时有「收起调用轨迹」「收起提示词」，读数再次替别人说话')
        }
        /* 两行原文各来自第几帧，要落在**三处宣布**里（未跑那句 / 绿那句 / 红那句）：
         * 计数域＝判定域——少一处就是那一路宣布又回到"不说是哪一帧"，而"两帧拼成一屏"在产物上就看不出来了。 */
        const frameTagUses = (dc.match(/\$\{frameTag\}/g) ?? []).length
        if (frameTagUses !== 3) {
          bad.push(`帧来源记账只进了 ${frameTagUses} 处宣布（三路宣布：未跑 / 绿 / 红，要 3 处）：有一路又可以把"两处不是同一屏"藏着不说`)
        }
        /* 内层滚动框那一条**只是假设**，所以它必须带着一次实测：手势起手点 vs 那一颗的 `bounds`。
         * 没有这一读数时，下一个读到红的人会把它当根因抄走（记忆里那条"归因半句要由观测值逐支算"）。 */
        if (!/const boxEdges = String\(boxNode\?\.bounds \?\? ''\)\.match/.test(dc)) {
          bad.push('滑动落点不再从那一颗的 bounds 现量：内层框这一条又只剩推断，产物里没有任何一次实测')
        }
        /* "每一下切页点击都要记下它点没点上"——按**处数对账**而不是按"有没有出现过"：
         * 第一版只查 `safNav.taps += 1` 出现过，而重试那一支也有一行同样的计数，
         * 于是"删掉第一处"的变异照样绿（判据没有牙，变异当场报出来的）。
         * 批 AV 起调用形状是 `tapNodeLogged`（要落点），正则跟着放宽成 `tapNode(?:Logged)?`——
         * 放宽是必须的：不放宽时那一行"切页那一下不再点底部「数据集」"会红在自己身上（假红）。 */
        /* 批 BD 把这一条的匹配放宽一次（**D5-T-303 同形的第三例**）：目标名收成一处常量 `NAV_TARGET` 之后，
         * 原来只认字面量的写法命中 0 次 ⇒ 正向红在锁自己身上。这条锁守的是"每一下切页点击都要记下"，
         * 与"名字写在哪"无关 ⇒ 认 `NAV_TARGET` 与认 `'数据集'` 两种写法都算数；
         * "名字只许有一处定义"由批 BD 新加的那几条锁专门管（分工不同，不在这里重复一遍）。 */
        const navTaps = (safBody.match(/tapNode(?:Logged)?\((?:app|again|uiDump\(\)), (?:NAV_TARGET|'数据集')/g) ?? []).length
        const navCounted = (safBody.match(/safNav\.taps \+= 1/g) ?? []).length
        const navLanded = (safBody.match(/safNav\.landings\.push\(/g) ?? []).length
        if (navTaps === 0) {
          bad.push('切页那一下不再点底部「数据集」：第 ⑮ 段连试都不试了')
        } else if (navTaps !== navCounted) {
          bad.push(`切页点了 ${navTaps} 处、记数只有 ${navCounted} 处：点没点上不进产物 ⇒ 那个数永远是 0，等于没有`)
        } else if (navTaps !== navLanded) {
          bad.push(`切页点了 ${navTaps} 处、落点只记 ${navLanded} 处：计数不是证据，落点才是（D5-T-280）——只留计数就是第十三轮那两句同形的形状`)
        }
        /* 一处实现：`tapNode` 必须是 `tapNodeLogged` 的薄封装。各写一份发 tap 的代码，
         * 落点读数就会只存在于其中一份里（"到底哪一份是真的"又变成猜）。 */
        const tapLoggedBody = (dc.match(/function tapNode\(xml, needle, opts = \{\}\)\s*\{([\s\S]*?)\n\}/) ?? ['', ''])[1]
        if (!tapLoggedBody.includes('tapNodeLogged(')) bad.push('tapNode 不再是 tapNodeLogged 的薄封装：同一件"点一颗节点"的事回到两份实现，落点读数只活在其中一份')
        else if (/input', 'tap'/.test(tapLoggedBody)) bad.push('tapNode 里又自己发了一次 input tap：两份发送路径，落点与实发坐标可以各说各话')
        if (!/导航落点=\$\{panelNav\.state\}/.test(dc)) bad.push('`[面板]` 那行不再交导航落点：`导航点过 N 次` 又回到"与两种真相都一致"的那种读数（D5-T-280）')
        if (!/judgeNavTapLanding\(\{[^}]*screenH: size\.measured \? size\.h : 0/.test(dc)) {
          bad.push('落点判定不再按**屏幕实况**算占比：屏高写死像素（换台机器那句"带内/带外"就是错的），或**读不到时仍硬给一个数**（那 `unreadable` 这一档又回到不可达，批 AX / `T-SCREENH-1`）')
        }
        /* 批 AX：兜底尺寸必须**自报是兜底**。旧形状 `{ w: 1080, h: 2400 }` 没有任何标记，
         * 于是判据那档"屏高读不出就不许说结论"在真机上永远走不到——取数层替判据编了一个量到的值。 */
        const screenFallback = (/\{\s*w:\s*1080,\s*h:\s*2400[^}]*\}/.exec(dc) ?? [''])[0]
        if (!screenFallback) bad.push('screenSize 的兜底那一支抠不出来：改名或换形状之后，"读不到"这个形状就没人核了')
        else if (!screenFallback.includes('measured: false')) bad.push('screenSize 读不到时不再标 `measured: false`：兜底值冒充量到的尺寸，下游占比类结论会把"没观察过"说成结论（D5-T-282）')
        else if (!/size\.measured/.test(dc)) bad.push('消费点没再看 `size.measured`：兜底值与量到的值在代码里长成一个，判据那档 unreadable 依旧不可达')
        else if (!/if \(!size\.measured\) console\.log\(' {2}\[环境\] 屏幕尺寸读不到/.test(dc)) bad.push('兜底尺寸那句现场**不再由 `!size.measured` 把关**（文案还在、条件被换掉＝行为改了而产物没说出来）——这条锁本来只查文案出现过，是第一支变异告诉它这样没牙（C-112 那一族：钉形状，不钉"出现过"）')
        /* 结构解析归一处：`findNodes` 必须走纯层 `parseFrameNodes`，
         * 自己再留一份扁平正则的话，`clickable` / 祖先层数就只存在于其中一份里。 */
        const findBody = (dc.match(/function findNodes\(xml, needle, \{ exact = true \} = \{\}\)\s*\{([\s\S]*?)\n\}/) ?? ['', ''])[1]
        if (!findBody) bad.push('findNodes 的函数体抠不出来：这一格的归属（走没走纯层解析）从此没人核')
        else if (!findBody.includes('parseFrameNodes(xml)')) bad.push('findNodes 不再走 parseFrameNodes：可点性与祖先层数只活在纯层那一份里，界面读取又回到扁平正则（看不见层级）')
        else if (/<node\\b\[\^>\]\*>/.test(findBody)) bad.push('findNodes 里又自己写了一遍 <node> 正则：同一件事两处实现，落点读数可以各说各话（批 AV 那条"两处权威"的同形）')
        else if (!/clickable: n\.clickable/.test(findBody) || !/clickableAncestor: n\.clickableAncestor/.test(findBody)) bad.push('findNodes 不再把可点性与祖先层数交给调用方：`[面板]` 那行只能写"可点=读不到"，"点在不可点的子节点上"这一形就又分不开（T-TAPTARGET-1）')
        /* 可点性读数与推送**处数**对账（沿用批 AV 那把尺子的口径：按处数核，不按"出现过"核） */
        const navClick = (safBody.match(/clickableAncestor: nav\d\.node\.clickableAncestor/g) ?? []).length
        if (navClick !== navLanded) bad.push(`切页落点记了 ${navLanded} 处、带可点祖先读数的只有 ${navClick} 处：可点性要么每下都记，要么别说这一格分得开（D5-T-282 / T-TAPTARGET-1）`)
        /* 批 AX（`T-STAYON-1` / **D5-T-284**）：设备设置那一类外部状态——名单、备份、每条退出路径的还原。
         * 这一族的立案理由是"守卫按对象类别建，新类别就从旁边走过去"，所以锁要钉在**写与还原的处数**上。 */
        const writeIds = (dc.match(/\bid: '(stayon|[a-z]+)',/g) ?? []).length
        if (writeIds === 0) bad.push('DEVICE_WRITES 名单里一格都没有：清点自己写过什么这件事又回到人记（D5-T-284 就是这么漏的）')
        else if (!/minEntries: DEVICE_WRITES\.length/.test(dc)) bad.push(`备份回执不再按名单份数自证（现数到 ${writeIds} 格）：从名单里删一格就少一格要还原的，判据不会发现`)
        else if (!/backupAndApplyDeviceWrites\(\);/.test(dc)) bad.push('名单里的写没被执行：备份与还原都成了纸面纪律')
        /* 三条退出路径都要有还原调用点：正常收场、提前收场、崩溃 / 异常退出的兜底。
         * 第一版写成"要 2 处"，当场被自己的第三条（`exit-fallback`）判成 3 处假红——
         * 所以这里改成认**路径标签集**，缺哪一个就点名哪一个（比数个数更耐改名）。 */
        const restorePaths = [...new Set((dc.match(/restoreDeviceWrites\('([a-z-]+)'\)/g) ?? []).map((s) => /'([a-z-]+)'/.exec(s)[1]))].sort()
        const wantRestorePaths = ['early', 'exit-fallback', 'normal']
        if (restorePaths.join('+') !== wantRestorePaths.join('+')) bad.push(`设备设置还原的调用点缺 / 多：现读到 [${restorePaths.join(', ') || '（空）'}]，要 [${wantRestorePaths.join(', ')}]——"每条退出路径都要还原"少的就是这一族最常犯的地方`)
        /* 本文件里有**两个以上** `process.on('exit')`（第一个是日志转写落盘，172 行起），
         * 所以"抠第一处再查里面有没有"这一形必然假红——与记忆里"按 key 挑记录用 find 取第一条会挑到过期那条"同族。
         * 写法改成：**取全部 exit 块，要求其中某一块**含还原动作与"是否已还原"的守卫。 */
        const exitGuards = [...dc.matchAll(/process\.on\('exit'[\s\S]{0,900}?\n\}\);?/g)].map((m) => m[0])
        if (exitGuards.length === 0) bad.push("一个 `process.on('exit')` 兜底都抠不出来：崩溃 / 异常退出那条路的还原没人管")
        else if (!exitGuards.some((b) => b.includes('restoreDeviceWrites('))) bad.push(`退出兜底里没真去还原（${exitGuards.length} 个 exit 块都只打了句话）：兜底这一格必须是动作，不是日志`)
        else if (!exitGuards.some((b) => /if \(!deviceWritesApplied \|\| deviceWritesRestored\) return/.test(b))) bad.push('退出兜底不看"是否已还原"：一台已经回到原样的机器会被再写一遍，那是第二次外溢')
        for (const t of ['本轮写过的设备设置在动笔前都读到原值并落盘备份', '本轮写过的设备设置都还原成动笔前的原值（读回逐字相等）']) {
          if (!dc.includes(t)) bad.push(`判据「${t.slice(0, 18)}…」的标题字面量不在驱动脚本里：台账对账会漏掉这一格`)
        }
        /* 批 AX（`T-MODEL-COUNT-1` / **D5-T-283**）：两处权威要在**同一行里**说破差额，取数时刻要在场。 */
        if (!/judgeModelCountReconciliation\(\{/.test(dc)) bad.push('抬头的模型次数与台账同窗行数不再对账：第十四轮那种"两句都绿而互相矛盾"的形状就又没人看')
        else if (!/const headerReadAtMs = Date\.now\(\);/.test(dc)) bad.push('抬头那行没有取数时刻：下一轮读到差额时分不开"两处口径不同"与"两处不同步"')
        else if (!/const pollEndedAt = Date\.now\(\)\nconst pollEndedLedger = readUsageLedger\(pollStartedAt, pollEndedAt\)/.test(dc)) bad.push('台账的窗口右端没留时刻（又写成 `Date.now()` 现取）：那行说"这一窗内 N 行"就没人知道窗在哪儿结束')
        /* 批 BA（D7 `T-MODEL-HEADER-SCOPE-1`，立案 **D5-T-283** 第二步）：对账必须在**抬头自己声明的那个窗**里做。
         * 钉的是动作而不是文案——"驱动按声明的窗数行"与"驱动把那个窗交回判据"两件事都在调用点上，
         * 少任何一件，两侧就又回到各数各的（第十六轮那个 +7 当时被说成矛盾，其实可能是两个窗）。 */
        if (!/readUsageLedger\(headerScope\.fromMs, headerScope\.toMs, 'device'\)/.test(dc)) bad.push('台账不再按抬头声明的窗数行：两个"本轮"各自数各自的，口径差会被读成矛盾')
        else if (!/const declaredLedger = headerScope\.state === 'declared'/.test(dc)) bad.push('按声明窗数行这一支不再认"抬头有没有交窗"：没交窗时它拿 undefined 去数，会安静地数出一个 0 行')
        else if (!/countedWindow,/.test(dc)) bad.push('判据不再收到"这 N 行是按哪个窗数的"：同窗/跨窗两档就分不开，差额只能整个儿当结论')
        else if (/windowJudged: deviceClockOffsetMs !== null/.test(dc)) bad.push('对账又回到"宿主钟读不出就没法判"：抬头的窗与台账的 at 是同一把钟，那一档现在该由窗交没交出来判，不该让环境替产品宣布这一格没跑')
        /* 状态词表的唯一权威在 `device-guard.js`（批 AM 立的口径）：驱动这里若又开始 ternary 翻中文，
         * 词表就有第二处权威，档位增减时那里会悄悄失真。 */
        else if (!/状态=\$\{modelRecon\.state\}/.test(dc)) bad.push('驱动把对账的档位名又翻译回自己的中文说法：状态词表长出第二处权威')
        /* 默认钟必须是 `host`：两处老调用点（起读与止读）都不传第三参，它们传的是宿主钟的 `Date.now()`。
         * 默认一翻，那两处的窗会安静地平移一个钟差——而两处都不判红，只把行数名说错。 */
        else if (!/const readUsageLedger = \(fromMs, toMs, clock = 'host'\)/.test(dc)) bad.push('台账取数的默认钟不再是宿主钟：两处不传第三参的老调用点会把宿主时刻当设备时刻用，窗整体平移一个钟差')
        else if (!dc.includes("judgeModelHeaderScope({ headerLine: runUsageLine })")) bad.push('抬头有没有交窗不再由纯尺子判（回到就地正则）：解析这一层就出现第二处权威，而它得能离线被固定输入正反两试')
        /* 本批自己撞出来的那条：**装载解析证不了符号解析**。批 AX 新加一把纯尺子时我忘了 import，
         * `node --check` 全过（19/19），第一次出声的地点会是设备整轮的第一次调用处——而那次窗口要单独授权。
         * 所以这里取"被调用的尺子名"与"本文件 import 进来的名字"的差集，非空就红。 */
        const importedNames = new Set()
        for (const im of dc.matchAll(/import\s*\{([\s\S]*?)\}\s*from/g)) {
          for (const raw of im[1].split(',')) {
            const nm = raw.trim().split(/\s+as\s+/).pop().trim()
            if (nm) importedNames.add(nm)
          }
        }
        const locallyDeclared = new Set((dc.match(/^(?:function|const|let)\s+([A-Za-z_]\w*)/gm) ?? []).map((s) => s.replace(/^(?:function|const|let)\s+/, '')))
        const GLOBAL_LOOKALIKES = new Set(['parseInt', 'parseFloat'])
        const usedJudges = [...new Set((dc.match(/\b(?:judge|parse)[A-Z]\w*\(/g) ?? []).map((s) => s.slice(0, -1)))]
          .filter((n) => !GLOBAL_LOOKALIKES.has(n) && !locallyDeclared.has(n))
        const notImported = usedJudges.filter((n) => !importedNames.has(n))
        if (notImported.length) bad.push(`驱动脚本调了这些尺子却没引入：${notImported.join(' / ')}——解析闸门证得了语法、证不了符号，第一次响会在设备上（那一轮要单独授权）`)
        /* 批 AY（**D5-T-289** / `T-CAPTURE-BOOKING-1`）：记账一致性判据靠"哪些格取自界面帧"这张表——
         * 表若没人填，那一格永远 `consistent`，比没有这条判据更坏（它看起来在管）。
         * 批 BB 把登记点从 2 处改到 **3 处**（`recordSeen` / `recordGone` / `shotRecord`）：
         * 第十七轮作废件里 `D-040` 那张能力页截图红在"前台是别人家应用"的时刻——黑帧检测管得了"屏是黑的"，
         * 管不了"屏上是别人的界面"，而这张表以前根本不收截图格。旧文案写"要 2 处"，
         * 现在数到 3 会红在锁自己身上（与批 BA 的 **D5-T-303** 同形：改共享入口 ⇒ 上一批的锚点红）。 */
        /* 2026-11-12 模拟器第二轮实证：登记点从 3 处加到 **4 处**——`evidence()` 也是界面帧判据的入口
         * （D-066/D-067 走它 + judgePresence 三态），但它此前不登记 ⇒ 晚到的冻结帧折不动那两条，
         * 它们留在红里而同轮 13 条同形状的红被折走了。第四处按 `fromFrame` 标记登记（标记由三个帧判据自己带），
         * 非帧证据不带标记 ⇒ 不会被误折。改共享入口 ⇒ 上一批的计数锚点红，与批 BB / D5-T-303 同形。 */
        const frameRegistrations = (dc.match(/frameEvidenceTitles\.add\(title\)/g) ?? []).length
        if (frameRegistrations !== 4) bad.push(`界面帧判据的登记点是 ${frameRegistrations} 处（要 4 处：recordSeen / recordGone / shotRecord / evidence 各一）——少一处，一致性判据与焦点复查就对着半张表说"没有混用"`)
        if (!/if \(item && item\.fromFrame\) frameEvidenceTitles\.add\(title\)/.test(dc)) bad.push('evidence() 那一处登记不是按 fromFrame 标记走的：无条件登记会把非帧证据也折成"采不到"')
        /* 标记本身也要有人守：三个帧判据的每个 return 都得带，少一个分支就有一档折不动。 */
        const dg = stripComments(ctx.read('device-guard.mjs'))
        for (const [fn, want] of [['judgePresence', 3], ['coverList', 3], ['judgeAbsence', 4]]) {
          const at = dg.indexOf(`export function ${fn}(`)
          if (at < 0) { bad.push(`读不到 ${fn}：帧标记这一格的前提没了`); continue }
          const body = dg.slice(at).split(/\r?\n\}\r?\n/)[0]
          const marks = (body.match(/fromFrame: true/g) ?? []).length
          const returns = (body.match(/return \{/g) ?? []).length
          if (marks !== want || returns !== want) bad.push(`${fn} 的 ${returns} 个 return 里只有 ${marks} 个带 fromFrame（要 ${want} 个）：漏一个分支，那一档的红就折不动`)
        }
        /* 批 BB（**D5-T-307**）：折叠只许有一处实现，两条进账道共用它。
         * 两处各写一遍＝同一件事两处权威，早晚一条折、一条不折（第十七轮照出来的正是这个）。 */
        if (!/function foldRedByFocus\(title, note\) \{/.test(dc)) bad.push('折叠"红之前先分辨谁在前台"那一段不再只有一处实现：两条进账道会各自决定折不折（批 BB 立案的那形）')
        else {
          /* 本面板里不再就地抄一份正则：函数体抽取住在 `extractFnBody`（批 BE 起它有第二个用户）。 */
          const fnBody = (name) => extractFnBody(dc, name)
          const recBody = fnBody('record')
          const evBody = fnBody('evidence')
          /* 这条锁第一版写成"函数体里出现过 `foldRedByFocus(name, …)`"——结果一支把守卫改成 `if (false)`
           * 的变异**照样绿**：调用还在原地，只是永远到不了。锁要钉的是**可达**，不是**存在**
           * （记忆里"锁若在真树上随便怎么改都过就是恒真尺子"那一族，本批自己又犯一次）。
           * 现在钉的是"红 + 没折过 + 在名册上"这三件前提与那次调用**绑在同一条 if 上**。 */
          if (!recBody || !/if \(ok === false && !opts\.focusFolded && frameEvidenceTitles\.has\(name\)\) \{[\s\S]{0,220}?foldRedByFocus\(name/.test(recBody)) bad.push('两态 `record` 的焦点复查不再由"红 + 未折过 + 在名册上"这三件前提守着（或整支摘掉）：登记过的格又会把"采不到"写成产品红')
          if (!evBody || !/foldRedByFocus\(title, item\.note\)/.test(evBody)) bad.push('`evidence` 那一支不再调共用的折叠（回到自己写一遍）：两处权威立刻开始分叉')
          else if (!/record\(title, false, fold\.note, \{ focusFolded: true \}\)/.test(evBody)) bad.push('`evidence` 折过之后没告诉 `record` 已经折过：每条红要付两发 dumpsys，而第二发的读数可能与第一发不同')
        }
        /* 批 AY（**D5-T-292**）：一致性那一格必须在**汇总之前**进账。第一次跑第十六轮时它写在
         * `printRoundNotices()` 里（汇总之后才跑），台账当场报「有 1 条既没跑也没人宣布跳过：D-146」
         * ——新格自己变成永久欠账。所以这里钉"两条收场路径各调一次、且都早于各自的 reconcile"。 */
        const bookingCalls = (dc.match(/bookCaptureBooking\(\);/g) ?? []).length
        if (bookingCalls !== 2) bad.push(`一致性判据的进账点是 ${bookingCalls} 处（要 2 处：正常收场与提前收场各一次，且都在汇总之前）——只在一条路上进账，另一条路的台账会凭空多一条欠账`)
        /* 批 BC（**D5-T-310**）：新格 D-149 的进账**必须也在 `bookCaptureBooking()` 里**——
         * 那一处已经被两条收场路径各自的时机保证钉住（早于各自 `reconcile()`，**D5-T-292**）；
         * 写在别处就等于新格自己可能变成永久欠账，而那正是本仓已经欠过一次的形状。
         * 另钉"一次帧都没采过时两个因交回 null"——不钉这一条，`unreadable` 那一档就只活在固定输入里，
         * 真树上永远走不到（记忆里：**三态自证的第三态要能由真树路径走到**）。 */
        {
          const bookingBodyMatch = /function bookCaptureBooking\(\) \{[\s\S]*?\n\}/.exec(dc)
          if (!bookingBodyMatch) bad.push('抠不出 `bookCaptureBooking` 的函数体（按行首 } 收口）：D-149 的进账时机无从可核')
          else {
            const bb = bookingBodyMatch[0]
            if (!/judgeRedSourceDeclaration\(\{/.test(bb)) bad.push('红话来历那一格不再由 `bookCaptureBooking` 进账：换到别处就脱离了"两条收场路径各早于各自 reconcile"那套时机保证（D5-T-292 会复发）')
            else if (!/record\('采集失效在场时，红话像界面观察的格子都已声明来历', decl\.ok, decl\.note\)/.test(bb)) bad.push('D-149 的进账点写法变了（标题不再是字面量 / ok 不再由判定给）：台账数不到这一格，或它被折成了人手工记账')
          }
        }
        if (!/staleFrames: captureSeq === 0 \? null : staleTreeFrames/.test(dc)) bad.push('一次帧都没采过时不再把冻结计数交回 null ⇒ "没采过"被 `Number(null)===0` 折成"零次冻结"，而 `unreadable` 那一档在真树上永远走不到')
        else if (!/bookCaptureBooking\(\);\n  const v = reconcile\(\{/.test(dc)) bad.push('提前收场那条路的进账排到了 `reconcile()` 之后：汇总算完了才进账，这一格永远读不到')
        else if (!/bookCaptureBooking\(\);\nconst verdict = reconcile\(\{/.test(dc)) bad.push('正常收场那条路的进账排到了 `reconcile()` 之后（同上）')
        /* 第十五轮那五格必须真的走三态出口：**钉标签不钉调用点**（改名、挪位置都不该让锁失牙）。 */
        for (const t of ['三轴都点得上（电商零售 / 数据快讯 / 详尽）', '报告卡自动滚进视野', '报告卡回显这轮分析设定']) {
          const shape = new RegExp(`recordSeen\\('${t.replace(/[（）/]/g, (c) => (c === '/' ? '\\/' : c))}'`)
          if (!shape.test(dc)) bad.push(`判据「${t}」不再走 recordSeen（D5-T-289 那一轮它就是把冻结现场报成产品红的那五格之一）`)
        }
        /* 方向也要钉住：**该不在场**的那一格走 `recordGone`（`judgeAbsence` 的镜像规则），
         * 换成 `recordSeen` 就是"读到 ⇒ 绿"——冻住的一帧能把缺席写成通过。 */
        if (!/recordGone\('选完数据就不缺步骤了'/.test(dc)) bad.push('「选完数据就不缺步骤了」不再走 recordGone：缺席类判据被塞回"在场可信"那一面，冻结的帧能把"没采到"写成通过（批 AK 的镜像规则失守）')
        if (!/staleFrameRisk: agentFrameUnchanged/.test(dc)) bad.push('「选完数据就不缺步骤了」不再交"这一帧与动手前逐字相同"——旧帧上的"还差第 N 步"又会冒充成"这一步没生效"')
        /* 批 AY（`T-TAP-ANCESTOR-1`，**D5-T-282** 的下一步）：改点可点祖先那一格——
         * 钉的是"两处都开、层数来自读数、坐标读不到就不改、落点记的是**实发坐标**"这四件事的形状。 */
        const upToClickableSites = (dc.match(/tapNodeLogged\((?:app|again), NAV_TARGET, \{ bottom: true, upToClickable: true \}/g) ?? []).length
        if (upToClickableSites !== 2) bad.push(`导航那两下的 ` + '`upToClickable: true`' + ` 只开了 ${upToClickableSites} 处（要 2 处：首点与重试各一）——只开一处，重试那一下又会点在不可点的那颗上`)
        if (!/if \(upToClickable && node\.clickable === false && Number\.isFinite\(node\.clickableAncestor\)\) \{/.test(dc)) bad.push('改点的守卫形状变了（自身可点 / 层数不可读时不许改点）：这一格会开始"顺手改点别的东西"')
        if (!/redirected = node\.clickableAncestor;/.test(dc)) bad.push('改点的层数不再来自读数（写死就是撒谎：第十五轮那形是 1 层，别的界面可能是 2、3 层）')
        if (!/if \(anc && Number\.isFinite\(anc\.x\) && Number\.isFinite\(anc\.y\)\) \{/.test(dc)) bad.push('祖先坐标读不到时也会改点 ⇒ 发的是 `undefined`/NaN 坐标——宁可保留原形状，也不发一个猜出来的坐标')
        const tappedY = (dc.match(/y: nav(\d)\.tapped\.y/g) ?? []).length
        if (tappedY !== 2) bad.push(`落点记的是 ${tappedY} 处实发坐标（要 2 处）——记成"想点的那颗"就等于把改点这件事从读数里抹掉，占比也量错了对象`)
        /* 批 BD（`T-NAV-TARGET-IDENT-1`，立案 **D5-T-311**）：落点要能报出**被点那颗自己的身份**。
         * 钉四件事，每件都是一种"下一批会安静退化"的写法：
         * ① 身份取自**实际接收点击的那一颗**（改点时是祖先），不是取自查找命中的那颗；
         * ② 目标名只许有一处定义（`NAV_TARGET`），两处字面量就是两份权威——改文案那天会
         *    出现"点的是新词、比的是旧词"那种假不符（C-104 那一族）；
         * ③ `parseFrameNodes` 要交出 `resource-id` 与祖先身份，否则上面两件事没有原料；
         * ④ `D-150` 三条路都要有去向（相符=绿 / 不符=红 / 没交出=按 `no-basis` 宣布 / 那两下没走到=按 `not-run`）。 */
        if (!/const tappedIdentity = redirected > 0[\s\S]{0,80}?\(\s*node\.clickableAncestorIdentity \?\? null\s*\)/.test(dc)) bad.push('落点身份不再取"实际挨了这一下的那颗"（改点时该取祖先）：那就会把"我打算点什么"当成"我点到了什么"——这一格的全部价值就在区分这两句')
        else if (!/const NAV_TARGET = '分析';/.test(dc)) bad.push('要点的那颗名字不再只有一处定义：查找词与身份基准分成两份字面量之后，改天导航文案一换就会报出"假不符"（两份权威，C-104 同族）')
        else if (!/tapNodeLogged\(app, NAV_TARGET,/.test(dc) || !/tapNodeLogged\(again, NAV_TARGET,/.test(dc)) bad.push('导航那两下里有一处不再用同一个目标名（另一处还在用字面量 ⇒ 两份权威又回来了）')
        else if (!/wantLabel: NAV_TARGET/.test(dc)) bad.push('落点判据不再收到"要点的那颗叫什么"：身份那一维就永远算不出相符/不符，只能停在"没基准"')
        const dgNav = stripComments(ctx.read('device-guard.mjs'))
        if (!/rid: readAttr\(tag, 'resource-id'\),/.test(dgNav)) bad.push('`parseFrameNodes` 不再读 `resource-id`：Compose 的导航项常把标签放在 id / content-desc 上，只认 `text` 会把"点着了导航"读成"点错了那颗"（反向假红）')
        else if (!/clickableAncestorIdentity: ancestorIdentity,/.test(dgNav)) bad.push('祖先只交出中心不交出身份 ⇒ 改点之后没人知道挨那一下的是谁，`D-150` 就永远停在"没被观察过"')
        if (!/record\('导航落点交出被点那颗的身份，并与要点的那颗名字对得上或点名不符', panelNav\.identityState === 'matches-nav'/.test(dc)) bad.push('`D-150` 不再由"身份相符"给绿：不符那一档会被折进绿里，面板六格那一门的钥匙就又丢了')
        else if ((dc.match(/导航落点交出被点那颗的身份，并与要点的那颗名字对得上或点名不符/g) ?? []).length !== 3) bad.push('`D-150` 的去向少了分支（要 3 处：绿/红那一条 + 身份没交出按 `no-basis` + 那两下没走到按 `not-run`）——少一条就有一轮把这格静默丢掉')
        /* 批 BE（第十八轮 `wr18-1` 的首读数照出来的那一形，立案 **D5-T-314**）：
         * `parseFrameNodes`（原料）→ `findNodes`（**投影**）→ `tapNodeLogged`（消费）这条链上，
         * 批 BD 的锁钉了头尾两端，中间那层是瞎的——投影没带过去的字段，下游一律读成"没交出"，
         * 于是真机上两下全写 `点的是=（这颗没交出身份）`、`identityState` 恒 `unreadable`，而离线全绿。
         * 这形状和"取数层替判据编默认值"（屏高兜底那一族）是同族：**判据那一档永远到不了，
         * 不是因为世界不含它，而是因为有人在中途把原料折掉了**。所以现在钉中间这层。 */
        const fnProj = extractFnBody(dc, 'findNodes')
        if (!fnProj) {
          bad.push('`findNodes` 的函数体抠不出来（形状变了？）：身份这条链的中间那层从此归本闸门管，抠不出＝没人在看')
        } else {
          for (const [needle, msg] of [
            ['rid: n.rid,', '`findNodes` 不再把 `resource-id` 投影出去 ⇒ 标签放在 id 上的那颗在下游一律读成"没身份"（`D-150` 停在没被观察过）'],
            ['class: n.class,', '`findNodes` 不再投影 `class` ⇒ "只交出 class 的无名容器"与"什么都没交出"重新混成一句（这两种下一批的修法不同）'],
            ['clickableAncestorIdentity: n.clickableAncestorIdentity ?? null,', '改点那一下的身份在投影层被折掉 ⇒ `tappedIdentity` 恒 null——这正是第十八轮读到的那一形'],
            ['subtreeLabels: Array.isArray(n.subtreeLabels) ? n.subtreeLabels : null,', '子树标签在投影层被折掉 ⇒ 无名容器包着带标签子节点（Compose 导航项的常见形状）会被读成"点的不是导航"——**假红**'],
          ]) if (!fnProj.includes(needle)) bad.push(msg)
        }
        /* 子树标签这件事本身：它是批 BE 新增的那一维原料，两处都得钉——纯层算出来、驱动把它带进落点读数。 */
        if (!/n\.subtreeLabels = collectLabels\(i, \[\]\)/.test(dgNav)) bad.push('`parseFrameNodes` 不再算子树标签 ⇒ 身份只剩"被点那颗自己那一行"，无名容器那一形回到"没身份"')
        else if (!/\.sub = out\[ai\]\.subtreeLabels/.test(dgNav)) bad.push('祖先身份里的 `sub` 不再由子树填 ⇒ 改点之后那一层永远交不出名字（第十八轮那两句"没交出身份"就是这么来的）')
        else if (!/class: out\[stack\[i\]\]\.class,/.test(dgNav)) bad.push('祖先身份不再带 `class` ⇒ "这颗是哪种东西"这个读数丢回给猜测')
        const subPushes = (dc.match(/tappedSub: nav\d\.tappedIdentity\?\.sub \?\? null/g) ?? []).length
        if (subPushes !== 2) bad.push(`落点读数里带子树标签的有 ${subPushes} 处（要 2 处：第一次点 + 重试那一下）——少一处就是"两下同形"那条老路（D5-T-280）`)
        /* `known` 的口径也只有一处权威：名字算 `text`/`desc`/`rid`/子树标签，**class 不算**。 */
        if (!/const named = \[l\?\.tappedText, l\?\.tappedDesc, l\?\.tappedRid\]\.some/.test(dgNav)) bad.push('身份"算不算有名字"换了口径（把 `class` 也算进去）⇒ 无名容器会被判成"点的不是导航"，那是假红')
        else if (!/\(m\.identity\.parts\.sub \?\? \[\]\)\.some\(\(s\) => String\(s\)\.includes\(want\)\)/.test(dgNav)) bad.push('比对名字时不再看子树 ⇒ 名字在子节点上那一形从"相符"掉回"不符"（同一个界面两种写法各说一次）')
        /* 批 AY（`T-LEDGER-WINDOW-1`）：并列打印那五个数必须都来自读数——写死任何一个，
         * 这一行就从"说破差额"退化成"一句看着像对账的文案"。 */
        if (!/judgeLedgerWindow\(\{/.test(dc)) bad.push('台账窗口与界面步骤计数不再并排说破差额：第十五轮那种"三句各自绿、合起来像矛盾"的形状就又没人看')
        else if (!/stepCount: Number\(\(\(autoCalls\.match\(\/\(\\d\+\)\\s\*步\//.test(dc)) bad.push('步骤计数不再从界面那句"调用 N 步"现取（写死或折成 0 ⇒ 差额是编出来的，不是算出来的）')
        else if (!/clockJudged: deviceClockOffsetMs !== null/.test(dc)) bad.push('钟差读不出时这一格仍会被算成"窗内 0 行" ⇒ `unreadable` 那一档又不可达（与屏高兜底同一族）')
        /* 批 AZ（D7 `T-FOCUS-READ-1`，立案 **D5-T-293**）：谁在前台——这一族的形状有四件事要钉，
         * 每件都对应一种"下一轮会安静退化"的写法。 */
        /* ① 采集失效的开关**两因并列**（树冻结 / 前台不在本应用），少任何一个都会让那一种现场
         *    重新报成产品缺陷；写成单因就是 D5-T-293 那一幕复发。 */
        if (!/const captureFailed = \(\) => staleTreeFrames > 0 \|\| captureFocusForeign;/.test(dc)) {
          bad.push('captureFailed() 不再同时看"树冻结"与"前台不是本应用"两种因（第十六轮那三条红缺的就是后一种 ⇒ 归因走不下去）')
        }
        /* ② 焦点读数**逐段**交：接在 wakeGuard 里 ⇒ 段首与循环内复查都覆盖；摘掉这一句，
         *    "每段都读"就退化成"只在面板那两处读"，而覆盖判据会因为没人读而恒绿。 */
        if (!/focusProbe\(where, opts\);/.test(dc)) bad.push('wakeGuard 不再交焦点读数：段名单那条覆盖判据会永远读到"没交"，而红线会被读成尺子坏了而不是接线断了')
        /* ③ 一条界面帧判据**在落成产品红之前**先分辨一次谁在前台——这是那三条红的直接修法；
         *    只读不判（或只判不读）都不算接线。 */
        if (!/item\.state === 'failed' && frameEvidenceTitles\.has\(title\)/.test(dc)) bad.push('红之前不再分辨"这一格是不是取自界面帧"：焦点复查会替非界面帧的结论改账，或者反过来——两种都是替判据编因果')
        if (!/focusProbe\(`红之前·\$\{title\}`/.test(dc)) bad.push('界面帧判据的红不再交出"红之前谁在前台"这一行 ⇒ D-098/D-104/D-105 那一形又会只剩一句"没滑进屏"')
        /* ④ 第三个因是**当下**而不是履历：`uiDumpOnce` 里立与落两个方向都要写，只立不落等于把
         *    一次抢前台折成整轮的未跑（批 AL 点过名的"整轮一次性开关"那个毛病）。
         *    计数必须**限定在 `uiDumpOnce` 自己那段函数体里**——第一版在全文件数 `= true` / `= false`，
         *    把 `let` 声明那一行和 `focusProbe` 里那一对也算进去了，于是两支"删掉一处"的变异
         *    各删掉一处之后仍然 ≥2 ⇒ 判据没牙（`az-narrow-3.txt` 现读：变异自证 198/200）。
         *    块体按行首 `}` 收口，不用短懒惰窗（批 AX 那条排版教训）。 */
        const dumpBody = /function uiDumpOnce\(\) \{([\s\S]*?)\n\}/.exec(dc)
        if (!dumpBody) bad.push('取不到 uiDumpOnce 的函数体：帧归属那一判的接线没法数（这一条红先怀疑尺子，别急着改驱动）')
        else {
          const riseInDump = (dumpBody[1].match(/captureFocusForeign = true/g) ?? []).length
          const fallInDump = (dumpBody[1].match(/captureFocusForeign = false/g) ?? []).length
          if (riseInDump !== 2) bad.push(`帧归属那一判里"立起外来前台"写了 ${riseInDump} 处（要 2 处：不再尝试拉回 与 拉回后仍不是我们）——少一条，那一帧的"没读到"又会冒充产品缺陷`)
          if (fallInDump !== 2) bad.push(`帧归属那一判里"落回本应用"写了 ${fallInDump} 处（要 2 处：首帧就是我们的 与 拉回成功）——只立不落就是把一次抢前台写成整轮履历，后来的可信帧会被一起折掉`)
        }
        /* ⑤ 段名单与调用点取**差集**（C-112 那一族：计数不是证据）：名单上每一段都要在驱动里
         *    真有一个现场复查的调用点，少一段就点名是哪一段。 */
        const segLit = /const FOCUS_SEGMENTS = \[([\s\S]*?)\]/.exec(dc)
        if (!segLit) bad.push('段名单 FOCUS_SEGMENTS 不见了：那条覆盖判据没有权威名单可对')
        else {
          const names = [...segLit[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
          if (names.length < 5) bad.push(`段名单只有 ${names.length} 段（≥5 才覆盖界面走查 / 报告卡 / 设置页 / 面板进出）——名单缩了，覆盖判据会跟着变得"容易绿"`)
          for (const n of names) if (!dc.includes(`wakeGuard('${n}')`)) bad.push(`段名单上的「${n}」在驱动里没有对应的现场复查调用点：那一段的焦点永远读不到，而覆盖判据只会报 gap`)
        }
        /* ⑥ 焦点覆盖那一格也在汇总前进账（与批 AY 同一条规矩，**D5-T-292** 的适用面不是只对它自己）。
         * 锁认**路径标签集**而不是同一条字面量：两条路上调用点各带自己的名字（`'early'` / `'normal'`），
         * 少一条或标签写错都点名——上一批那条"调用点要 2 处"的教训在这儿再兑现一次。 */
        const focusBooking = [...new Set((dc.match(/bookFocusCoverage\('(normal|early)'\);/g) ?? []).map((s) => /bookFocusCoverage\('(\w+)'\)/.exec(s)[1]))]
        const needLabels = ['early', 'normal']
        const missLabels = needLabels.filter((l) => !focusBooking.includes(l))
        if (missLabels.length) bad.push(`焦点覆盖那一格缺这些路径标签的进账点：${missLabels.join(' / ')}（要 early 与 normal 各一次）——少一条，那条收场路径上它自己就是欠账`)
        else if (!/bookFocusCoverage\('early'\);\n  bookCaptureBooking\(\);\n  const v = reconcile\(\{/.test(dc)) bad.push('提前收场那条路的焦点进账不再紧邻汇总之前（同 D5-T-292 那一形：晚一步进账，这一格永远读不到）')
        else if (!/bookFocusCoverage\('normal'\);\nbookCaptureBooking\(\);\nconst verdict = reconcile\(\{/.test(dc)) bad.push('正常收场那条路的焦点进账不再紧邻汇总之前（同上）')
        /* ⑥b 提前收场那一路必须**只宣布不判**：把没走到的段报成红，就是把本轮的环境形状写成无条件禁令。
         * 两条合起来钉：那一支的守卫在、且它宣布的来历标签是 `not-run`（只查 "存在 'not-run')" 是恒真的——
         * 驱动里到处都在用它，那条锁等于没写）。 */
        if (!/if \(mode !== 'normal'\) \{\n    skipGroup\('界面段焦点覆盖/.test(dc)) bad.push('焦点覆盖那一格在提前收场那一路不再走"只宣布不判"那一支（要么判红、要么根本不进账——两种都把"没走到"写成了结论）')
        else if (!/skipGroup\('界面段焦点覆盖[^']*',\s*\['每段界面判据的现场复查都交出焦点，且红之前先分辨谁在前台'\],[^,]*,\s*'not-run'\);/.test(dc)) bad.push('焦点覆盖那一格在提前收场那一路不再按 `not-run` 这个来历入账，或者标题被提成变量喂进去（台账靠字面量数调用点：D5-T-263 同一族，`az-probe-full-1.txt` 就被这一形红过）')
        /* ⑦ 跨 App 那一段的离席是**预期内**的：置起与落下必须成对，只置不落等于让第 ⑮ 段之后
         *    整轮都不再有"外来前台"这个因。 */
        if (!/expectForeignFocus = true;\nconst safFlow = await runSafOcrFlow\(\);\nexpectForeignFocus = false;/.test(dc)) {
          bad.push('expectForeignFocus 不再是"进面板前置起、出来落下"这一对（写成单向 ⇒ 要么把跨 App 那六格自己折掉，要么让整轮失去第三个因）')
        }
        if (!/isOurFrame\(xml\)\)/.test(dc)) bad.push('帧归属那一判被摘掉：前台守卫失去唯一凭据（D5-T-074 那一族的底座）')
        if (!/safNav\.emptyFrames \+= 1/.test(safBody)) {
          bad.push('读树空帧不再计数：w37 那种"两条带都是空"的形状只能靠猜是采不到还是没换页')
        }
      }
      /* 批 AT 真正抓到的那一件不是"面板少了键盘那一格"，是**我写重复函数时学到的**：
       * 同一个 `.mjs` 里顶层 `function` 写两遍 ⇒ `node --check` 当场
       * `SyntaxError: Identifier 'imeShown' has already been declared`（合成样本上复现过），
       * 也就是驱动脚本**装载那一刻就死**。而这一层今天不解析 `device-check.mjs`
       * （只按文本读；`node --check` 只跑在变异副本上），所以这种错要等真机那一轮才响——
       * 烧掉的是一次要单独授权（`--allow-model` 一轮一授权）的窗口。
       * 判定住纯层（`judgeTopLevelNameCollisions`：六条固定输入 + 六支变异），这里只把真实名单
       * 递过去、念它的结果。基线当场量过（`android/*.mjs` 顶层那 15 份，不含 build/ 的一次性脚本）：
       * **656 个顶层声明 · 零重名** ⇒ 这条锁不是天生红的；`minFiles: 15` 钉的是"名单掉下去
       * 时『无重名』只是没在看"。 */
      const collisionSources = []
      for (const f of readdirSync(ctx.android).filter((n) => n.endsWith('.mjs')).sort()) {
        collisionSources.push({ file: f, src: stripComments(readFileSync(join(ctx.android, f), 'utf8')) })
      }
      const collisions = g.judgeTopLevelNameCollisions({ sources: collisionSources, minFiles: 15 })
      if (!collisions.ok) bad.push(collisions.note)
      /* 接线自己也进台账：这一格的消费点住在**探针身上**，删掉它不会让跑着的代码变，
       * 只会让"纯层有六条固定输入"这件事退化成"只测合成样本"。所以按文本自读一遍——
       * 变异改的是 tmp 里那份 ci-probe.mjs，跑的还是原来这份，于是这一句读得到缺失。 */
      if (!/judgeTopLevelNameCollisions\(\{ sources: collisionSources/.test(ctx.read('probes/probe-checks-device-build.mjs'))) {
        bad.push('顶层重名扫描的接线被删了：真实名单不再递进纯层，这条尺子从此只在合成样本上自证')
      }
      /* 批 AU（T-PARSE-1 档甲）：装载解析那道闸门的接线。四格各钉一件事——
       *  ① 闸门**跑不跑**它；② 跑的时候**三态分不分档**（缺口不拦、红才拦）；
       *  ③ 名单与判定**住不住纯层**（各抄一份 ⇒ 有一天会只有一份里少了那个文件）；
       *  ④ 步号**自不自洽**（`[x/6]` 数出来是 6 才叫六步——批 AE 把"四步"改"五步"时靠人记，
       *     这一批让门自己数：这是"多处一致的计数仍可能集体过期"那条的机器形状）。 */
      const gate = ctx.readFile(join(ctx.android, 'di-gate.cmd'))
      const pc = stripComments(ctx.read('parse-check.mjs'))
      if (!/parse-check\.mjs/.test(gate)) bad.push('di-gate.cmd 不跑装载解析这一步：驱动脚本装不装得起来又只能等真机那一轮才响（D5-T-277 / T-PARSE-1）')
      /* 作用域按**步体**切，不按整个 cmd 搜：本批给解析那一步也写了"if not errorlevel 2 if
       * errorlevel 1"，于是打"标记核对那一步压成一档"的老变异**没再变红**——它在别的段落里
       * 找到了同一句话。这是 `findGateStep` 存在的理由（见它的文档）。 */
      const parseStep = g.findGateStep({ gate, label: '[1/6] driver script parse check' })
      if (parseStep === null) {
        bad.push('装载解析那一步的步体切不出来（步号改名或整步被删）：这一格的分档从此没人核')
      } else {
        if (!/node "%ROOT%\\parse-check\.mjs"/.test(parseStep)) bad.push('装载解析那一步不再调用 parse-check：闸门里那句"解析"退成一行 echo')
        if (!/if not errorlevel 2 if errorlevel 1/.test(parseStep)) bad.push('装载解析那一步不再按三态分档：缺口（退 2，部分检出）会被当红拦下，或红（退 1）被当缺口放行')
      }
      const stepNums = [...gate.matchAll(/\[(\d+)\/(\d+)\]/g)]
      const stepTotals = new Set(stepNums.map((m) => m[2]))
      if (stepNums.length === 0) bad.push('di-gate.cmd 里数不到任何 [n/N] 步号：这条闸门的结构判据在空转')
      else if (stepTotals.size !== 1) bad.push(`di-gate.cmd 的步号分母不一致（${[...stepTotals].join('、')}）：改步数时漏改一处，产物里那句"N 步"就是假话（批 AE 那次的形状）`)
      else if (Number([...stepTotals][0]) !== stepNums.length) bad.push(`di-gate.cmd 印的是 ${[...stepTotals][0]} 步而实际数到 ${stepNums.length} 段：步号与段数对不上，读日志的人按分母找第几步会找不到`)
      if (!pc.includes("from './device-guard.mjs'")) bad.push('parse-check 不再从 device-guard 取名单与判定：口径抄回工具里，改天两处会各自漂（C-036）')
      /* 三格都按**形状**钉，不按"这个名字出现过"钉：名字在 import 那一句里也在场，
       * 只搜 `PARSE_TARGETS` / `judgeParseGate(` 的话，把消费点整段删掉照样绿
       * （本批四支变异没牙，两支就是这么露形的——"这条锁从没红过"不是它正确的证据）。 */
      if (!/for \(const rel of PARSE_TARGETS\)/.test(pc)) bad.push('parse-check 不再按 PARSE_TARGETS 那张表逐项取数：名单回到"盘上有什么就查什么"，被改名或漏提交的那一枚恰好是最该解析的')
      if (!/const v = judgeParseGate\(\{ checks, expected: PARSE_TARGETS \}\)/.test(pc)) bad.push('parse-check 的主路径不再把读数交给纯层判定：固定输入从此只测自证那一路，真树的结论是工具自己下的')
      if (!/const caught = bad\.exit !== 0 && verdict\.ok === false/.test(pc)) bad.push('parse-check 的自证不再要求"那份坏文件必须被判红"：解析器根本没工作时，这条闸门会永远全过')
      /* 名单里必须真的**含有**那三枚：形状钉住了"怎么取数"，这一格钉住"取的是哪份表"——
       * 有人把 PARSE_TARGETS 改成只剩两三个文件时，形状照样对。 */
      for (const need of ['device-check.mjs', 'device-guard.mjs', 'ci-probe.mjs']) {
        if (!g.PARSE_TARGETS.includes(need)) bad.push(`PARSE_TARGETS 里没有 ${need}：那枚驱动脚本回到"只有设备上才发现装不起来"那一格`)
      }
      /* 批 AP：来历的**透传形态**现在有两种（evidence 的 `item?.cause`、面板落点的
       * `mapPanelStepCause(…).cause`），每种都只该出现在它该在的地方——逐条数它们的位置，
       * 在下面的 `labelCheck` 之后（那里才有 labelCheck 可查；写在前面会踩 const 的暂时性死区，
       * 本仓已经第七次同形：wakeGuard / sourceEvidence / attr / panelWiring …）。 */
      /* 批 AI 的两处已在上面与"还原"同一支 `earlyBody` 一起判（同一个函数体不该抠两遍）：
       * finishEarly 必须打印 printRoundNotices()、调用点恰好 2 处、[来源] 只有一处 console.log、
       * 且 sourceEvidence 先以 let 声明——见本 facet 上面那段。 */
      /* ④ 许可表在场且形状对。缺 `expiresAt` 是最要紧的一格——永不过期的许可等于常备许可，
       *    而用户给的从来是"这一轮"；缺 `quote` 就说不出是谁批的。 */
      let allowance = null
      try { allowance = JSON.parse(ctx.readFile(join(ctx.repo, 'android/real-wipe-allowance.json'))) } catch { /* 下面按形状不合规报 */ }
      if (!allowance || !Array.isArray(allowance.entries)) {
        bad.push('android/real-wipe-allowance.json 读不出或 entries 不是数组：这张表读不出就等于谁都别想，但形状错本身必须响')
      } else {
        allowance.entries.forEach((e, i) => {
          for (const k of ['serial', 'model', 'grantedAt', 'expiresAt', 'scope', 'grantedBy', 'quote']) {
            if (e?.[k] === undefined) bad.push(`许可表第 ${i} 格缺 ${k}（缺 expiresAt＝常备许可，缺 quote＝说不出是谁批的）`)
          }
        })
      }
      /* 批 AL：未跑要说清是**哪一种**没跑。三件事各钉一处，缺一条分档就退化成"未跑 23"那种
       * 没人能读的数：① 三个吃 `captureFailed` 的纯函数在 invalid 那一支自带 `cause: 'capture'`
       *    （来历由判定给，不由文案猜）；② `skipGroup` 收第四参数、`evidence` 把 `item.cause` 透下去；
       *    ③ 汇总那条 `[采证分档]` 必须由 `judgeCaptureAttribution` 算出来，不许就地拼句子。 */
      for (const [name, label] of [['judgePresence', '读到没有'], ['coverList', '覆盖缺项'], ['judgeAbsence', '该不在场']]) {
        const bodyOf = (n) => {
          const m = new RegExp(`export function ${n}\\([\\s\\S]*?\\n\\}`).exec(dgSrc)
          return m ? m[0] : ''
        }
        const body = bodyOf(name)
        if (!body) bad.push(`device-guard 里读不到 ${name} 的定义体（分档标签没处贴了）`)
        else if (!/cause: 'capture'/.test(body)) {
          bad.push(`${name}（${label}那一面）的 invalid 分支不再带 cause: 'capture'：未跑的来源又只能靠文案猜，汇总分档随之失真`)
        }
      }
      if (!/function skipGroup\(name, judgments, why, cause\)/.test(dc)) bad.push('skipGroup 不收来历标签（第四参数没了）⇒ 冻结折走的格与"没许可 / 没做过"混成一档')
      if (!/item\?\.cause/.test(dc)) bad.push('evidence 不再把判定给出的 cause 透给 skipGroup：分档只能全部落到"其它来历"那一档')
      if (!/judgeCaptureAttribution\(\{[^\n]*staleFrames: staleTreeFrames[^\n]*groups: skippedGroups[^\n]*skippedTotal:/.test(dc)) {
        bad.push('汇总里的采证分档不再由纯函数算（就地拼句子的话，归因那半句又可以凭感觉写，C-045 那条就白立了）')
      }
      /* 批 AO：分档与末行那两个未跑数是同一个分母的两种说法（宣布过的格子 / 期望集里没跑到的格子），
       * 谁也不许假装自己就是全部分母——w28 那轮差的正是没人宣布的 `D-135`，靠读的人对两行数字才发现。 */
      if (!/printRoundNotices\(verdict\)/.test(dc) || !/printRoundNotices\(v(?:, \{ early: true \})?\)/.test(dc)) {
        bad.push('分档拿不到台账对账的未跑条数（`printRoundNotices` 两支出口有一支不传 verdict）：那句"未跑共 M 格"就再也对不上末行的"未跑 N"')
      }
      const tallyOrder = /const verdict = reconcile\(\{[\s\S]{0,400}?\}\);\s*\n\s*printRoundNotices\(verdict\)/.test(dc)
      if (!tallyOrder) bad.push('正常收场路径不再"先对账、再打宣告"：分档那行会拿到 null 而未跑条数根本不在（打印顺序没变，改的是计算时机）')
      /* 批 AO：`D-135` 那格的守卫是 `!emulatorMode`，两支都不进就走成了没人宣布的欠账；
       * 现在按"谁没跑谁说"补了 else 那一支。这条锁要认的是**这一处调用内部**按模式分岔——
       * 所以匹配在遇到 `);` 时就停（否则后面那段 `canRestoreUi` 的宣布里也有 `emulatorMode`，
       * 窗口一松就把变异读成"仍然在场"，第一版就是这么漏的）。 */
      if (!/skipGroup\('真机 prefs 回写那一格（有凭据的许可）',(?:(?!\);)[\s\S])*?emulatorMode/.test(dc)) {
        bad.push('真机 prefs 那一格在模拟器走法下又没人宣布了（w28 照出来的那条欠账回来了）：它不进账、也没人宣布，只在汇总留一句 [!]')
      }
      if (!/\[采证分档\]/.test(dc)) bad.push('本轮不再打印 [采证分档]：读数回到"未跑 N 格"这种没人能读懂的形状')
      /* 批 AM：判红那一行只该念红线本身，整条读数（含分母）在上一行已经印过；两处都用 `note`
       * 的话，一行两千字而分档格子清单反而被挤到看不见的地方。 */
      if (!/attr\.reasons\.join/.test(dc)) bad.push('采证分档的 `[!]` 行不再单念红线（`reasons` 没被用）：读数与红线混成一句，长轮次里没人读得完')
      /* 名字与标签是一对：组名写着"本轮采集失效"却没有 `cause`，分档会静默少算一类——
       * 而那正是这批要修的东西（读数与来历对不上，比没读数更坏）。 */
      for (const m of dc.matchAll(/skipGroup\('([^']*)（本轮采集失效）'/g)) {
        const call = dc.slice(m.index, m.index + 900)
        if (!/'capture'\s*\)/.test(call)) {
          bad.push(`未跑组「${m[1]}」名字上写着采集失效、却没带 cause: 'capture' ⇒ 分档会把它静默算进"另一种没跑"，读数与来历对不上`)
        }
      }
      const attr = g.judgeCaptureAttribution({ staleFrames: 1, groups: [{ judgments: ['甲'], cause: 'capture' }, { judgments: ['乙'], cause: 'not-run' }] })
      if (attr.capture.length !== 1 || attr.other.length !== 1 || !attr.ok) {
        bad.push(`采证分档纯函数自己数错了（capture=${attr.capture.length} other=${attr.other.length} ok=${attr.ok}）：汇总那行只是它在念，错了就一起错`)
      }
      const attrBare = g.judgeCaptureAttribution({ staleFrames: 1, groups: [{ judgments: ['甲'], cause: 'capture' }, { judgments: ['乙'] }] })
      if (attrBare.ok || attrBare.untagged.length !== 1) {
        bad.push('折进未跑却不标来历的那一格不再判红了：分档读数掺进"来历不明"就没人能核对，而这正是批 AM 要堵住的那一格')
      }
      /* 批 AM ①：词表只许住一处。四个档的**名字**（合法标签集）与**给人看的那半句中文**都出自
       * `SKIP_CAUSES`——device-check 再抄一份的话，改一处漂一处，而汇总的读数会两边都"看起来对"。 */
      if (!/export const SKIP_CAUSES = \{/.test(dgSrc)) {
        bad.push('device-guard 里的 SKIP_CAUSES 词表不见了（来历合法集没了唯一权威，标签开始各写各的）')
      }
      for (const k of ['capture', 'not-run', 'no-permission', 'no-basis']) {
        if (!new RegExp(`^\\s*'?${k}'?:`, 'm').test(dgSrc.slice(dgSrc.indexOf('export const SKIP_CAUSES')))) {
          bad.push(`SKIP_CAUSES 少了 '${k}' 这一档：宣布点里还在用它的那些格子会被算成"词表外来历"`)
        }
      }
      if (/const SKIP_CAUSES/.test(dc)) bad.push('device-check 又抄了一份来历词表（两处定义就会两处漂移，C-036）')
      /* 批 AM ②：每个宣布点都得标来历——**静态**数，不等真机。上一批只有运行时那条红线，
       * 于是"漏标"这件事必须上一次设备轮才响；这把尺子在 CI 上就能点名是哪几处。 */
      const labelCheck = g.judgeSkipCauseLabels({ source: dc })
      if (!labelCheck.ok) bad.push(`未跑宣布点没全部标上来历：${labelCheck.note}`)
      /*  floor 打的是"尺子还看得见人"：函数改名或整段消失时 sites 会掉到 0，
       *  而"大家都没宣布"从来不是真的——那种形状必须由这条红线说破（批 AD 的同一口径）。 */
      if (labelCheck.sites < 20) bad.push(`只扫到 ${labelCheck.sites} 处 skipGroup 调用点（本轮应有 20 处以上）：是宣布点真的少了，还是这把尺子认不出它们了`)
      /* 两种透传形态各自只该有一处：谁把 `item?.cause` 抄到别的宣布点上冒充"判定给的"，
       * 或者把面板查表那一句抄成字面量（那就不再接着表走），这里都数得出来。 */
      const fwd = labelCheck.byForward ?? {}
      if (fwd['判定透传'] !== 1) bad.push(`判定透传（item?.cause）数到 ${fwd['判定透传'] ?? 0} 处（应恰好 1 处：只有 evidence 那一支）：evidence 的出口多一处，就是有人把"判定给的"抄成了自己的`)
      if (fwd['面板落点查表'] !== 1) bad.push(`面板落点查表（mapPanelStepCause(…).cause）数到 ${fwd['面板落点查表'] ?? 0} 处（应恰好 1 处：第 ⑮ 段那个 gap 出口）：改成写死字面量，就等于把面板的来历从表里搬了出来（C-036）`)
      /* 批 AM ③：自己会交 invalid 的判定必须自带来历，否则 `evidence` 透下去的就是空的。 */
      const invCover = g.judgeInvalidCauseCoverage({ source: dgSrc })
      if (!invCover.ok) bad.push(`判定交出的 invalid 没配齐来历：${invCover.note}`)
      if (invCover.producers < 7) bad.push(`只数到 ${invCover.producers} 处 invalid 分支（摘掉重启判定后本轮应有 7 处、全在 judgeCleanupScope）：这个判定的形状变了，覆盖检查跟着变瞎`)
      /* 属性取法单一权威（2026-11-12 会话内驱动器真踩了一次）：uiautomator 在属性值含双引号时改用单引号
       * 包裹，只认双引号的读法会把整段读成空串。纯层批 BF 就修好了，可 device-check 里还留着第二份
       * `attr()`（读 EditText 的 text）⇒「追问载荷读回逐字相等」那一格在输入含双引号时会假红。
       * 这里钉两侧：纯层导出那一处、调用点委托那一处；谁再抄一份正则回来就红。 */
      if (!/export function readFrameAttr\(tag, name\) \{/.test(dgSrc)) {
        bad.push('device-guard 不再导出 readFrameAttr：两种引号包裹形式的取法没了唯一权威（C-036）')
      }
      if (!/const readAttr = readFrameAttr/.test(dgSrc)) {
        bad.push('parseFrameNodes 不再用导出的那一处取属性：帧解析与 EditText 读法会各走一套口径')
      }
      if (!dc.includes('readFrameAttr,')) bad.push('device-check 没把 readFrameAttr 接进来（委托无从发生）')
      if (!/function attr\(tag, name\) \{\s*return readFrameAttr\(tag, name\);?\s*\}/.test(dc)) {
        bad.push('device-check 的 attr() 不再委托 readFrameAttr：含双引号的输入框会被读成空串，「字有没有落地」那一格假红')
      }
      /* 拉回的二进制必须**先证读全、再判产品**（2026-11-13 真机轮：D-095 报红，事后查是我们的
       * `exec-out run-as cat` 只拿回 9351/35093 字节 —— 非 root 真机上读大二进制会截短。
       * 旧的顺序读法在截断缓冲上照样解得出前几条，于是"我们没读全"被记成"包里缺件"＝产品假红。
       * 这四条钉的是同一件事的四个面：读器存在、诊断包走它、不完整时走 no-basis、不把份数写死。 */
      if (!/function readZipCentral\(buf\) \{/.test(dc)) {
        bad.push('zip 的中央目录读器不在场：顺序走本地文件头会在被截短的缓冲上悄悄交出前几条 ⇒「这一侧没读全」又变成产品红')
      }
      if (!/const bundleZip = readZipCentral\(bundleBytes\)/.test(dc)) {
        bad.push('D-095 不再走中央目录读器：真机截短那一种失效重新变成"没有信号的假红"')
      }
      if (!/skipGroup\('诊断包内容核对（拉回的字节不是完整包）'/.test(dc)) {
        bad.push('拉回不完整时不再单独按 `no-basis` 宣布：省掉那一档就等于把"读不到"判成"产品缺件"（C-040）')
      }
      /* 🔴 既有漏格补口（2026-11-13 全量变异链照出，来自 c4fc57b，不是 CT-1-f 造成）：
       * 上面只守了**第二个** skipGroup（拉回不完整），**第一个**（没有可核对的包 / 读不回字节）没人守 ⇒
       * 那支"把标题名单清空"的变异恒不红，而它当时 expect 写的是 frame-geometry（那把尺根本不读这份名单）。
       * 台账靠字面量数调用点（D5-T-263 同一族），名单被提成变量或清空都必须红。 */
      if (!/skipGroup\('诊断包内容核对（没有可核对的包，或包读不回字节）',\s*\['真机诊断包内每份 JSON 仍可解析且标注已脱敏'\],/.test(dc)) {
        bad.push('没有可核对的包时那一格不再按字面标题宣布未跑：D-095 会变成一笔没人解释的欠账（名单清空或提成变量都算）')
      }
      if (/bundleDocs\.length === 5/.test(dc)) {
        bad.push('又把「5 份文档」当产品承诺写死：两路生成器的清单本来就不同（本机那份有 entries/missing，引擎那份现读没有 entries 键）')
      }
      /* 2026-11-18（D5-T-426 第二修）：冻结判据的像素证据只许覆盖应用内容区。
       * 两轮真机各 23 帧"树不变 + 屏在变"逐字相同，实测变化像素全在状态栏（充电电池 / 时钟）——
       * 这些是系统画的、不进本应用树，不是"树陈旧"的证据。四件事一起钉：带宽现读、真的裁、
       * 取证走 raw、读不到/越界时退回整屏（保守方向，不放开冻结判据）。 */
      if (!/function statusBarBandPx\(\) \{/.test(dc)) {
        bad.push('状态栏带宽的测量函数不在场：指纹只能拿整屏像素，系统栏动画会继续冒充"屏在变"（D5-T-426 复现）')
      }
      if (!/const band = Math\.min\(statusBarBandPx\(\), h\);/.test(dc)) {
        bad.push('指纹不再从 StatusBar 窗口高度现取带宽（写死或不算都算）：系统栏动画重新计入像素证据')
      }
      if (!/const off = hdr \+ band \* w \* 4;/.test(dc)) {
        bad.push('指纹不再按状态栏高度下移起点：整屏哈希回潮，冻结判据在静止页面上也会成立')
      }
      if (!/return crypto\.createHash\('sha1'\)\.update\(raw\.subarray\(off\)\)/.test(dc)) {
        bad.push('指纹算出了起点却没真的裁掉那一段（仍哈希整屏）：看着像修好，读数不会变')
      }
      if (!/function screenFingerprint\(\) \{\n  try \{\n    const raw = execFileSync\(ADB, \['-s', serial, 'exec-out', 'screencap'\], \{/.test(dc)) {
        bad.push('指纹取证不再走 raw screencap（回到 PNG 就不得不出整屏）：裁带无从发生')
      }
      /* 2026-11-18：三处"够不着"的到达路径（两轮真机同形，卡 / 入口都在场，尺子方向或展开状态不对）。 */
      if (!/for \(let i = 0; i < 8 && !capFrame\.includes\('本机能力清单'\); i\+\+\) \{\n  swipeUp\(capSize, 0\.5\);/.test(dc)) {
        bad.push('能力清单那一格的滚动方向不再是向上（swipeDown 在页顶反弹）：D-009 会回到"够不着"的假红')
      }
      if (!dc.includes("const modelsEntryFrame = await reveal('打开模型与接入'") || !dc.includes("findNodes(modelsPageFrame, '模型接入'")) {
        bad.push('模型服务入口不再按新入口定位：P6.3 设置页改造后 D-128 会停在找不到入口')
      }
      if (dc.includes('ensureModelChannelOpen') || dc.includes('展开模型通道')) {
        bad.push('设备驱动仍尝试打开已下架的「模型通道」卡：会把新设置页误报成缺入口')
      }
      if (!/const manifestCountM = xml\.match\(\/共 \(\\d\+\) 条声明\/\)/.test(dc)) {
        bad.push('只读能力清单那一格不再读收起态的条数行（展开后它会消失）：D-154 会停在 2/3')
      }
      if (!/for \(let countTries = 0; countTries < 3 && !xml\.match\(\/共 \(\\d\+\) 条声明\/\); countTries\+\+\)/.test(dc)) {
        bad.push('只读能力清单的条数行没有有界寻数：reveal 停在开关时 D-154 会回到"计数行不在场"的假红')
      }
      if (!/const manifestCover = await coverReveal\(manifestRequired, \{ maxSwipes: 6, ratio: 0\.25, from: xml \}\);/.test(dc)) {
        bad.push('只读能力清单的覆盖扫描不再从收起帧起（条数行只存在于那一帧）：展开后再扫就永远缺条数')
      }
      /* 2026-11-18 复验轮（同一族：到达位置 / 点按漂移把三分之二的格连坐）——四件事各钉一条。 */
      if (!/for \(let topTries = 0; topTries < 8 && findNodes\(xml, IMPORT_ENTRY_LABEL, \{ exact: true \}\)\.length === 0; topTries\+\+\) \{/.test(dc)) {
        bad.push('切到「分析」后不再先滚回页顶：列表带着上一屏位置时，D-045 会把"没在首帧"报成产品缺入口')
      }
      if (!/if \(menuHits\.length === 0 && findNodes\(xml, '继续追问', \{ exact: true \}\)\.length > 0\) \{/.test(dc)) {
        bad.push('⋯ 菜单的"点后验开 + 误进聊天则退回重试"被摘掉：点按漂移时整条 ⑫ 段会跟着走偏')
      }
      if (!/xml\.match\(\/答案取自本仓事实账本\|与那份报告同一套算法\|没有额外调用能力\//.test(dc)) {
        bad.push('追问回答的认标回到旧引擎词或用户气泡标（现屏不可作为助手答复）：回答在屏上也会被判"没回答"')
      }
      /* 2026-12-03（B1）：模型报告 ~106s、模型追问不携带事实账本同源声明——采样窗与到达判据
       * 各钉一条，并用纯层函数正反两试。 */
      if (!/for \(let i = 0; i < 480; i\+\+\) \{\s*if \(!allowModel && i >= 30\) break;/.test(dc)) {
        bad.push('报告卡采样窗不再按模型/规则分档（本机详尽模型报告需更长等待，480 帧窗才覆盖真机耗时）')
      }
      if (!dc.includes('if (i % 15 === 14 && history.known)') || !dc.includes('countNow > history.count')) {
        bad.push('报告等待不再轮询归档新增：慢报告会被固定采样窗误判成没出来')
      }
      if (!/if \(!bodyFound\) \{\s*skipGroup\('报告正文节点形态（未采到正文）'/.test(dc)) {
        bad.push('D-069 未采到正文时仍会拿流式预览树判红：三态口径与 D-070 分家')
      }
      if (!/for \(let i = 0; i < 3 && chartCaptionOf\(chartFrames\) === null; i\+\+\) \{/.test(dc)) {
        bad.push('图表标题没有有界并帧（revealSweep 停在段标题那帧，D-066 假红）')
      }
      if (!/const answerMarksBefore = countFollowupEvidenceMarks\(xml\)/.test(dc)
        || !/for \(let i = 0; i < 60; i\+\+\) \{\s*await new Promise\(\(r\) => setTimeout\(r, 3000\)\);/.test(dc)
        || dc.includes('if (!allowModel && i >= 20) break;')
        || !/const lateFrame = uiDump\(\)/.test(dc)
        || !/judgeFollowupArrival\(\{/.test(dc)
        || !/recordSeen\('追问在界面上得到回答', arrival\.ok/.test(dc)) {
        bad.push('追问到达仍绑确定性文案或等待窗没有统一 60 轮（规则答复也可能在 60 秒后才落屏）')
      }
      if (!/stageProgressOf\(xml\)/.test(dc)) {
        bad.push('报告等待段没有进度气泡取证（T-STRAGENT-HOST-PORTS-1 又只剩口头结论）')
      }
      const arrivalCases = [
        [g.judgeFollowupArrival({ before: 0, after: 1, allowModel: true }).ok, '模型答复到达应算到达'],
        [g.judgeFollowupArrival({ before: 0, after: 1, deterministicTag: '答案取自本仓事实账本' }).ok, '确定性答复到达应算到达'],
        [g.judgeFollowupArrival({ before: 1, after: 1, allowModel: true, evidenceBelowQuestion: true }).ok, '答复行在问题气泡下方应算到达'],
        [g.judgeFollowupArrival({ before: 1, after: 1, allowModel: true }).ok === false, '无新增应算未到达'],
        [g.judgeFollowupArrival({ before: 0, after: 1 }).ok === false, '非模型无声明应算未认领'],
      ]
      for (const [ok, what] of arrivalCases) if (!ok) bad.push(`judgeFollowupArrival 行为不对：${what}`)
      if (g.judgeFollowupArrival({ before: 1, after: 1, evidenceBelowQuestion: true }).arrived !== true
        || g.judgeFollowupArrival({ before: 1, after: 1 }).arrived !== false) {
        bad.push('judgeFollowupArrival 的 arrived 与 ok 不一致（下游 D-080 门会用 arrived 判"有没有新答复帧"）')
      }
      const purityCases = [
        [g.judgeFollowupPurity({ frame: '<hierarchy><node text="topstore" bounds="[0,100][100,200]"/><node text="好的，用户现在提到topstore，我需要回顾之前的对话。" bounds="[0,220][100,400]"/></hierarchy>', question: 'topstore', arrived: true }).state, 'failed', '追问过程稿必须判红'],
        [g.judgeFollowupPurity({ frame: '<hierarchy><node text="topstore" bounds="[0,100][100,200]"/><node text="West 门店 2026-02 销售额为 760 万元。" bounds="[0,220][100,400]"/></hierarchy>', question: 'topstore', arrived: true }).state, 'passed', '干净追问回答必须判绿'],
        [g.judgeFollowupPurity({ frame: '', question: 'topstore', arrived: false }).state, 'invalid', '没有新回答帧必须未跑'],
      ]
      for (const [got, want, what] of purityCases) if (got !== want) bad.push(`judgeFollowupPurity 行为不对：${what}（实得 ${got}）`)
      if (!dc.includes("record('追问回答不含过程性续写推理', followupPurity.ok, followupPurity.note)")) {
        bad.push('D-175 没有真实进账：追问过程稿会再次冒充回答')
      }
      const frameWithAnswer = '<node text="topstore" bounds="[0,100][200,200]"/><node text="数字证据：Insufficient（证据不足）" bounds="[0,300][900,340]"/>'
      const frameNoAnswer = '<node text="topstore" bounds="[0,100][200,200]"/><node text="接着这份报告问一句…" bounds="[0,500][900,560]"/>'
      if (g.evidenceBelowQuestionOf(frameWithAnswer, 'topstore') !== true) bad.push('evidenceBelowQuestionOf 认不出问题下方的答复证据行')
      if (g.evidenceBelowQuestionOf(frameNoAnswer, 'topstore') !== false) bad.push('evidenceBelowQuestionOf 把输入框提示当成答复行')
      if (g.chartCaptionOf('text="结构分布 · 门店销售额"') !== '结构分布 · 门店销售额') {
        bad.push('chartCaptionOf 取不到图标题')
      }
      if (g.stageProgressOf('<node text="正在分析"/>') !== '正在分析') {
        bad.push('stageProgressOf 认不出「正在分析」气泡')
      }
      if (g.stageProgressOf('<node text="智能体正在分析…"/>') !== '') {
        bad.push('stageProgressOf 把按钮「智能体正在分析…」当成进度气泡')
      }
      if (g.stageProgressOf('<node text="工具调用 · 第 1/3 章：汇总"/>') === '') {
        bad.push('stageProgressOf 认不出「工具调用」阶段')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['device-check / run-check / launcher 三侧都接了判据，三条旧缺陷形态不在场，且重启与清场的取证通道各归各的', '真机清场：备份先于许可 · 提前收场与正常收场两条路径都还原 · externalAdmission 只从五件闸折出 · 许可表七键齐（含到期时刻与原话）', '未跑分档：词表只住 SKIP_CAUSES · 每个宣布点都标来历（静态数） · 判定自带的 invalid 也配 cause · 汇总的 [采证分档] 由 judgeCaptureAttribution 算', '界面帧属性取法只住 readFrameAttr 一处：帧解析与 EditText 读法都委托它（两种引号包裹形式不再各写一遍）', '冻结像素证据只覆盖内容区：状态栏带宽现读、裁掉后哈希、越界退回整屏；三处到达路径（能力清单向上 / 模型通道先展开 / 条数读收起态）各有字面锁'],
      }
    },
  },
  {
    id: 'input-safety',
    title: '批 Y 打字安全子集（T-INPUTSAFE-1）：input text 的实参会被设备 shell 再解析一次，裸发点必须只有一处、在闸门出口里、且实参只能是字面量',
    run: async (ctx) => {
      const bad = []
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      /* ① 出口只有一个：全仓扫 `.mjs`，数裸的 ['shell','input','text', X]。
       *    注释先剥掉——文档里也写着这个形状，不剥会把例子当调用点。
       *    探针自己也要跳过：**变异定义里就写着一条裸发的字符串**（那正是它要制造的缺陷形状），
       *    不跳过的话这条判据会把尺子自己的样本数成调用点（本轮首跑就是这么红的）。 */
      const raw = []
      const walk = (dir) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          if (e.name === 'build' || e.name === 'node_modules' || e.name === 'probes' || e.name.startsWith('.')) continue
          if (e.name === 'ci-probe.mjs' || e.name === 'crlf-probe.mjs') continue
          const p = join(dir, e.name)
          if (e.isDirectory()) walk(p)
          else if (e.name.endsWith('.mjs')) {
            const src = stripComments(readFileSync(p, 'utf8'))
            for (const m of src.matchAll(/\[\s*'shell',\s*'input',\s*'text'\s*,\s*([^\]]+?)\s*\]/g)) {
              raw.push({ file: relative(ctx.android, p).replace(/\\/g, '/'), arg: m[1].trim() })
            }
          }
        }
      }
      walk(ctx.android)
      /* 批 AD：出口里发的是归一化之后的那一串（`norm.canonical`），不是收到的原话。认这种形状，
       * 但**只在那处出口真的按 normalize → inputSafety(canonical) 排过序**时才认——顺序对不对由
       * 下面的 gateNormalizes 折给纯层判，不靠注释。 */
      const dc = stripComments(ctx.read('device-check.mjs'))
      const gateBody = /function typeText\(payload, where\) \{([\s\S]*?)\n\}/.exec(dc)
      const gateNormalizes = Boolean(gateBody) &&
        /const norm = normalizeForTyping\(payload\)/.test(gateBody[1]) &&
        /inputSafety\(norm\.canonical\)/.test(gateBody[1]) &&
        gateBody[1].indexOf('normalizeForTyping(') < gateBody[1].indexOf('inputSafety(')
      /* 批 CW-3：守卫从"只查 device-check 那一个文件"改成**按发字的那个文件逐个查顺序**。
       * 原来那写法在全仓只有一处打字点时没问题，但产物侧探针是第二处**合法**的发字点
       * （它必须从界面植 Key——盘上那份是密文，手写进去解不开，绕开界面就等于没验这条链）。
       * 继续只查 device-check，就等于给第二处开了免检通道，而这条锁的名字恰好是
       * "闸门只在常走那处生效＝另一处免检"——所以这里必须把射程扩到"每一处"，
       * 而不是把探针加进豁免名单（豁免名单是反方向的债：见门禁口径自审那条）。 */
      const guardCache = new Map()
      const fileGuardsOrder = (name) => {
        if (!guardCache.has(name)) {
          const src = stripComments(ctx.read(name))
          const at = src.indexOf('normalizeForTyping(')
          const safe = src.indexOf('inputSafety(')
          guardCache.set(name, at >= 0 && safe >= 0 && at < safe)
        }
        return guardCache.get(name)
      }
      const canonicalSites = raw.filter((h) => h.arg === 'norm.canonical').length
      const unguardedSites = raw.filter((h) => h.arg === 'norm.canonical' && !fileGuardsOrder(h.file))
      const inGate = raw.filter((h) => h.arg === 'payload'
        || (h.arg === 'norm.canonical' && gateNormalizes && fileGuardsOrder(h.file))).length
      /* 批 CT-1-f 第五片补宽：实参是**带逗号的字面量**时（'store,month,sales' 这种 CSV 行），旧的
       * `[^,)]+` 会在第一个逗号处截断，把合法的字面量调用读成"喂变量"——那是罚合法形状。
       * 现在先整段吃一对单引号里的内容，吃不到才退回"到逗号或右括号为止"。
       * 🔴 判据强度一字未放宽：喂变量那三支靶照旧红（'a9RowOf(i' 那种残片仍然过不了字面量那道），
       *    而"一处打字点都没扫到"仍然是红（typeSites === 0）。 */
      const typeCalls = [...dc.matchAll(/typeText\(\s*('[^']*'|[^,)]+)/g)].map((m) => m[1].trim())
        .filter((a) => a !== 'payload' && a !== '')
      const literalCalls = typeCalls.filter((a) => /^'[^']*'$/.test(a)).length
      const v = g.judgeInputCallSites({
        rawSites: raw.length, inGateSites: inGate, typeSites: typeCalls.length, literalTypeSites: literalCalls,
        canonicalSites, gateNormalizes,
      })
      if (!v.ok) bad.push(`打字调用点形状不符：${v.why}（裸发点 ${JSON.stringify(raw.map((h) => `${h.file}:${h.arg}`))} · 出口调用 ${JSON.stringify(typeCalls)}）`)
      if (unguardedSites.length) {
        bad.push(`${unguardedSites.length} 处发的是归一化变量，但**它自己那个文件**里没有"先 normalizeForTyping 再 inputSafety"的顺序：${unguardedSites.map((h) => h.file).join(' / ')}——闸门只在别处生效，这一处免检`)
      }
      /* ② 闸门本体：那条"不发"的分岔与它的记账都必须在场。只查有没有这行 log 是不够的——
       *    包进 `if (false)` 就既留着代码又永远不发不出去也什么都不记。 */
      if (!/if \(!verdict\.safe\) \{/.test(dc)) bad.push('typeText 里"不发"那一支不在了：闸门退化成一句日志')
      if (/if \(false && !verdict\.safe\)/.test(dc)) bad.push('闸门的"不发"被写成恒不触发：载荷照发，日志照打，看着比没有还像有')
      if (!/const typed = typeText\('topstore'/.test(dc)) bad.push('那处打字不再走唯一出口（裸 adb input text 回来了）')
      if (!/record\('追问载荷只走安全子集/.test(dc)) bad.push('闸门放行与否不再进台账：拒发与发出在产物里长得一模一样')
      /* 批 Z（T-READBACK-1）：闸门放行 ≠ 字进了框。这三处接线断任何一处，`D-134` 就成空转。 */
      if (!/const editorsBefore = editorTexts\(xml, box\);/.test(dc)) {
        bad.push('送字**之前**的读数不再采：没有基线，"读到 hint 原文"会被写成"读到了载荷"')
      }
      if (!/const readback = judgeTypedReadback\(\{/.test(dc)) bad.push('读回判定不在了：闸门放行被当成"字进了框"')
      if (!/record\('追问载荷读回逐字相等/.test(dc)) bad.push('读回结果不进台账：D-134 这一格空转')
      /* ③ 这条判据自己不许变成空转：扫不到任何裸发点时上面第①段会红，这里再钉一次
       *    "数到的是 1 处而不是 0 处"（读不到不等于没有，C-023 同一口径）。 */
      if (raw.length === 0) bad.push('本轮一个打字点都没扫到：这条判据在空转，先确认动线还在不在')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `全仓 ${raw.length} 处裸发点全在闸门出口里（顺序按**发字所在的那个文件**逐个查，不是只查 device-check），出口 ${typeCalls.length} 处调用实参均为字面量`,
          '闸门"不发"分岔 + 台账记账在场；分类逐类报的固定输入见 device-guard 那本账',
        ],
      }
    },
  },
  {
    id: 'frame-stability',
    title: '稳定帧与 stale-ref（MA-3.3）：树/内容哈希分开、黑帧有宽限、重定位不按坐标猜',
    run: async (ctx) => {
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const bad = []
      const check = (ok, message) => { if (!ok) bad.push(message) }
      const node = (over = {}) => ({
        rid: 'r1', class: 'Button', text: 'Go', desc: '', clickable: true,
        enabled: true, checked: false, bounds: '[1,2][3,4]', subtreeLabels: ['Go'], ...over,
      })
      const base = node()
      const moved = node({ bounds: '[11,22][33,44]' })
      const changed = node({ text: 'Stop' })
      const h1 = g.frameHashes([base]); const h2 = g.frameHashes([moved]); const h3 = g.frameHashes([changed])
      check(h1.treeHash !== h2.treeHash, '树哈希没带几何：屏在动也会被读成稳定')
      check(h1.contentHash === h2.contentHash, '内容哈希带了几何：纯位移被读成内容变化')
      check(h1.contentHash !== h3.contentHash, '内容哈希漏了文本：改文案仍被读成同内容')
      const tracker = new g.FrameStabilityTracker()
      check(tracker.push({ nodes: [base] }).state === 'moving', '稳定器首帧就报稳定：稳定帧阈值失效')
      check(tracker.push({ nodes: [base] }).state === 'stable', '连续两帧相同未报稳定')
      check(tracker.push({ nodes: [moved] }).state === 'content-stable', '只动几何未落 content-stable')
      const black = { bytes: 6000, brightRatio: 0, meanLuma: 0 }
      const bt = new g.FrameStabilityTracker({ blackFrameGrace: 2 })
      check(bt.push({ nodes: [base], pixels: black }).state === 'black-grace', '黑帧没有进入宽限档')
      check(bt.push({ nodes: [base], pixels: black }).state === 'black-grace', '黑帧宽限第二次就提前判黑')
      check(bt.push({ nodes: [base], pixels: black }).state === 'black', '黑帧超过宽限仍没判黑')
      check(new g.FrameStabilityTracker().push({ nodes: null }).state === 'unreadable', '树读不到仍下稳定结论')
      const ref = g.captureStableRef(base, [base])
      check(g.captureStableRef({ ...base }, [base])?.occurrence === 0, 'findNodes 投影副本捕不到稳定引用（运行层 ref 会恒为 null）')
      check(g.relocateStaleRef(ref, [moved]).state === 'relocated', 'bounds 变化后稳定引用不能重定位')
      check(g.relocateStaleRef(ref, [changed]).state === 'missing', '稳定身份缺失时仍按坐标/下标猜中')
      const d1 = node({ rid: '', text: 'Same' }); const d2 = node({ rid: '', text: 'Same', bounds: '[11,22][33,44]' })
      const dupRef = g.captureStableRef(d2, [d1, d2])
      check(dupRef?.occurrence === 1 && g.relocateStaleRef(dupRef, [d1, d2]).node === d2, '同身份多项未按捕获序号消歧')
      check(g.captureStableRef({ ...d2 }, [d1, d2])?.occurrence === 1, '同身份多项的投影副本捕错序号')
      check(g.relocateStaleRef({ ...dupRef, occurrence: 9 }, [d1, d2]).state === 'ambiguous', '序号越界仍强行点一颗')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['树/内容哈希分离 · 连续帧稳定 · 黑帧宽限 · 唯一/序号/歧义/缺失四态重定位'],
      }
    },
  },
  {
    id: 'frame-stability-wiring',
    title: '稳定帧设备接线（MA-3.3）：纯层必须真到取帧、快门与点击路径，不能只活在 export',
    run: (ctx) => {
      const dc = stripComments(ctx.read('device-check.mjs'))
      const bad = []
      for (const need of [
        'FrameStabilityTracker, captureStableRef, relocateStaleRef,',
        'if (xml) lastDumpXml = xml;',
        "shotFrameTracker.push({ nodes: parseFrameNodes(lastDumpXml), pixels: stats })",
        'ref: captureStableRef(node, parseFrameNodes(frame))',
        'const relocated = relocateCurrent(ref, latest, where);',
        "currentActionPoint(studioRef, studioEntry, 'studio-before-tap')",
        'const readAppFileWhenReady = (rel, { attempts = 6, delayMs = 500 } = {}) => {',
        'readAppFileWhenReady(`files/export/${zipName}`, { attempts: 6, delayMs: 500 })',
        'for (let i = 0; i < 15 && !zipName; i++) {',
        '!exportsBaseline.bundles.includes(n) && !createdExportNames.has(n)',
        '[帧稳定]',
        '[黑帧宽限]',
      ]) if (!dc.includes(need)) bad.push(`设备接线缺：${need}`)
      const taps = (dc.match(/currentActionPoint\(studioRef,/g) ?? []).length
      if (taps !== 1) bad.push(`稳定引用点前重定位应覆盖模型后端入口，现读 ${taps} 处`)
      const shots = (dc.match(/shotFrameTracker\.push\(/g) ?? []).length
      if (shots !== 1) bad.push(`快门黑帧宽限应只接一处，现读 ${shots} 处`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['取帧稳定观测 · 快门黑帧宽限 · 模型后端点击前 stale-ref 重定位 · 收口读数可见'],
      }
    },
  },
  {
    id: 'ci-shard-wiring',
    title: 'CI 变异分片：原生 shard 过滤、SHARD/SHARDS 配对、10 片并行、120 分钟预算（≥120 下限）、并集/重复/退出码闸门必须真接线',
    run: (ctx) => {
      const probe = stripComments(ctx.read('ci-probe.mjs'))
      const union = stripComments(ctx.read('ci-probe-union.mjs'))
      const workflow = ctx.read('../.gitea/workflows/gates.yml')
      const bad = []
      for (const need of [
        'DI_PROBE_MUTATION_SHARD',
        'DI_PROBE_MUTATION_SHARDS',
        '拒绝空跑',
      ]) if (!probe.includes(need)) bad.push(`ci-probe 缺分片接线：${need}`)
      if (!/^  if \(shard > 0 && shards <= 0\) \{$/m.test(probe)) {
        bad.push('ci-probe 缺分片接线：只给 SHARD 不给 SHARDS 的拒绝分支不在场（行首守卫）')
      }
      if (!/^    : mutations\.filter\(\(m, index\) => \(!shards \|\| index % shards === shard - 1\) &&/m.test(probe)) {
        bad.push('ci-probe 的 shard 取模不是 shard - 1（分片会重复/漏片）')
      }
      for (const need of [
        'SHARD_(\\d+)_EXIT=(\\d+)',
        'expectedTotal !== counts.size',
        'names.length !== counts.size',
      ]) if (!union.includes(need)) bad.push(`并集器缺闸门：${need}`)
      if (!/^if \(duplicates\.length\) problems\.push/m.test(union)) {
        bad.push('并集器没有对重复变异 fail-closed')
      }
      for (const need of [
        'DI_PROBE_MUTATION_SHARD=$i',
        'DI_PROBE_MUTATION_SHARDS=10',
        'pids+=($!)',
        'echo "SHARD_${i}_EXIT=$code"',
        'node android/ci-probe-union.mjs android/build/logs/ci-shards/shard-*.log',
      ]) if (!workflow.includes(need)) bad.push(`workflow 差分片接线：${need}`)
      if ((workflow.match(/seq 1 10/g) ?? []).length < 2) {
        bad.push('分片循环不是 10 片：launch 与 wait 两处都要 seq 1 10')
      }
      const mutBlock = workflow.slice(workflow.indexOf('  mutations:'))
      const mutTimeout = mutBlock.match(/^    timeout-minutes: (\d+)/m)
      if (!mutTimeout || Number(mutTimeout[1]) < 120) {
        bad.push(`mutations 班 timeout-minutes=${mutTimeout ? mutTimeout[1] : '缺失'}（<120）：12-02 定时班在并发 push 下 60 分钟被取消（预算红），抬到 120 才留得住余量`)
      }
      if (workflow.includes('ci-probe-union.mjs android/build/logs/ci-shards/shard-*.log || true')) {
        bad.push('workflow 把并集闸门用 || true 旁路')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['原生 shard 取模 · SHARD/SHARDS 配对拒绝 · 10 片并行 · 120 分钟预算（≥120 下限）· 每片退出标记 · 贪婪并集/重复/总数核对'],
      }
    },
  },
  {
    id: 'avd-input-locale',
    title: 'AVD 输入链：系统 zh-CN + LatinIME 子类型钉 en_US（ASCII）；device-check 见 di_ime_ascii=1 保留 IME；run-check 预检与空名单还原保护',
    run: (ctx) => {
      const check = stripComments(ctx.read('device-check.mjs'))
      const runCheck = stripComments(ctx.read('emulator/run-check.mjs'))
      const bad = []
      for (const need of ['readSystemLocales', 'di_ime_ascii', '不关 IME（关了 Compose 输入框收不到注入）']) {
        if (!check.includes(need)) bad.push(`device-check 缺输入链形状：${need}`)
      }
      if (!/if \(asciiPinned \|\| \/\^en\(\?:\[-_\]\|\$\)\/i\.test\(locales\)\) \{/.test(check)) {
        bad.push('device-check 的 ASCII IME 保留分支不在场（会把 en_US 键盘也关掉 ⇒ Compose 收不到注入）')
      }
      if (!check.includes('if (!ids.length) return')) {
        bad.push('restoreIme 对“空名单（未改动）”没有早退保护：收场会 ime set undefined')
      }
      for (const need of ['set-app-locales', 'mSubtypeLocale=en_US', 'ASCII 输入法没钉住', "settings', 'put', 'global', 'di_ime_ascii', '1'"]) {
        if (!runCheck.includes(need)) bad.push(`run-check 缺 AVD 输入链预检：${need}`)
      }
      if (!/settings put secure selected_input_method_subtype \$\{enUsHash\}/.test(runCheck)) {
        bad.push('run-check 没把 LatinIME 子类型钉到 en_US（写入行不在场）')
      }
      if (!/for \(let attempt = 0; attempt < 10; attempt\+\+\)/.test(runCheck)) {
        bad.push('run-check 没给 en_US 子类型的注册时序留重试（首次读取可能只看到 mSubtypeId=0 的隐式子类型）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['zh-CN 系统 + en_US 键盘子类型 · di_ime_ascii 保留 IME · 预检 + 空名单还原保护'],
      }
    },
  },
  {
    id: 'ability-card-reveal',
    title: 'D-009 能力卡定位：首轮沿用 8×0.5；失败才验页/回顶重扫；抬头在而条数不在同帧时小步上滑最多 4 次',
    run: (ctx) => {
      const check = stripComments(ctx.read('device-check.mjs'))
      const bad = []
      for (const need of ['tapSettingsNav', 'capTitleSeen', 'swipeUp(capSize, 0.15)', "input', 'swipe'"]) {
        if (!check.includes(need)) bad.push(`device-check 缺能力卡定位形状：${need}`)
      }
      if (!/for \(let i = 0; i < 8 && !capFrame\.includes\('本机能力清单'\); i\+\+\)/.test(check)) {
        bad.push('首轮不再是真机已知可用的 8×0.5 扫描')
      }
      if (!/for \(let i = 0; capTitleSeen && !capCountM && i < 4; i\+\+\)/.test(check)) {
        bad.push('条数行不在同帧时没有小步上滑兜底（round 17 的真机红因）')
      }
      if (!/if \(!\/存储\|模型接入\|参考卡\/\.test\(capFrame\)\) \{/.test(check)) {
        bad.push('失败兜底没有按新设置页标题确认来路')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['首轮 8×0.5 · 失败验页/回顶重扫 · 条数小步上滑 ≤4'],
      }
    },
  },
  {
    id: 'frame-geometry',
    title: '同帧几何与三态采证（EX-11 第 6 步）：不同帧不拼上下、长卡按多帧并覆盖、采不到树≠节点不存在',
    run: async (ctx) => {
      const dc = stripComments(ctx.read('device-check.mjs'))
      const dg = stripComments(ctx.read('device-guard.mjs'))
      const bad = []
      /** 抠一个顶层实现体（`stripComments` 之后文档注释已不在，体尾第一个顶格 `}` 就是收口）。
       *  两种写法都要认：`function name(...) {}` 与 `const name = async (...) => {}`——
       *  只认一种的话，把箭头函数改成函数声明（或反之）会让判据以为"实现消失了"，
       *  那是判据自己红在无关的重写上。 */
      const bodyOf = (name) => {
        const forms = [
          new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`),
          new RegExp(`(?:const|let) ${name} = [\\s\\S]*?\\n\\}`),
        ]
        for (const re of forms) {
          const m = re.exec(dc)
          if (m) return m[0]
        }
        return null
      }
      /* ① 三把尺子住在 device-guard（纯、可离线正反两试），不在动作行文里。
       *    一旦它们被搬回 device-check，就只能连着设备才验得动——CI 上没有设备，等于没闸门。 */
      for (const need of ['function judgePresence(', 'function coverList(', 'function sameFramePair(']) {
        if (!dg.includes(need)) bad.push(`device-guard 里没有 ${need.slice(9, -1)}：这一步的判定又长回采集动作里了`)
      }
      for (const name of ['judgePresence', 'coverList', 'sameFramePair']) {
        if (!dg.includes(`'${name}'`)) bad.push(`JUDGMENTS 清单漏了 '${name}'（台账与探针数不到这把尺子）`)
      }
      /* ② 帧必须编号，节点必须带号。号是"这串坐标来自哪一次采样"的唯一凭据；
       *    没有号，跨帧拼几何就只能靠作者记得规矩——而"记得规矩"正是要被修绿的东西。 */
      const uiDumpBody = bodyOf('uiDump')
      if (!uiDumpBody || !/const xml = stampFrame\(uiDumpOnce\(\)\);/.test(uiDumpBody) ||
          !/if \(xml\) lastDumpXml = xml;/.test(uiDumpBody) || !/return xml;/.test(uiDumpBody)) {
        bad.push('uiDump 不再给帧打来源号或不再保留最新帧（不同帧的坐标又变成"看着能拼"，稳定帧/黑帧接线也断）')
      }
      const bypass = (dc.match(/(?<!function )uiDumpOnce\(\)/g) || []).length
      if (bypass !== 1) bad.push(`绕过 uiDump 直接取原始帧的地方有 ${bypass} 处（取帧只有一个入口，号才不会漏打）`)
      const stamp = bodyOf('stampFrame')
      if (!stamp || !/frameOrigin\.set\(xml, captureSeq\)/.test(stamp)) {
        bad.push('stampFrame 不再把来源号记在帧上（每个节点拿到的号都是 0，同帧门一律拒比：几何判定静默失效，看着还像"严守规矩"）')
      }
      for (const name of ['findNodes', 'findEditors']) {
        const body = bodyOf(name)
        if (!body) bad.push(`找不到 ${name} 的定义体（无法确认节点带不带帧来源号）`)
        else if (!body.includes('frame: frameOrigin.get(xml) ?? 0')) {
          bad.push(`${name} 解析出的节点不带帧来源号（来源不明的坐标一律不许参与比序）`)
        }
      }
      /* ③ "之间"是同帧相对 y：唯一的门是 sameFramePair。
       *    这里判的是**写法**——比 y 的裸形状一旦出现就是绕过了那道门（不管它比得对不对）。 */
      const editor = bodyOf('findFollowupEditor')
      if (!editor) bad.push('找不到 findFollowupEditor（追问框的同帧定位判据消失了）')
      else {
        if (!editor.includes('sameFramePair(')) bad.push('findFollowupEditor 不走 sameFramePair：跨帧拼几何重新写得出来')
        const raw = editor.match(/\.y\s*[<>]/g)
        if (raw) bad.push(`findFollowupEditor 里直接比 .y 有 ${raw.length} 处（绕过同帧门的裸比较）`)
        if (!editor.includes('geometryRefusals += 1')) bad.push('比序被拒不记账：静默退回"取第一个"，汇总里看不见')
      }
      /* ④ 长卡用多帧并覆盖，不再并字符串。覆盖只回答"露过面没有"，
       *    一旦拼成一串，下一个接手的人会顺手拿它比 y——那正是本步要堵的形状。 */
      const cover = bodyOf('coverReveal')
      if (!cover) bad.push('找不到 coverReveal（长卡的逐帧覆盖取证没有实现）')
      else if (!/frames \+= 1/.test(cover)) bad.push('coverReveal 不统计帧数：覆盖分母没了，"扫过几帧"无从交代')
      if (/\+\s*xml\b|xml\s*\+/.test(dc)) {
        bad.push('device-check 里又出现两帧字符串相加：合并串＝把两次采样当成一屏，是本步要堵的源头（EX-11 第 6 步）')
      }
      /* ⑤ 采不到树 ≠ 节点不存在：三态判定必须成对出现在账本上。
       *    双向都查——只查一半的话，"加了判定忘了挂组名"把采集失效记成真缺陷，
       *    "挂了组名却没判定"把真缺陷放行进绿。两边都是本步要防的。 */
      const isVar = (s) => /^[a-zA-Z_$][\w$]*$/.test(s.trim())
      const viaHelper = (arg) => {
        const t = arg.trim()
        if (/judgePresence\(|coverList\(/.test(t)) return true
        if (!isVar(t)) return false
        const decl = new RegExp(`(?:const|let) ${t}\\b[\\s\\S]{0,900}`).exec(dc)
        return !!decl && /judgePresence\(|coverList\(/.test(decl[0])
      }
      let paired = 0
      for (const m of dc.matchAll(/evidence\(\s*'([^']*)'\s*,([\s\S]{0,900}?)\s*,\s*'([^']*)'\s*\)/g)) {
        const [, title, arg, group] = m
        const helper = viaHelper(arg)
        const invalid = /（本轮采集失效）/.test(group)
        if (helper) paired += 1
        if (invalid && !helper) bad.push(`「${title}」挂了"本轮采集失效"的未跑组名，判定却没走 judgePresence/coverList`)
        if (helper && !invalid) bad.push(`「${title}」用了三态判定，组名却不带"本轮采集失效"（invalid 记不进未跑组）`)
      }
      if (paired === 0) bad.push('device-check 里一个三态判定都没进账本：整轮采证又退回到"没看到就是红"')
      /* ⑥ 老的 skipGroup 分支也必须只在"采不到"时才走：无条件 skipGroup ＝ 给真缺陷发通行证。
       *    窗口只取 120 字符——它要认的是**紧贴着**的那道 `if`（含它上一行的布尔变量定义），
       *    放宽到几百字符会把上一处早已判过的闸门当成自己的闸门。 */
      for (const m of dc.matchAll(/skipGroup\('([^']*)（本轮采集失效）'/g)) {
        const before = dc.slice(Math.max(0, m.index - 120), m.index)
        if (!/captureFailed\(\)/.test(before)) bad.push(`未跑组「${m[1]}」的 skipGroup 前找不到 captureFailed() 闸门（无条件按未跑入账＝真缺陷能放行）`)
      }
      /* ⑦ 被拒次数要上汇总，而且**汇总的闸门就是那个计数**：只查"有没有这行 log"的话，
       *    把它包进 `if (false)` 就既留着代码又永远不打印——同帧门退成静默降级还看不出来。 */
      const reported = /if \(([^)]*)\)\s*\{\s*console\.log\([^)]*geometryRefusals/.exec(dc)
      if (!reported) bad.push('geometryRefusals 没有出口：比序被拒不进汇总，看不见也追不回')
      else if (!/geometryRefusals/.test(reported[1])) {
        bad.push(`比序被拒的汇总挂在写死的条件上（if (${reported[1].trim() || '空'})）——计数不再上眼，同帧门成了静默降级`)
      }
      /* ⑧ 批 W-2（真机第一轮 2026-11-02 的两条假红）：dump 只含视口 ⇒ "这一帧没有"分两种——
       * 界面上没画，与画了没进屏。把前者当成后者，就是拿尺子的采样形状去指控产品：
       * · 质量四维：`revealSweep` 交回的是**段标题首次出现**那一帧，而四行标签天生排在标题下方
       *   （截图里「质量维度」正压着折叠线）⇒ 定位到段之后还要并上往下几帧才谈得上"读到没有"；
       * · 要点顺序：顺序判据从 `reportTop` 取种，而那一帧红得就是"压根不在屏上"（D-061），
       *   加上前三段扫描早已把视口带进正文 ⇒ 量到的是**游标**的位置，不是文档顺序。
       * 钉的是这两处各自的补救循环还在，不是文案。 */
      if (!/let qualityFrames = xml;/.test(dc)) bad.push('质量四维又只信 revealSweep 的首帧：段标题压着折叠线时四行标签必然不在场（D-065 那一形假红）')
      if (!/for \(let i = 0; i < [1-9]\d* && qualityLabelHits\(qualityFrames\)\.length === 0/.test(dc)) {
        bad.push('并帧循环不再真的往下走步（步数被写成 0 或条件被摘）：首帧取证的形状又回来了，而判据看起来一模一样')
      }
      if (!/xml = await revealSweep\('分析要点'/.test(dc)) bad.push('顺序判据不再从报告卡抬头起量：从正文中间往下扫，正文当然先于要点出现（D-068 那一形假红）')
      if (/highlightCount\(reportTop\)/.test(dc)) bad.push('顺序判据的种又取自 reportTop：那一帧是"不在屏上"的那一帧，从它数要点等于把一个没观察到的东西当观察结果')
      /* ⑨ 批 Y 之后两格（真机第二、三轮实抓）：
       *  · **修好一条判据会搬游走标**——D-061 修好后视口停在报告卡上，而「报告历史」入口排在整页
       *    最上面，回扫 24 步够不着 ⇒ D-082/083/084 三条同根红，而设备 prefs 里那份归档明明在。
       *    所以历史入口那一格必须先回顶再找，且"回顶"要有自己的证据（全屏幅度手势推不动）。
       *  · **归因半句不许替没做过的步骤编失败原因**——旧写法只要 busy 早退就说"卡仍不在屏上"，
       *    而同一行前半句刚说"卡在第 19 帧进了树"；D-083 也在入口根本没找到时写"入口在但点了没反应"。
       *    措辞现在由 busyFrame / firstCardFrame 逐支算，四支各写各的。 */
      if (!/const revealTop = async/.test(dc)) bad.push('到顶这一问不在场：视口被自己的修复搬走之后，页首的卡就成了"找不到"的缺陷嫌疑人')
      if (!/xml = await revealTop\(\);/.test(dc)) bad.push('历史入口不再先回顶再找：D-082 那一簇同根红会原样复发')
      if (!/else if \(firstCardFrame > 0\) busyNote = /.test(dc)) bad.push('采证句不再分"卡到了"与"卡没到"两支：那半句归因又变成套模板，会自相矛盾')
      if (!/historyEntry \? '历史页没打开/.test(dc)) bad.push('D-083 又在替没做过的步骤编原因（入口没找到时写"点了没反应"）')
      /* ⑩ 批 AJ（真机第十一轮 2026-11-02 的两件事一起修）：
       *  · 4 条假红：采不到树／上游那一步压根没跑，被判据写成产品缺陷；
       *  · 4 条欠账（`[!] 有 4 条既没跑也没人宣布跳过`：D-090 / D-110 / D-111 / D-121）：
       *    判据只活在 `if (上游给了东西)` 那一支里，另一支什么都不说。
       * 两把尺子都住 device-guard（纯层，可在离线 CI 上正反两试），这里只把它们按在真树上：
       * `judgeConditionalAccounting` 数"没跑却没人宣布"，`judgeCaptureGate` 数"用自己的结论
       * 当自己的闸门"那种恒不触发的写法。空转由尺子自己拦（扫不到调用点就红，不返回绿）。 */
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const REG = await import(pathToFileURL(join(ctx.android, 'judgment-registry.mjs')).href)
      const expectedTitles = REG.expectedIds().map((id) => REG.entryById(id).title)
      const acct = g.judgeConditionalAccounting({ source: dc, expectedTitles })
      if (!acct.ok) bad.push(`跳过不宣布：${acct.note}`)
      const gate = g.judgeCaptureGate({ source: dc })
      if (!gate.ok) bad.push(`采集失效闸门有死写法：${gate.note}`)
      /* ⑪ 批 AK：凡取值来自界面帧的观察都要走三态出口（recordSeen / recordGone / evidence+三态）。
       *    这条不钉文案也不钉条数——`judgeFrameEvidence` 自己认出"哪些变量装着帧"（被 uiDump / reveal*
       *    赋过值），再看每条两态 `record` 的条件（连着它引用的那一层标识符的定义右侧）是不是在帧上取文本。
       *    漏网必须为 0；一条 record 都没扫到、或一个帧变量都认不出 ⇒ 尺子空转，它自己也红。 */
      const frames = g.judgeFrameEvidence({ source: dc })
      if (!frames.ok) bad.push(`界面帧判据里还有两态 record：${frames.note}`)
      /* ⑫ 转发者要真的在转发：调用点少了就说明这批又逐条退回两态 record（尺子会"零漏网"地绿）。 */
      const seenSites = (dc.match(/(?<!function )recordSeen\(\s*'/g) ?? []).length
      const goneSites = (dc.match(/(?<!function )recordGone\(\s*'/g) ?? []).length
      if (seenSites + goneSites < 30) {
        bad.push(`界面帧判据走标题转发者的只有 recordSeen ${seenSites} + recordGone ${goneSites} 处（批 AK 收口时是 34）：退回两态 record 之后，⑪ 那条尺子会假装零漏网`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length
          ? bad
          : [`取帧只有一个入口（帧号必打）· 三态判定成对进账 ${paired} 条 · 长卡改多帧并覆盖 · 裸比 .y 为零 · 被拒计数上报 · 段标题首帧不代替标签在场 · 顺序判据从卡片抬头起量`,
            `跳过都要说第二遍：带判据的顶层条件分支 ${acct.blocks} 处 / 调用点 ${acct.sites} 个 / 宣布名单 ${acct.announced} 条 ⇒ 欠账 0`,
            `采集失效闸门 ${gate.presenceSites} 处全是活的（没有"自己锁自己"的那一形）`,
            `界面帧观察全走三态出口：帧变量 ${frames.frameVars} 个 / 两态 record ${frames.records} 条（都是协议与引擎侧读数）/ 转发者 ${seenSites + goneSites} 处 ⇒ 漏网 0`],
      }
    },
  },
  {
    id: 'audit-honesty',
    title: '写作审计话术（EX-11 第 8 步）：表只住在纯层，引擎能写的每个状态各有一句，界面不留第二套说法',
    run: (ctx) => {
      const wording = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/AuditWording.kt'))
      const ui = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt')) + stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const test = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/AuditWordingTest.kt'))
      // 尺子来自被验对象之外（M3-C-023）：状态名单从**生产处**现取，不在这份判据里手抄（C-004）。
      // 逐行取"这一行在给 auditStatus 赋值"里的**每个**字符串字面量——`auditStatus = ok ? 'passed' : 'skipped'`
      // 这种三档写法只抓等号右边第一个的话，分母会少算（第一版就少算了 passed）。
      const loop = stripComments(ctx.readFile(join(ctx.repo, 'stepx/lib/agent-loop.js')))
      const produced = new Set()
      for (const line of loop.split('\n')) {
        if (!/auditStatus\s*=(?!=)/.test(line)) continue
        for (const m of line.matchAll(/'([^']*)'/g)) produced.add(m[1])
      }
      const states = [...produced]
      const bad = []
      /* ① 名单非空是前提：取空集时后面每一条都会"全绿通过"，那是把判据变成空转。 */
      if (produced.length === 0) bad.push('stepx 里一个 auditStatus 赋值都没取到（判据的分母来自生产处，取空就是空转）')
      if (!/fun line\(auditStatus: String\?\)/.test(wording)) bad.push('话术表不在纯层（AuditWording.line 找不回）：JVM 单测钉不住一句话')
      /* ② 引擎会写的每一个状态都得有自己那一档——加了新状态而这边没分支，就会被并进"状态未知"，
       *    用户看到的还是"界面不替它解释"，可这一档其实早就该有明确说法。 */
      for (const state of states) {
        if (!wording.includes(`"${state}" ->`)) {
          bad.push(`引擎会写 auditStatus='${state}'，话术表里没有这一档（新状态被并进"未知"或默认成"通过"）`)
        }
        if (!test.includes(`"${state}"`)) bad.push(`状态「${state}」在生产处出现，却没有一条 JVM 断言问过它`)
      }
      /* ③ 界面只许照着说，不许自带一套：留第二份说法就等于给了第二条改口的路。 */
      if (!ui.includes('AuditWording.line(')) bad.push('界面不再调用纯层话术表（自己拼句 ⇒ 单测钉的那份和用户看到的那份会分叉）')
      if (ui.includes('写作审计：')) bad.push('界面里又出现「写作审计：」的字面量：话术表有了第二份')
      /* ④ 三档底线各钉一句：没有循环 / 没给状态 / 认不出的值。 */
      if (!/null -> NoLoop/.test(wording)) bad.push('「没有循环」那一档不再指向 NoLoop：不使用 AI 模型的正常报告会被说成引擎出了怪值')
      if (!/"" -> NoStatus/.test(wording)) bad.push('「有循环但没状态」不再单独成句：与"没有循环"共用一句就是两种事实说成一件')
      const otherwise = /else -> ([^\n]*)/.exec(wording)
      if (!otherwise) bad.push('兜底档不在了（认不出的状态没有去处）')
      else {
        if (!otherwise[1].includes('状态未知')) bad.push(`兜底档不说"状态未知"了：${otherwise[1].trim().slice(0, 40)}`)
        if (!/\$auditStatus/.test(otherwise[1])) bad.push('兜底档不再把引擎原值带出来：用户看不到引擎到底给了什么')
        if (otherwise[1].includes('通过')) bad.push('兜底档说了「通过」：没跑过的事能靠默认值蒙成审计通过')
      }
      /* ⑤ "未跑"与"未知"不许互相冒充（这两句在设备判据上真翻过一次车）。 */
      for (const [name, decl] of [['NoLoop', /const val NoLoop = "([^"]*)"/], ['NoStatus', /const val NoStatus = "([^"]*)"/]]) {
        const m = decl.exec(wording)
        if (!m) bad.push(`${name} 那句不在了`)
        else if (!m[1].includes('未跑') || m[1].includes('未知')) bad.push(`${name} 不再说"未跑"（或说成了"未知"）：${m[1]}`)
      }
      if (!test.includes('AuditWording.line(null)')) bad.push('单测不再问「没有循环」这一档：null 落哪没人管')
      // 只问"它说了未跑"不够：还得有人拦着"这一档被说成状态未知"——那是 2026-10-28 真翻过一次的车。
      if (!/assertFalse\([^\n]*line\.contains\("未知"\)/.test(test)) {
        bad.push('单测不再拦「没有循环被说成状态未知」这条串档（只夸正向断言，反方向没人守）')
      }
      /* ⑥ 设备那一侧的期望值也必须**按支取**（批 W-2，与 D5-T-247 同族）：
       * 「写作审计：未跑」是**不使用 AI 模型**那一支的实况；模型那一支真审过了，判据还逼它写"未跑"，
       * 就是把上一轮的分支形状当成本轮的禁令——真机第一轮正是这样把一句诚实的「未通过」判成红。
       * 这里钉的是"支从同一帧现读 + 读不出按缺口 + 两支各有各的期望"，不钉那两句正则怎么写。 */
      const devAudit = stripComments(ctx.readFile(join(ctx.repo, 'android/device-check.mjs')))
      if (!/const auditBranch = \/不使用 AI 模型\/\.test\(engineLine\)/.test(devAudit)) {
        bad.push('设备判据不再从抬头那行「由谁生成」现读支：写作审计的期望值又回到"猜一支"')
      }
      /* 批 AP（w32 之后）：支读不出改走**自己的那条道**（按 `no-basis` 宣布未跑），不再借
       * `captureFailed` 冒充"本轮采不到"——借道会让 `judgePresence` 自动贴上 `cause: 'capture'`，
       * 于是汇总出现"一帧没冻却有格子标成采不到"。钉的是"有这条分支且它按缺口走"。
       * 窗口**不能再按 `[^}]*` 卡**：2026-11-04 这条原因里加了模板插值（`${…}`），花括号一多，
       * 窗口在第一个 `}` 就收口、`skipGroup` 落在窗外 ⇒ 判据红了一条假红（全量 44/45）。
       * 改成两件位置事实：① 那条 `skipGroup` 的**组名唯一**，直接按组名锚它的第四参数；
       * ② 这个调用出现在那段 `if` 守卫**之后**（不比括号，只比先后）。 */
      const noBasisAt = devAudit.indexOf("skipGroup('报告抬头写明写作审计实况（引擎没交可判的支，这一条判不了）'")
      const guardAt = devAudit.indexOf("if (auditBranch !== 'model' && auditBranch !== 'rule') {")
      const noBasisArg = noBasisAt >= 0 && /[\s\S]{0,700}?'no-basis'\)/.test(devAudit.slice(noBasisAt, noBasisAt + 1600))
      if (!(noBasisAt >= 0 && guardAt >= 0 && guardAt < noBasisAt && noBasisArg)) {
        bad.push('支读不出时这条不再按缺口记：判不了却被写成红或绿，都是拿猜测当观察')
      }
      if (!/auditBranch === 'model'/.test(devAudit) || !/auditBranch === 'rule'/.test(devAudit)) {
        bad.push('写作审计的期望值少了一支：两支共用一句期望，必有一支被说错')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length
          ? bad
          : [`引擎实际会写 ${states.length} 种状态、各有自己的一档 · 表只住纯层且界面照说 · 兜底原样带值不冒充通过 · 未跑/未知不互串 · 设备侧期望按支取（支读不出＝缺口）`],
      }
    },
  },
  {
    id: 'chart-labels',
    title: '图的标签（EX-11 第 8 步）：空值转成的字面量不是组名，少画的点必须计数且两端同一份名单',
    run: (ctx) => {
      const shapes = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ChartShapes.kt'))
      const payloads = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/EngineReportPayloads.kt'))
      const chartsUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/Charts.kt'))
      const shapeTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/ChartShapesTest.kt'))
      const payloadTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/AgentReportPayloadTest.kt'))
      const binding = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ChartConceptBinding.kt'))
      const runtime = stripComments(ctx.readFile(join(ctx.repo, 'stepx/lib/agent-runtime.js')))
      const bad = []
      /* ① 名单必须**两端各写一次、内容一模一样**：Kotlin 与 JS 不能共用一个符号，那就逐字对账。
       *    任何一端私自加/删一个成员，"这一端不说 undefined 是名字、那一端却把它画进图"就回来了。 */
      const members = (text, re) => {
        const m = re.exec(text)
        if (!m) return null
        return [...m[1].matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2]).sort()
      }
      const kt = members(shapes, /PlaceholderLabels = setOf\(([^)]*)\)/)
      const js = members(runtime, /PlaceholderLabels = new Set\(\[([\s\S]*?)\]\)/)
      if (!kt) bad.push('占位标签名单不在 ChartShapes（Kotlin 侧丢了这份尺子）')
      if (!js) bad.push('引擎侧没有 PlaceholderLabels 名单：JS 那一侧没人拦 String(undefined)')
      if (kt && js && kt.join('|') !== js.join('|')) {
        bad.push(`两端名单分叉：Kotlin ${kt.join(',')} ↔ 引擎 ${js.join(',')}`)
      }
      /* ② 形状层：不许再有"空标签既不进图也不进计数"的静默丢行。 */
      if (!shapes.includes('if (!isRealLabel(label) || number == null || number < 0)')) {
        bad.push('取点闸门不再问"这是不是个真标签"（只问 isEmpty 的话 undefined 照样进图）')
      }
      if (/if \(label\.isNotEmpty\(\)\) skipped \+= 1/.test(shapes)) {
        bad.push('空标签的行又回到"不进图也不计数"：图上比表里少一根而一句也不说')
      }
      /* ③ 报告解析层用同一把尺，且少画的点要进汇总。 */
      if (!payloads.includes('ChartShapes.isRealLabel(label)')) {
        bad.push('引擎报告的点不再过同一把尺（各自一份 ⇒ 引擎漏一个 "undefined" 就画进图）')
      }
      if (!/skipped = pointsArray\.length\(\) - points\.size/.test(payloads)) {
        bad.push('报告里的图不再如实报"少画了几个点"')
      }
      /* ④ 引擎侧：缺 label 不许变成字面量标签，两处派生都得先拦。 */
      if (!/label: String\(label\)\.trim\(\)/.test(runtime)) bad.push('引擎又回到 String(label)：label 缺省时那是 "undefined" 不是组名')
      if (!/if \(label === null \|\| label === undefined\) return false/.test(runtime)) bad.push('引擎侧 isRealLabel 的空值前置判断没了')
      const guards = (runtime.match(/isRealLabel\(item\.label\)/g) || []).length
      if (guards < 2) bad.push(`派生图的过滤里只有 ${guards} 处问了标签是不是真名字（结构图与走势图各一处）`)
      /* ⑤ 图下那句说明要包含"没有可用的标签"这一项，否则用户看到的理由清单是少的。 */
      if (!chartsUi.includes('没有可用的标签')) bad.push('图下的"没画进图"说明不再列出缺标签这一项（说清少画的理由，不只报数）')
      /* ⑥ 两侧样本各问一句：形状层与解析层分叉过就没人发现。 */
      if (!shapeTest.includes('空值被转成字符串的字面量不当业务标签')) bad.push('形状层缺"空值字面量不当标签"这一条样本')
      if (!shapeTest.includes('空标签不画进图，但如实计入没画的条数')) bad.push('形状层缺"空标签也要计数"这一条样本')
      if (!payloadTest.includes('空值字面量标签不画且如实计入没画的点数')) bad.push('解析层缺同款样本（两端各问一句才叫同一把尺）')
      /* ⑦ 概念绑定：用户选的列走同一套取点（同表两条路必须同点）。 */
      if (!/fun bind\(/.test(binding) || !/fun candidates\(/.test(binding) || !/ChartShapes\.fromColumns\(/.test(binding)) {
        bad.push('图表概念绑定不在场或绕过 ChartShapes.fromColumns：同表两条路可能画出不同的图')
      }
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/ChartConceptBindingTest.kt'))) {
        bad.push('JVM 对账件不在场：ChartConceptBindingTest')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length
          ? bad
          : [`两端名单逐字一致（${kt.length} 项）· 缺标签既跳过又计数 · 引擎两处过滤都在 · 图下说明列全理由 · 概念绑定与自动形状同点`],
      }
    },
  },
  {
    id: 'build-fingerprint',
    title: '输入指纹的核验口径（EX-12 第 8 步）：判不了就明说、尺子变了不算包过期',
    run: async (ctx) => {
      /* 这一段全部喂**造的** info/fp：不落盘、不哈希。ci-probe 全量要跑一百多次（正向一次 +
       * 每条变异一次），而 build-fingerprint 自己的 `--selftest` 一次 1.5 秒；落盘级的行为
       * （排除清单、秘密守卫、锁、真包配对）归 build-fingerprint --selftest 那套自证管，探针这边只钉住"五态怎么走"
       * 与"谁必须调谁"。同一条断言不在两处各写一遍（M3-C-036）。 */
      const bad = []
      const m = await import(pathToFileURL(join(ctx.android, 'build-fingerprint.mjs')).href)
      const fpSrc = ctx.read('build-fingerprint.mjs')
      const tree = (/function makeTree\(\) \{([\s\S]*?)\n\}/.exec(fpSrc) ?? [])[1]
      if (tree === undefined || !/for \(const group of GROUP_ORDER\)/.test(tree) ||
          !tree.includes('const spec = GROUPS[group]') || !tree.includes('spec.files') ||
          !tree.includes('fs.existsSync(path.join(root, rel))')) {
        bad.push('指纹自证树没有按 GROUPS 自动补齐点名输入：新增 criteria 文件会让整套来源自证变成缺件')
      }
      for (const c of FP_CASES) {
        let got
        try {
          got = c.call(m)
        } catch (e) {
          bad.push(`${c.name}：核验函数自己抛错（${e.message}）`)
          continue
        }
        if (!c.expect(got)) bad.push(`${c.name} —— 期望「${c.why}」，实得 ${JSON.stringify(got).slice(0, 170)}`)
      }
      /* 核验产出的状态词必须**每一条都有人接住**：状态表与处置表分叉的那天，新状态会被
       * 默认当成"没事发生"把整轮跑完。这里把两边的名单对齐（谁家的词表漂了当场说清）。 */
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const unhandled = FP_VERDICTS.filter((v) => g.sourceDisposition(v).unknown)
      if (unhandled.length) bad.push(`处置表接不住这些来源态：${unhandled.join('、')}（核验的状态词加了值，device-guard 那张表没跟上）`)
      if (!(g.JUDGMENTS ?? []).includes('sourceDisposition')) {
        bad.push('sourceDisposition 没进 device-guard 的 JUDGMENTS 登记表（这把尺子没人数量得到，等于没登记）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad
          : [`${FP_CASES.length} 条固定输入落在期望分支 · 状态词与处置表 ${FP_VERDICTS.length} 态一一对应`],
      }
    },
  },
  {
    id: 'apk-identity',
    title: '包与证据的配对（EX-12 第 8 步）：只认字节不认时间，随包件配不上具体一枚包',
    run: async (ctx) => {
      const m = await import(pathToFileURL(join(ctx.android, 'build-fingerprint.mjs')).href)
      const src = ctx.read('build-fingerprint.mjs')
      const dc = stripComments(ctx.read('device-check.mjs'))
      const au = stripComments(ctx.read('audit-apk.mjs'))
      const emuBuild = stripComments(ctx.read('emulator/build-emu.mjs'))
      const bad = []
      /* ① "哪份证据配得上这枚包"只准有一个答案（M3-C-036）。审计与回归脚本都问同一个解析器，
       *    就不许再各自比一次包字节、各自拼一次 sidecar 落位——两处各改一次就是两套答案，
       *    而这两处恰是"这枚包算不算当前源码产物"的唯一凭据。 */
      for (const [label, text] of [['device-check', dc], ['audit-apk', au]]) {
        if (!text.includes('evidenceForApk(')) bad.push(`${label} 不经过 evidenceForApk（包与证据的配对又退回各答各的）`)
        if (/apk\??\.sha256\s*[!=]==/.test(text)) bad.push(`${label} 自己比了一次包字节摘要（配对规则住两处）`)
        if (/join\([^)]*\.build-info\.json/.test(text)) bad.push(`${label} 自己拼了 sidecar 落位（改名那天起证据永远"没写"）`)
      }
      /* ①b 模拟器回归包是 debuggable + 公开 debug.keystore（run-as 需要），交付包必须非 debug——
       *     审计必须严格分层：build-emu 显式带 --emulator，且该旗标只对 -emu.apk 生效。 */
      if (!emuBuild.includes("'audit-apk.mjs'), '--emulator', dest")) {
        bad.push('build-emu 调审计没带 --emulator：发布硬化层会把模拟器回归调试包误判红')
      }
      if (!au.includes('--emulator')) {
        bad.push('audit-apk 不再支持 --emulator 分层：模拟器回归包会被发布硬化层误拒')
      }
      if (!au.includes('emulatorMode && !/-emu\\.apk$/i.test(path.basename(apk))')) {
        bad.push('audit-apk 的 --emulator 未限定 -emu.apk 后缀：交付包可能借该旗标绕过发布硬化')
      }
      /* ② 身份只比内容。解析器不许偷看时间或大小——`touch` 一下旧包就"新鲜"，这正是 D-003 的
       *    mtime 判据只能当早期提示 + 兜底、不能当来源凭据的原因。 */
      const body = /export function evidenceForApk\([\s\S]*?\n\}/.exec(src)
      if (!body) bad.push('读不到 evidenceForApk 的定义体（配对规则的出处搬家了）')
      else {
        if (/mtime|statSync|\.size\b/.test(body[0])) bad.push('evidenceForApk 开始看时间或大小了（身份只认内容 SHA-256）')
        if (!/info\.apk\.sha256 !== sha/.test(body[0])) bad.push('evidenceForApk 不再逐字比包字节（旧证据又能配新包了）')
        /* 批 AH：身份按哈希，**发现**也得按哈希。退回"只看 `<包名>.build-info.json` 那一个路径"，
         * 出包脚本一改名证据就凭空消失（真机第九轮的 D-119 就是这么报的 unknown-source）。 */
        if (!/scanArtifactsForSha\(/.test(body[0])) bad.push('evidenceForApk 不再扫 artifacts 按包字节找证据：改名那天证据就"没了"，而包字节一个字节没变')
      }
      /* ③ 真配对：临时小树上把形状各喂一遍。这里的"包"就几个字节，不碰 42MB 的生产包。 */
      const tmp = mkdtempSync(join(tmpdir(), 'di-apk-identity-'))
      try {
        const dir = join(tmp, 'android', 'artifacts')
        mkdirSync(dir, { recursive: true })
        const apkA = join(dir, 'DataInsight-A.apk')
        const apkB = join(dir, 'DataInsight-B.apk')
        writeFileSync(apkA, 'A 的字节')
        writeFileSync(apkB, 'B 的字节')
        const sidecar = join(dir, 'DataInsight-A.apk.build-info.json')
        const h = {
          shaA: m.sha256File(apkA, 'A'),
          shaB: m.sha256File(apkB, 'B'),
          rm: () => rmSync(sidecar, { force: true }),
          write: (obj) => writeFileSync(sidecar, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2)),
          look: () => m.evidenceForApk(apkA, { root: tmp }),
          lookB: () => m.evidenceForApk(apkB, { root: tmp }),
          lookWith: (sha) => m.evidenceForApk(apkA, { sha256: sha, root: tmp }),
          /* 批 AH 的形状：出包脚本把 gradle 原名那枚**复制并改名**再落 sidecar，回归装的还是原名。
           * 两枚字节相同、名字不同——这正是第九轮 D-119 报 unknown-source 的现场形状。 */
          alias: () => {
            const d = join(tmp, 'android', 'app', 'build', 'outputs', 'apk', 'debug')
            mkdirSync(d, { recursive: true })
            const p = join(d, 'app-debug.apk')
            writeFileSync(p, 'A 的字节')
            return p
          },
          lookAt: (p) => m.evidenceForApk(p, { root: tmp }),
          writeNamed: (name, obj) => writeFileSync(join(dir, name), JSON.stringify(obj, null, 2)),
        }
        for (const c of EVIDENCE_CASES) {
          let r
          try {
            c.setup(h)
            r = h.look()
          } catch (e) {
            bad.push(`${c.name}：解析器抛错（${e.message}）`)
            continue
          }
          if (!c.expect(r, h)) bad.push(`${c.name} —— 期望「${c.why}」，实得 ${JSON.stringify(r).slice(0, 150)}`)
        }
      } finally {
        rmSync(tmp, { recursive: true, force: true })
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`配对只住一处（审计与回归都走同一把尺子）· ${EVIDENCE_CASES.length} 种证据形状各落各的话术 · 时间戳与包大小不参与身份`],
      }
    },
  },
  {
    id: 'build-serial',
    title: '出包串行的先后顺序（EX-12 第 8 步）：先占锁再写资产、审计过了才落身份、失败路径把锁放掉',
    run: (ctx) => {
      /* PowerShell 的注释是 `#`，stripComments 只认 `//`；这里先按整行注释滤掉，
       * 免得注释里那句"--owner-pid 传 PowerShell 自己的 PID"被当成调用点命中（同族坑见 D5-T-069）。 */
      const ps = ctx.read('build-apk.ps1').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
      const emu = stripComments(ctx.read('emulator/build-emu.mjs'))
      const mp = stripComments(ctx.read('make-payload.mjs'))
      const bad = []
      const at = (text, needle, label) => {
        const i = text.indexOf(needle)
        if (i < 0) bad.push(`${label}：找不到「${needle.slice(0, 56)}」（那一步从脚本里消失了）`)
        return i
      }
      const order = (a, b, label) => {
        if (a >= 0 && b >= 0 && a > b) bad.push(label)
      }
      /* —— 生产出包（build-apk.ps1）—— */
      const acquire = at(ps, '--lock acquire --owner build-apk', 'build-apk')
      const pack = at(ps, 'make-payload.mjs', 'build-apk')
      order(acquire, pack, 'build-apk：抢锁没排在第一次写 assets 之前（两个出包入口共用一处 assets，并行就互相踩）')
      if (!ps.includes('$env:DI_ASSETS_LOCK_OWNER = "build-apk"')) {
        bad.push('build-apk 没告知子脚本"父级已占锁"（make-payload 会再抢一次，被自己判成锁被占）')
      }
      const marked = ps.indexOf('$Locked = $true')
      if (marked < 0) bad.push('build-apk 没记"这把锁是我占的"（$Locked）：释放会变成无条件放行')
      else order(acquire, marked, 'build-apk：$Locked 置位在抢锁之前（没抢到也算成了自己的）')
      const fin = at(ps, '} finally {', 'build-apk')
      const release = at(ps, '--lock release --owner build-apk', 'build-apk')
      order(fin, release, 'build-apk：释锁不在 finally 里（抛异常那一轮把 assets 锁留在原地）')
      order(marked, release, 'build-apk：释锁排在 $Locked 之前')
      const snapBefore = at(ps, '--snapshot $SnapBefore', 'build-apk')
      order(snapBefore, pack, 'build-apk：构建前指纹没在打包资产之前取（前指纹会含本轮产物，对账失去意义）')
      const snapAfter = at(ps, '--snapshot $SnapAfter', 'build-apk')
      const compare = at(ps, '--compare $SnapBefore $SnapAfter', 'build-apk')
      const drop = at(ps, 'Copy-Item $Apk $Dest', 'build-apk')
      order(snapAfter, drop, 'build-apk：构建后指纹在落根目录之后才取（期间源码动过也查不出来）')
      order(compare, drop, 'build-apk：前后对账没排在落根目录之前（先交付、后知道本轮无效）')
      const audit = at(ps, 'audit-apk.mjs', 'build-apk')
      const writeInfo = at(ps, '--write-build-info --sidecar', 'build-apk')
      order(audit, writeInfo, 'build-apk：sidecar 排在审计之前（给不合格的包留证据，等于把谎写得更像真的）')
      /* 卡片第 8 步「出包前保存旧 XML/日志」：`gradle clean` 连上一轮的 C2 XML 一起删，
       * 同名 APK 与同名 sidecar 被这一轮覆盖——三处全在 gitignore 里，没人提醒就等于证据没了。
       * 位置要求在"抢到锁之后、clean 之前"：并行两轮一起搬会把彼此搬走，搬晚了原件已经没了。 */
      const archive = at(ps, '--archive-previous', 'build-apk')
      const clean = at(ps, 'clean assembleRelease', 'build-apk')
      order(acquire, archive, 'build-apk：保全旧证据没排在抢到锁之后（两轮出包并行会互相把对方的旧证据搬走）')
      order(archive, clean, 'build-apk：保全旧证据排在 gradle clean 之后（上一轮 C2 的 XML 早被删了才想起来保）')
      /* 每一处外部调用（`& ...` 起手的行）后面都要跟着一个退出码判定。
       * 数总数不行——原来这条只比 `& $Node` 与检查次数，摘掉一处检查后 8 对 8 照样绿，
       * 判据红在它要防的那件事上才算牙。aapt 那处是管道取形状（读不到 versionName 就 throw），
       * 不以 `& ` 起手，落在规则外。 */
      const calls = [...ps.matchAll(/^[ \t]*& [^\n]+/gm)].map((x) => ({ i: x.index, text: x[0].trim() }))
      const unchecked = calls.filter((c, k) => {
        const end = k + 1 < calls.length ? calls[k + 1].i : ps.length
        return !/\$LASTEXITCODE/.test(ps.slice(c.i, end))
      })
      if (unchecked.length) {
        bad.push(`build-apk 有 ${unchecked.length} 处子进程调用没看退出码（失败了也当没事）：${unchecked.map((u) => u.text.slice(0, 40)).join(' ¦ ')}`)
      }
      /* —— 模拟器出包（emulator/build-emu.mjs）—— */
      const imp = /^import \{([^}]*)\} from '\.\.\/build-fingerprint\.mjs'/m.exec(emu)
      if (!imp) bad.push("build-emu 不再从 '../build-fingerprint.mjs' 取锁与指纹（串行与指纹的口径又长回脚本里）")
      else {
        for (const need of ['fingerprint', 'lockAcquire', 'lockRelease', 'writeReadOnlyJson', 'GROUP_ORDER']) {
          if (!imp[1].includes(need)) bad.push(`build-emu 的 import 少了 ${need}（那一半口径没人从唯一出处取了）`)
        }
      }
      const emuAcquire = at(emu, 'acquireLock();', 'build-emu')
      /* 批 CU 之后 build-emu 只有一处 make-payload 调用（换 ABI / 恢复 arm64 那套整体退役），
       * 锚点收窄到那一次调用的收尾括号，仍然只命中一次。 */
      const emuPack = at(emu, "'make-payload.mjs')]", 'build-emu')
      order(emuAcquire, emuPack, 'build-emu：抢锁没排在写 assets 之前')
      if (!emu.includes("process.env.DI_ASSETS_LOCK_OWNER = 'build-emu'")) {
        bad.push('build-emu 没告知子脚本"父级已占锁"')
      }
      const emuAudit = at(emu, "'audit-apk.mjs'", 'build-emu')
      const emuSidecar = at(emu, "'--write-build-info'", 'build-emu')
      order(emuAudit, emuSidecar, 'build-emu：sidecar 排在审计之前')
      const emuCompare = at(emu, "compareSnapshots(fpBefore, snapshot('after')", 'build-emu')
      const emuCopy = at(emu, 'fs.copyFileSync(src, dest)', 'build-emu')
      order(emuCompare, emuCopy, 'build-emu：前后对账排在落产物之后')
      /* process.exit 跳过 finally：失败路径必须自己把锁放掉（红④实测崩一次锁在原地）。 */
      const catchAt = emu.indexOf('} catch (e) {')
      const exitAt = emu.indexOf('process.exit(1);', catchAt)
      const relInCatch = emu.indexOf('releaseLock();', catchAt)
      if (catchAt < 0 || exitAt < 0 || relInCatch < 0 || relInCatch > exitAt) {
        bad.push('build-emu 的失败路径没在 process.exit 之前放锁（exit 跳过 finally，崩一次就把 assets 锁在原地）')
      }
      /* —— 资产打包（make-payload.mjs）—— */
      if (!mp.includes('const parentLockOwner = process.env.DI_ASSETS_LOCK_OWNER')) {
        bad.push('make-payload 不再沿用父级锁（父脚本占着时它会自己撞死）')
      }
      if (!/process\.on\('exit'[\s\S]*?lockRelease\(\{ owner: 'make-payload' \}\)/.test(mp)) {
        bad.push('make-payload 的释锁没挂在 exit 钩子上（本脚本每条失败都是 process.exit，钩子不跑就留死锁）')
      }
      if (!mp.includes('buildInfoOf(fp, { apk: null, upstream })')) {
        bad.push('make-payload 写的随包证据形状变了（apk 必须为 null：包不能哈希自己）')
      }
      if (!/const \{ fp \} = fingerprint\(\{\}\);[\s\S]{0,400}?if \(fp\.incomplete\)/.test(mp)) {
        bad.push('make-payload 不再因"输入不完整"拒绝出包（半棵树也能配上"来源完整"的证据，比没证据更骗人）')
      }
      /* 上游 pin 闸门（2026-11-15，受跟踪配置 upstream-pin.json）：缺 pin / sha 不符 / 脏树 ⇒ 拒跑，
       * 且 gradle 必须真把 pin 传进 includeBuild（-PstrAgentDir）。不带 pin 会编进对方活工作树，
       * 而指纹按 DI_STR_AGENT_DIR 记 ⇒ 产出"指纹说 pin、包里是活树"的分裂包（本仓真踩过两次）。 */
      const pinSpec = JSON.parse(ctx.read('upstream-pin.json'))
      if (!/^[0-9a-f]{40}$/.test(String(pinSpec.sha ?? ''))) bad.push('upstream-pin.json 的 sha 不是 40 位十六进制（pin 身份没有可核对的形状）')
      for (const [label, text] of [['build-apk', ps], ['build-emu', emu]]) {
        if (!text.includes('upstream-pin.json')) bad.push(`${label} 不读受跟踪的 upstream-pin.json（pin 身份又回到口头约定）`)
        if (!/DI_STR_AGENT_DIR/.test(text)) bad.push(`${label} 不再要求 DI_STR_AGENT_DIR`)
        if (!/-PstrAgentDir=/.test(text)) bad.push(`${label} 没把 pin 传进 gradle 的 includeBuild（-PstrAgentDir）：指纹钉了 pin、包里却可能是活树`)
        if (!/rev-parse['",\s]+HEAD/.test(text)) bad.push(`${label} 不核 pin 的 HEAD 与配置 sha 一致`)
        if (!/status['",\s]+--porcelain/.test(text)) bad.push(`${label} 不核 pin 工作树干净（脏树不许当设备证据）`)
      }
      if (!/if \(-not \$Pin\)/.test(ps)) bad.push('build-apk 缺 pin 时不拒跑（-not $Pin 那道闸不在）')
      if (!/if \(!pinnedUpstream\)/.test(emu)) bad.push('build-emu 缺 pin 时不拒跑（!pinnedUpstream 那道闸不在）')
      /* 手抄的指纹数字一律不许出现在脚本里：证据必须由工具当场算（C-004）。 */
      for (const [label, text] of [['build-apk', ps], ['build-emu', emu], ['make-payload', mp]]) {
        if (/["'][0-9a-f]{64}["']/.test(text)) bad.push(`${label} 里出现手抄的 64 位十六进制（证据必须由工具算，不许人抄）`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['三处出包脚本的串行锁、前后对账、审计与证据落位各按先后排好，且没有一处手抄指纹'],
      }
    },
  },
  {
    /* T-BCRED-1 ③（拍板 14，2026-11-23）：`browser-check` 的结论只对"它跑过之后没再动控制台"有效。
     * 产物 = `stepx/test/browser-check.js` 收尾写进系统临时目录的留档（runAt/场景数/失败数）。
     * 三态：留档比 `stepx/console/**` 旧 ⇒ **不作数**（红，先跑一轮再提交）；没有留档 ⇒ **未跑**
     * （绿不成立，detail 明写"不作数"——CI 没有浏览器，这条在那里必然缺留档，不许因此常红）。
     * 不进 17 道闸门（拍板 14 选的就是这一档），算式在这里，产物由 browser-check 自己写。 */
    id: 'browser-check-freshness',
    title: 'browser-check 的留档不比 stepx/console/** 旧（旧 ⇒ 本轮不作数；缺留档 ⇒ 未跑，不折成通过）',
    run: async (ctx) => {
      /* 算式住在 android/browser-freshness.mjs，这里每次从被验树**动态导入**（同 device-guard 口径）：
       * 变异改那份纯模块，本格当场变红——牙才咬在"旧不作数"这句上，而不是咬在别处的文案。 */
      const mod = await import(pathToFileURL(join(ctx.root, 'android', 'browser-freshness.mjs')).href)
      const receipt = join(tmpdir(), 'datainsight-bcheck', 'receipt.json')
      const consoleDir = join(ctx.repo, 'stepx', 'console')
      let newest = { at: 0, file: '' }
      const walk = (d) => {
        if (!existsSync(d)) return
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const p = join(d, e.name)
          if (e.isDirectory()) walk(p)
          else {
            const at = statSync(p).mtimeMs
            if (at > newest.at) newest = { at, file: p }
          }
        }
      }
      walk(consoleDir)
      const self = mod.selfCheck()
      if (!self.ok) return { ok: false, detail: [`新鲜度算式自证失败：${self.detail} —— 守卫没有牙`] }
      /* CI 与开发机共用临时目录时，全新检出会把 `stepx/console/**` 的 mtime 重置为检出时刻，
       * 本机留档在 CI 里必然"过旧"。判据本意是"CI 没有浏览器 ⇒ 未跑/不作数、不折成红"，
       * 这里按环境落地；自证仍先跑，变异牙不受影响。 */
      if (String(process.env.GITHUB_ACTIONS || '') === 'true' || process.env.GITHUB_WORKSPACE) {
        return {
          ok: true,
          detail: [
            `CI 环境不采信本机 browser-check 留档（${receipt}）：全新检出的 mtime 会让它必然过旧 ⇒ 记"未跑/不作数"，界面结论以本地 browser-check 为准`,
            `对照组现读：stepx/console 最新改动 ${newest.file || '（目录不存在）'}${newest.at ? ` @ ${new Date(newest.at).toISOString()}` : ''}`,
            self.detail,
          ],
        }
      }
      const hasReceipt = existsSync(receipt)
      const receiptJson = hasReceipt ? readFileSync(receipt, 'utf8') : ''
      const v = mod.evaluate({ hasReceipt, receiptJson, newestAt: newest.at })
      if (v.state === 'missing') {
        return {
          ok: true,
          detail: [
            `未跑：这一环境没有 browser-check 留档（${receipt}）⇒ 不作数，不折成"界面验证过"`,
            `对照组现读：stepx/console 最新改动 ${newest.file || '（目录不存在）'}${newest.at ? ` @ ${new Date(newest.at).toISOString()}` : ''}`,
            self.detail,
          ],
        }
      }
      if (v.state === 'bad') {
        return { ok: false, detail: [`留档不作数：${v.why}（${receipt}）——写坏/缺 runAt 不等于跑过`, self.detail] }
      }
      if (v.state === 'stale') {
        return {
          ok: false,
          detail: [
            `留档 ${new Date(v.runAt).toISOString()} 早于 console 最新改动 ${newest.file} @ ${new Date(newest.at).toISOString()} ⇒ 本轮 browser-check 结论**不作数**；跑一轮 browser-check 再提交`,
            self.detail,
          ],
        }
      }
      return {
        ok: true,
        detail: [
          `留档 ${new Date(v.runAt).toISOString()} ≥ console 最新改动 ${new Date(newest.at).toISOString()} ⇒ 新鲜（留档记 ${v.scenarios} 场景 / ${v.failed} 失败）`,
          self.detail,
        ],
      }
    },
  },
  {
    id: 'default-honesty',
    title: '缺省不许冒充观测（挂账批 B）：store 三态、两处 "local" 兜底、模型后端段、图的单位与少画',
    run: (ctx) => {
      const read = (p) => stripComments(ctx.read(p))
      const json = read('app/src/main/java/zcx/datainsight/platform/Json.kt')
      const models = read('app/src/main/java/zcx/datainsight/platform/Models.kt')
      const payloads = read('app/src/main/java/zcx/datainsight/platform/EnginePayloads.kt')
      const shapes = read('app/src/main/java/zcx/datainsight/platform/ChartShapes.kt')
      const archive = read('app/src/main/java/zcx/datainsight/platform/ReportArchive.kt')
      const home = read('app/src/main/java/zcx/datainsight/ui/screens/OverviewScreen.kt')
      const settings = read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt')
      const chartsUi = read('app/src/main/java/zcx/datainsight/ui/Charts.kt')
      const contractTest = read('app/src/test/java/zcx/datainsight/platform/AgentContractTest.kt')
      const shapesTest = read('app/src/test/java/zcx/datainsight/platform/ChartShapesTest.kt')
      const archiveTest = read('app/src/test/java/zcx/datainsight/platform/ReportArchiveTest.kt')
      /* C-045 族（2026-11-15）：用户可见话术的取数面——这几份里有"谁在做这件事"的句子。 */
      const wordingAudit = read('app/src/main/java/zcx/datainsight/platform/AuditWording.kt')
      const wordingNotify = read('app/src/main/java/zcx/datainsight/platform/DeviceCapWording.kt')
      const wordingSample = read('app/src/main/java/zcx/datainsight/platform/SampleFlow.kt')
      const wordingRunId = read('app/src/main/java/zcx/datainsight/platform/RunIdentity.kt')
      const wordingInProc = read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt')
      const wordingStorage = read('app/src/main/java/zcx/datainsight/platform/StorageRows.kt')
      const wordingAgentUi = read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt')
      const wordingDatasetsUi = (read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt'))
      const wordingVm = read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + read('app/src/main/java/zcx/datainsight/AppSideState.kt') + read('app/src/main/java/zcx/datainsight/AppServices.kt') + read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + read('app/src/main/java/zcx/datainsight/AppSamples.kt')
      const bad = []
      /* ① 三态读取器只有一份，且模型面把"没说"写成类型而不是约定。
       *    这一族缺陷的形态是"缺省值冒充分母/结论"：引擎没带那一段时，界面照样能画出一个
       *    看上去像观测结果的数字——用户无从分辨那是实况还是兜底（M3-C-052 同口径）。 */
      if (!json.includes('fun JSONObject.optBooleanOrNull')) bad.push('没有"读不到就是 null"的布尔读取器（布尔面回到折成 false）')
      if (!json.includes('fun JSONObject.optIntOrNull')) bad.push('没有"读不到就是 null"的整数读取器（份数面回到折成 0）')
      for (const want of ['val persist: Boolean?', 'val unreadable: Int?', 'val degraded: Boolean?', 'val reported: Boolean', 'val persistLabel: String']) {
        if (!models.includes(want)) bad.push(`StoreStatus 不再区分"没说"与"是那个值"：缺 ${want}`)
      }
      /* ② 解析层：缺段构造出来的必须是全空的不确定，不是"落盘已关 + 0 份"。 */
      if (!payloads.includes('StoreStatus("", null, null, null, null, null)')) bad.push('没有 store 段时又开始填 false/0（凭空造一次降级）')
      if (!payloads.includes('persist = storeJson.optBooleanOrNull("persist")')) bad.push('persist 不再按三态读')
      if (/persist = storeJson\.optBooleanOr\(/.test(payloads)) bad.push('persist 又回到折成 false 的读法')
      /* ③ 界面：断言"降级"只能在真观测到时成立。批 CT-1-f 之后降级横幅改吃本机沙箱现读
       * （读不出的件数），而 persist / lastWriteError **没有本机对应物** ⇒ 那两格不写，
       * 钉它们的四条断言随引擎读数退役（取代者＝下面这条"只认真数出来的件数"）。 */
      /* 批 UI-CHAT-1：概览改成只读仪表盘后，这一格由「本机数据」卡承担——
       * 只有在**真数出**读不出的件时才摆提示，且句子里带份数。 */
      if (!home.includes('state.dataProblems.isNotEmpty()')) bad.push('概览不再按本机沙箱现读决定要不要提示（读不出的件数被折成常量）')
      if (!home.includes('${state.dataProblems.size} 件记录读不出')) bad.push('提示句不再带真实份数：没有读不出的件时也会摆，或有件时不说几件')
      if (/store\.persist/.test(home)) bad.push('首页又在念引擎那份落盘三态：运行面已退役，这一格没有本机出处')
      /* ④ 两处替插件宣布执行方式的 "local" 兜底都不许回来。
       *    档案侧的锚点**带上行尾那个逗号**：本文件 engine() 里也有一句
       *    `const transport = json.optString("transport", "")`，不带逗号的子串两句都命中——
       *    那样"只把档案这一处的兜底改回 local"就红不了，判据成了没牙的那把尺。 */
      if (!payloads.includes('transport = json.optString("transport", ""),')) bad.push('智能体档案没声明通道时又开始替它说 local')
      if (/transport = json\.optString\("transport", "local"\)/.test(payloads)) bad.push('通道又折成 "local"：没声明的那一格被替插件宣布成本地通道')
      /* ⑤ 模型后端：段在而判定键没读到 ⇒ 整段不认（与本文件 engine()/agent() 同一口径）。 */
      if (!payloads.includes('val enabled = mb.optBooleanOrNull("enabled")')) bad.push('模型后端的 enabled 不再按三态读')
      if (!payloads.includes('if (enabled == null || ready == null) null')) bad.push('模型后端段缺判定键时又开始折成"已关"')
      if (/ModelBackendStatus\(\s*\n?\s*mode = mb\.optString\("mode", "off"\)/.test(payloads)) bad.push('mode 又折成结论 "off"')
      /* ⑥ 单位与少画：生产出来就得有人读，而且写法只有一份（屏与导出各拼一套迟早分叉）。 */
      for (const want of ['val unitSuffix', 'val valueTitle', 'val skippedSuffix']) {
        if (!shapes.includes(want)) bad.push(`ChartSeries 少了 ${want}：屏与导出各拼一次，早晚分叉`)
      }
      /* 图名那一行有两处消费者：屏上的标题与 TalkBack 的读屏等价物。只认"出现过"，
       * "改了一处、另一处仍自己拼列名"这种半改就红不了——数出现次数才拦得住分叉。 */
      const titleUses = (chartsUi.match(/series\.valueTitle/g) ?? []).length
      if (titleUses < 2) bad.push(`图上只有 ${titleUses} 处用 valueTitle（另一处自己拼列名 ⇒ 看得到的人有单位、读屏的人没有）`)
      for (const want of ['series.unitSuffix', 'series.skippedSuffix']) {
        if (!archive.includes(want)) bad.push(`Markdown 里的图少了 ${want}（出应用就成一串没口径的裸数字）`)
      }
      /* ⑦ 每一处都要有 JVM 样本点名：静态锚点证的是形状还在，样本证的才是行为真的分得开。
       *    名单口径与 report-archive 同款——**既认测试名也认那句独有的断言**：
       *    只把断言删掉、测试名留着（"样本还在其实已经空转"）也要红。 */
      /* ⑥b 引擎侧模型时限在测试里只能**现取**，不许复述（批 BQ / D7 `T-BUDGET-OWNERSHIP-1` 完成判据③）。
       *   为什么这条要在 JS 侧再钉一次：Kotlin 那支样本自己会读文件，所以"抄回一个常数"之后
       *   它**仍然可能是绿的**（135_000 恰好还是引擎的值）——行为测试证不了"来法"，
       *   而来法才是这一族的缺陷面：两处权威各自过期时互相遮丑。 */
      /* 批 CB（D3-D-058 落地，T-BUDGET-OWNERSHIP-1）：次序形状已退休——应用侧不再有工作预算，
       * 也就没有"客户端要盖过引擎时限"这回事；"必须现取 DEFAULT_DEADLINE_MS"那一半随判据一起作废
       * （没有消费者了）。保留"出现模型时限常数即红"这一条：应用侧不该再有这一类数。 */
      if (/135_000/.test(contractTest)) bad.push('AgentContractTest 里又出现模型时限常数（135_000）：应用侧不该有这一类数（预算归 agent）')
      /* store 三态那三条 JVM 样本原住那支回环客户端测试（随批 CT-1-f 退役）；它们钉的是解析层
       * 而不是运输层，所以**样本跟着被测对象搬进 AgentContractTest**（改成直接喂 EnginePayloads.health），
       * 三条一条不少——删运输层不许顺手删掉三态的行为凭据。 */
      const samples = [
        [contractTest, 'health 没带 store 段时落盘状态说未知而不是关', 'store 缺段', 'assertTrue(store.persistLabel.startsWith("未标注"))'],
        [contractTest, 'health 带 store 段却没写 persist 时不判降级也不说已关', 'store 缺单键', 'assertEquals("未标注（这一段没回 persist）", store.persistLabel)'],
        [contractTest, 'health 真读到落盘关闭时仍判降级', '真值没被软掉', 'assertEquals("关（仅内存，重启即丢）", store.persistLabel)'],
        [contractTest, '模型后端段缺判定键时整段不认而不是说已关', '模型后端整段不认', 'assertNull(health.modelBackend)'],
        [contractTest, '档案没声明通道时留空不替它说 local', '档案通道', 'assertEquals("", profile!!.transport)'],
        [shapesTest, '百分数列的单位进图名与读屏等价物', '单位有消费方', 'assertEquals("占比（%）", chart?.valueTitle)'],
        [archiveTest, 'Markdown 里的图带单位与少画说明', 'Markdown 两格', 'markdown.contains("各门店销售额（%）：")'],
      ]
      for (const [text, name, what, shape] of samples) {
        if (!text.includes(name)) bad.push(`没有点名「${what}」的 JVM 样本（${name}）`)
        if (!text.includes(shape)) bad.push(`样本「${name}」不再真问「${what}」（断言 ${shape} 不在了：名字还在、人已空转）`)
      }
      /* ⑧ 反空转：读不到任何一份文件时不许"全绿通过"——名单里每一份都要在场且非空。
       *    （旧注释写死"十份文件"，而名单实际是十几项且会随竖切增减——按"删复述、改指路"
       *    把数从措辞里拿掉，改成对名单本身负责的说法。） */
      const scanned = [json, models, payloads, shapes, archive, home, settings, chartsUi, contractTest, shapesTest, archiveTest,
        wordingAudit, wordingNotify, wordingSample, wordingRunId, wordingInProc, wordingStorage, wordingAgentUi, wordingDatasetsUi, wordingVm]
      if (scanned.some((t) => t.length < 200)) bad.push('有文件读出来是空的（判据在拿空串比锚点）')
      /* ⑨ C-045 族（2026-11-15，T-WORDING-ENGINE-REST-1）：用户可见话术不许再指认已退役的引擎。
       * 只钉**逐条现读过会走到**的那几句；历史迁移说明（「旧引擎库…」）与「不再经引擎」这类真话不在名单里。 */
      const wording = [wordingAudit, wordingNotify, wordingSample, wordingRunId, wordingInProc, wordingStorage,
        wordingAgentUi, wordingDatasetsUi, wordingVm, home].join('\n')
      for (const gone of ['引擎没给出审计状态', '引擎标注本轮没有可溯源的引用编号', '引擎给出「',
        '引擎失联', '引擎还没交出智能体档案', '列角色按引擎自动挑选', '设置页「引擎」',
        '去设置页看引擎是否就绪', '引擎会算出列画像', '引擎没有返回数据集编号', '引擎没返回任何档案',
        '按引擎自动挑选跑', '在引擎侧取不回行', '先确认引擎就绪', '这一格的出处在引擎侧']) {
        if (wording.includes(gone)) bad.push(`用户话术里又出现对已退役引擎的指认「${gone}」（C-045）`)
      }
      /* 旧「去设置页看模型接入状态」「智能体清单还没出来」住在两个无调用的私有函数里；
       * P1.3 detekt 扩面（UnusedPrivateMember）删除死代码后，承诺句改钉仍在用户通路上的措辞
       * （设置页入口「模型接入」与「智能体档案还在加载」）——判据不替死代码作证。 */
      for (const want of ['报告没有给出审计状态', '报告标注本轮没有可溯源的引用编号', '运行中断',
        '智能体档案还在加载', '本机功能清单未加载', '去设置页「模型接入」',
        '但没有返回数据集编号', '本机没给出任何档案', '按本机自动挑选跑',
        '这份数据在本机沙箱取不回原始行或正文', '数据在本机沙箱', '已退役的引擎那一路']) {
        if (!wording.includes(want)) bad.push(`话术里的承担句不在了「${want}」：改文案不许把「谁来做」也一起删掉`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length
          ? bad
          : [`store 三态（缺段全 null + 首页只认真值）· 两处 "local" 兜底已摘 · 模型后端缺键整段不认 · 单位与少画进屏（两处）也进 Markdown · ${samples.length} 条 JVM 样本点名且各问到那一句（读 ${scanned.length} 份）`],
      }
    },
  },
  {
    id: 'evidence-tristate',
    title: '采证三态不许把"没采到证"读成通过或判据红（挂账批 C + 通道③ D7-T-FLAKE-1）：缺口账、退出码、聚合器、前提判定各读一次',
    run: async (ctx) => {
      const strip = (rel) => stripComments(ctx.readFile(join(ctx.repo, rel)))
      const NEED = ['stepx/test/evidence-state.js', 'stepx/test/gates.js', 'stepx/test/studio-check.js',
        'stepx/test/agent-check.js', 'stepx/test/auth-check.js', 'stepx/test/loop-check.js',
        'stepx/test/studio-login-check.js', 'stepx/test/diag-check.js',
        /* 通道③的两处当场观测之一住在夹具自己那侧（D7-T-FLAKE-1）：台账一断，锁②就没了读数。 */
        'stepx/test/fixtures/mock-studio-server.js']
      const absent = NEED.filter((rel) => !existsSync(join(ctx.repo, rel)))
      if (absent.length) {
        return { ok: false, detail: [`采证三态的落点文件不在场：${absent.join('、')}（三态没有出处了）`] }
      }
      const gates = strip('stepx/test/gates.js')
      const studio = strip('stepx/test/studio-check.js')
      const stateSrc = strip('stepx/test/evidence-state.js')
      const fixture = strip('stepx/test/fixtures/mock-studio-server.js')
      const siblings = ['agent-check.js', 'auth-check.js', 'loop-check.js', 'studio-login-check.js', 'diag-check.js']
        .map((f) => [f, strip(`stepx/test/${f}`)])
      const bad = []
      let live = 0
      /* 行为判据统一走 check()：既计数又记账，末行把"实测多少条"印出来（C-053 的计数口径）。 */
      const check = (cond, msg) => { live += 1; if (!cond) bad.push(msg) }
      const hits = (src, needle) => src.split(needle).length - 1

      /* ① 三态口径只许住一处：分类器、缺口账、退出码、末行措辞都从 evidence-state.js 出去，
       *    六道门禁各自 import。第二份实现一旦长出来，"同一件事在两处说成两种"就回来了——
       *    T-165 的根因正是"没采到证"在六处各自折成退出码 1，于是每次都要有人读日志才能分辨。 */
      for (const [f, src] of [['studio-check.js', studio], ...siblings]) {
        if (!/require\('\.\/evidence-state'\)/.test(src)) bad.push(`${f} 不再从 evidence-state 取三态口径（各写一份早晚分叉）`)
        for (const name of ['classifyEvidenceError', 'exitCodeTrio', 'verdictLine', 'createEvidenceLedger']) {
          if (new RegExp(`function ${name}\\b`).test(src)) bad.push(`${f} 里又长出第二份 ${name}：一处事实两处权威`)
        }
      }

      /* ② 导出集钉在探针这边（M3-C-023 口径）：摘掉一个符号 = 让某个调用点静默拿到 undefined，
       *    而 undefined 参与比较时"永远不成立"，比直接报错更难发现。 */
      const E = createRequire(join(ctx.repo, 'stepx', 'test', 'ci-probe-anchor.js'))(join(ctx.repo, 'stepx', 'test', 'evidence-state.js'))
      const WANT_EXPORTS = ['UNREACHABLE_CODES', 'ASSEMBLY_CODES', 'TRANSPORT_WORDING', 'errorCodes',
        'classifyEvidenceError', 'stackOriginFile', 'isEvidenceFailure', 'errMessage',
        'isTransportWording', 'isWebSocketWording', 'judgeLoopbackPremise', 'targetFromMessage', 'probePortNow',
        'createEvidenceLedger', 'exitCodeTrio', 'verdictLine']
      /* 名字以 `_CODES` / `_WORDING` 收尾的是常量（Set / RegExp），其余是函数。
       * 类型判错会把"摘掉一个符号"读成"导出对得上"——摘掉的符号参与比较时永远不成立。 */
      const wantKind = (k) => (/_CODES$|_WORDING$/.test(k) ? 'object' : 'function')
      const wrongExports = WANT_EXPORTS.filter((k) => typeof E[k] !== wantKind(k))
      if (wrongExports.length) bad.push(`evidence-state 的导出对不上：${wrongExports.join('、')}`)

      /* ③ 分类器验的是**被检出的那一份**（与 eol-anchors ② 同口径），不是本进程顺手加载的那一份。
       *    这一族缺陷的形状是"归因方向被合并"：传输层失败与装配失败说成同一件事，
       *    缺口账就失去 T-090 / D7-T-OBS-1 那种"是抖动还是没做成"的分辨力。 */
      const mkErr = (msg, code) => Object.assign(new Error(msg), code ? { code } : {})
      check(E.classifyEvidenceError(mkErr('fetch failed', 'ECONNREFUSED')) === 'unreachable',
        'ECONNREFUSED 没归成"回环未连通"：传输层失败又被折回判据红')
      check(E.classifyEvidenceError(mkErr('fetch failed')) === 'unreachable',
        '只有消息没有码的 fetch failed 没归成 unreachable（undici 不一定交码）')
      check(E.classifyEvidenceError(mkErr('打开夹具失败', 'ENOENT')) === 'assembly',
        'ENOENT 没归成装配失败（文件/模块根本没起来 ≠ 连不上）')
      check(E.classifyEvidenceError(new Error('变异锚点命中 0 次')) === 'assembly',
        '认不出的错误没保守折成装配：说成"没测成"永远比说成"判据红"更接近事实')
      check(E.classifyEvidenceError(mkErr('connect ECONNREFUSED 127.0.0.1:7788', 'ECONNREFUSED'))
        !== E.classifyEvidenceError(mkErr('锚点落空', 'ENOENT')),
        'unreachable 与 assembly 折成了同一类（缺口账只剩"有没有红"，归因方向没了）')

      /* ④ 现场复检与栈顶归因：这两处一坏，缺口那一行就只剩一句"没连上"，读的人无从判断
       *    是抖动已过还是站点真死了。targetFromMessage 的锚点用 transportDetail 的**真实产出形状**。 */
      const tgt = E.targetFromMessage('connect failed：cause=ECONNREFUSED 目标=127.0.0.1:7788')
      check(tgt && tgt.host === '127.0.0.1' && tgt.port === 7788, '读不出 transportDetail 交给现场复检的那个目标')
      check(E.targetFromMessage('没有目标的抛错') === null, '读不出目标就是读不出，不许瞎猜一个端口')
      const v6 = E.targetFromMessage('目标=[::1]:7788')
      check(v6 && v6.host === '::1' && v6.port === 7788, 'IPv6 形状的目标抠不出来（现场复检会退化成"unknown"）')
      const forge = (file) => Object.assign(new Error('x'), { stack: `Error: x\n    at fn (${file}:1:1)` })
      const asPath = (seg) => join(ctx.repo, 'stepx', ...seg)
      check(E.isEvidenceFailure(forge(asPath(['test', 'harness-only.js']))) === true,
        '栈顶落在 stepx/test/ 里的抛错没被认成采证失败（harness 自己的错又算到产品头上）')
      check(E.isEvidenceFailure(forge(asPath(['lib', 'model-studio.js']))) === false,
        '栈顶在产品代码里的抛错被折成采证失败（真缺陷从此按"没采到证"放行）')
      check(E.isEvidenceFailure(forge(asPath(['test', 'evidence-state.js']))) === false,
        '缺口账自己那一路栈没被排除：尺子把自己也当成被测对象，任何一次记录都能自我判成缺口')
      /* 参数守卫：这一支不打网络，专防"恒返回某个读数"的兜底化——守卫一摘，空目标也会给出 listen。 */
      check(await E.probePortNow('', 0) === 'unknown', '端口现场复检没做参数守卫：目标读不出来时也照样给一个读数（装饰）')
      check(await E.probePortNow('127.0.0.1', 70000) === 'unknown', '端口越界没被拒（守卫被摘 ⇒ 每次都能"复检"出一个形状）')

      /* ⑤ 缺口账 + 三态退出码 + 末行措辞：这是本批要的东西，也是变异最容易下的刀口。
       *    两条自测缺口记在 ci-probe-anchor 这本**独立账**上（不进任何门禁的缺口计数），
       *    它们的打印行被就地接住当判据读——理由有二：① 标记文本正是给人看的那张证据，
       *    格式漂了必须当场红；② 本判据要在全量 171 份变异树里各跑一遍，真印出去会变成
       *    "闸门日志里满屏 ⚠ 采证缺口"，读的人以为哪道门禁掉了。studio-check [7] 印出来
       *    是因为它一轮只跑一次、且紧邻自测段有前言；这里两者都不成立，故接管而不外印。 */
      const ledger = E.createEvidenceLedger('ci-probe-anchor')
      const realWrite = process.stdout.write.bind(process.stdout)
      const sink = []
      process.stdout.write = (chunk) => { sink.push(String(chunk)); return true }
      let recorded = []
      try {
        recorded = [
          await ledger.record('[锚点] 造一条 unreachable', mkErr('fetch failed：连不上回环（目标=127.0.0.1:1）', 'ECONNREFUSED')),
          await ledger.record('[锚点] 造一条 assembly', new Error('变异锚点命中 0 次')),
        ]
      } finally {
        process.stdout.write = realWrite
      }
      const printed = sink.join('')
      check(printed.includes('采证缺口[unreachable] ci-probe-anchor') && printed.includes('采证缺口[assembly] ci-probe-anchor'),
        `缺口标记不再带"[类别] 台账名"：${printed.replace(/\n/g, ' ⏎ ').slice(0, 160) || '(一条都没印出来)'}`)
      /* 边界字符在这里不是讲究而是必需：样本消息本身写着"（目标=127.0.0.1:1）"，
       * 只比 `目标=` 的话，把标记里的 `｜目标=` 字段整支删掉也照样"命中"——第一版就是这么漏掉
       * 这支变异的（负向对照把它抓回来了）。认字段就认它的分隔符，不认消息里的同形串（C-053）。 */
      check(/采证缺口\[unreachable\][^\n]*｜目标=127\.0\.0\.1:1\s*｜端口此刻=/.test(printed),
        'unreachable 那一条没把"｜目标= …｜端口此刻= …"两个字段一起交出来：现场复检成了装饰（D7-T-OBS-1 要的正是这一格）')
      check(!/采证缺口\[assembly\][^\n]*｜目标=/.test(printed),
        'assembly 那条凭空多出一个｜目标=（读不出时猜端口 ⇒ 现场复检读的是猜出来的那一个）')
      check(recorded.length === 2 && /ci-probe\.mjs|probe-checks-device-build\.mjs/.test(recorded[0].stackTop),
        '缺口标记没记下栈顶：红之后没人能找到抛出点')
      const emptyLedger = E.createEvidenceLedger('ci-probe-empty')
      check(ledger.count === 2, `缺口账的条数不对（记两条读到 ${ledger.count} 条：count 从方法改属性这类搬家会静默少记）`)
      const t = ledger.tally()
      check(t.total === 2 && t.unreachable === 1 && t.assembly === 1,
        `缺口账分类计数对不上：合计 ${t.total}／unreachable ${t.unreachable}／assembly ${t.assembly}`)
      check(E.exitCodeTrio(1, ledger) === 1, '有真红时退出码没优先给 1：一堆缺口能把红洗成"不作数"')
      check(E.exitCodeTrio(0, ledger) === 2, '有缺口、零真红时没给退出码 2（"没采到证"又折成通过或判据红）')
      check(E.exitCodeTrio(0, emptyLedger) === 0, '零缺口零真红时不该给非 0')
      /* 措辞钉结构特征，不钉词：缺口那一行合法地写着"不是通过，也不是产品缺陷"，
       * 拿 includes('通过') 当禁令会把自己判红（本批在 studio-check [7] 现场踩过一次，留此备忘）。 */
      const gapLine = E.verdictLine('x', 10, 0, ledger)
      check(gapLine.startsWith('⚠') && gapLine.includes('不作数') && !gapLine.includes('✅'),
        `有缺口时的末行不再是"不作数"这一支：${gapLine}`)
      check(!/(?:^|[^\d])0 条采证缺口/.test(gapLine), `有缺口却声称 0 条采证缺口：${gapLine}`)
      check(E.verdictLine('x', 10, 1, ledger).startsWith('❌'), '有真红时末行没打 ❌（红与缺口同形）')
      check(E.verdictLine('x', 10, 0, emptyLedger).startsWith('✅'), '零缺口零真红时没打 ✅')

      /* ⑥ 聚合器读三态：verdictOf 是唯一的判读口，三档缺一档就退化成"通过/不通过"两态。 */
      if (!/function verdictOf\(status\) \{/.test(gates)) bad.push('gates.js 没有 verdictOf：退出码的判读又散回各处')
      for (const want of ["if (status === 0) return 'pass'", "if (status === 2) return 'gap'", "return 'red'"]) {
        if (!gates.includes(want)) bad.push(`verdictOf 少一档（三态退化成两态）：${want}`)
      }
      /* 旧的折法必须彻底不在场：ok 只看 status===0 时，"漏跑"与"跑不过"长得一模一样；
       * 反过来把 2 算进 ok 则是把"没采到证"印成通过——两头的坑各钉一条。 */
      if (/const ok = res\.status === 0/.test(gates)) bad.push('gates.js 又把非 0 一视同仁（ok 只看 status===0：漏跑与跑不过同形）')
      if (!gates.includes("ok: verdict === 'pass', verdict, status: res.status")) bad.push('闸门结果不再带 verdict 三态（ok 与"不作数"没分开记账）')
      for (const want of ["r.verdict === 'red'", "r.verdict === 'gap'", "r.verdict === 'pass'"]) {
        if (!gates.includes(want)) bad.push(`闸门汇总没按 ${want} 分档`)
      }
      /* 真红必须排在"不作数"前面退出：顺序倒了就等于把红洗成不作数（C-038 只加不减）。 */
      check(/if \(failed\.length\) \{[\s\S]{0,500}?process\.exit\(1\)\s*\}/.test(gates),
        '真红那一段不再退 1（红被折成"没采到证"或"通过"）')
      const iRed = gates.indexOf('process.exit(1)')
      const iGap = gates.indexOf('process.exit(2)')
      if (iGap < 0) bad.push('gates.js 没有退出码 2 这条路（缺口又只能折成 1 或 0）')
      else if (iRed < 0 || iRed > iGap) bad.push('「不作数」排在真红前面退出：有红时会被缺口洗掉')
      if (!gates.includes("r.verdict === 'gap' ? '⚠'")) bad.push('缺口在汇总里没单独打成 ⚠（与 ✓/✗ 同形，读结论的人分辨不了）')
      if (!gates.includes('不作数：采证或装配缺口，退出码 2')) bad.push('缺口那一行没写明"不作数：采证或装配缺口"')
      if (!gates.includes('0 道不作数 ✓')) bad.push('全绿那行没声明"0 道不作数"（N/N 通过不再说明本轮有没有缺口）')

      /* ⑦ studio-check 是这套口径的主战场：三处分诊、缺口限定、末行退出码、门槛数值。 */
      if (!/createEvidenceLedger\('studio-check'\)/.test(studio)) bad.push('studio-check 没有自己那本缺口账')
      if (!studio.includes('await evidence.record(`[2] 回环场景')) bad.push('[2] 场景抛错不再记采证缺口（回到冲顶层 exit 1，与判据真红同形）')
      const failInc = hits(studio, 'failures += 1')
      check(failInc === 1, `failures += 1 出现 ${failInc} 处：只许 assert() 里那 1 处，多一处就有第二类事被折成"判据不符"`)
      const triage = hits(studio, 'if (isEvidenceFailure(e)) {')
      check(triage >= 3, `harness 抛错与产品语义不符的分诊只剩 ${triage} 处（[3] 列角色组 / [4] 变异场景 / [5] 等效改写各一处，少一处就把"没连上"判成产品缺陷）`)
      if (!studio.includes('const gaps = evidence.count')) bad.push('studio-check 末段不再读缺口条数')
      if (!studio.includes('if (gaps === 0) {')) bad.push('反空转两道不再受"零缺口"限定（缺口带走块数时会被判成空转红）')
      const iFloor = studio.indexOf('performed >= FLOOR_PERFORMED')
      const iGuard = studio.indexOf('if (gaps === 0) {')
      if (iFloor > 0 && (iGuard < 0 || iGuard > iFloor)) bad.push('门槛判红排在零缺口限定之前：同一个倒序的另一半')
      const floor = Number((/const FLOOR_PERFORMED = (\d+)/.exec(studio) ?? [])[1])
      /* 硬线写死在判据里（不跟着门槛走）：门槛可以合法抬高（批 D-1 实测 83 ⇒ 75），但**降**到
       * 70 以下就是把反空转修绿——上面那条 FLOOR_PERFORMED 变异钉的正是这一行。 */
      check(Number.isInteger(floor) && floor >= 70,
        `FLOOR_PERFORMED=${Number.isInteger(floor) ? floor : '读不出'}（挂账批 C 现读 acct3-sc-run-5/6 各 77 条；批 D-1 第十道扩成两条模型通道后实测 83 条、门槛 75。70 是只许升不许降的硬线）`)
      if (!studio.includes('process.exit(exitCodeTrio(failures, evidence))')) bad.push('studio-check 末行不再走三态退出码')
      if (!studio.includes("main().catch(async (e) => {")) bad.push('studio-check 顶层收场没保持 async（缺口记录要现场复检端口）')
      if (!studio.includes('process.exit(failures > 0 ? 1 : 2)')) bad.push('studio-check 的"跑挂了"仍折成退出码 1（与判据真红共用一个码 = T-165 立案的那处）')
      if (!studio.includes('[7] 采证三态自测')) bad.push('[7] 三态自测段没了：分类器/现场复检/退出码只剩静态锚点没有活体')

      /* ⑧ 五道同类门禁的收场：这一批只要求"没跑完 ≠ 真红"（它们本轮没有缺口账，
       *    有缺口账的是 studio-check；把两件事写成一条判据，以后谁加账都会红一条无关的）。 */
      for (const [f, src] of siblings) {
        check(hits(src, 'process.exit(failures > 0 ? 1 : 2)') === 1,
          `${f} 的三态收场不是恰好 1 处（少 ⇒ 没跑完又折成 1；多 ⇒ 出现第二套收场口径）`)
        if (!src.includes("main().catch(async (e) => {")) bad.push(`${f} 顶层收场没保持 async`)
        if (/main\(\)\.catch\(\(e\) =>/.test(src)) bad.push(`${f} 还留着非 async 的顶层收场（两套并存，走哪条看运气）`)
      }

      /* ⑨ 通道③（D7-T-FLAKE-1）：产品把"没连上"折成降级值交回来时，判据拿到的是"值不符"
       *    而不是抛错——前两通道都接不上，2026-11-01 那两次环境抖动就是这么被写成"产品坏了"。
       *    三条要求：判定必须是**纯函数 + 固定输入**（D5-T-239 的口径：前提要显式进输入，
       *    不许由判据文案反推）；三把锁**逐一**问（只验"全合上给缺口"那一格的话，某一把被摘掉
       *    正向照样绿——叠着写的锁摘掉一把什么也不变，那种判据是装饰）；接线位点要数得出来
       *    （分流被摘＝某一族"值不符"又走回判据红，而这只有数调用点才看得见）。 */
      const WORDY = '目录应来自 live，实际 fallback（连不上 Step Studio（fetch failed；目标=127.0.0.1:7788））'
      const S_GAP = { stubs: [{ port: 7788, http: 0, ws: 0, turns: 0 }], refused: [{ port: 7788, code: 'ECONNREFUSED' }] }
      check(E.judgeLoopbackPremise([WORDY], S_GAP).verdict === 'gap',
        '三把锁全合上却没落成缺口：一次环境抖动仍被写成产品缺陷（D5-T-237 追记的那个形状）')
      check(E.judgeLoopbackPremise(WORDY, S_GAP).verdict === 'gap',
        '条目给成裸字符串（不是数组）就不认了：调用点少写一层 map，锁③会静默失效')
      check(E.judgeLoopbackPremise([WORDY], { stubs: [{ port: 7788, http: 0, ws: 0, turns: 0 }], refused: [{ port: 9999, code: 'ECONNRESET' }] }).verdict === 'red',
        '锁①半边失效：场景故意指向的死端口（「红可归因」那格的裸 net sink）也能被洗成"没采到证"')
      check(E.judgeLoopbackPremise([WORDY], { stubs: [{ port: 7788, http: 0, ws: 0, turns: 0 }], refused: [] }).verdict === 'red',
        '锁①另半边失效：客户端一次请求都没发（接线错最典型的样子），桩自然也收不到东西 ⇒ 真缺陷借道走出去')
      check(E.judgeLoopbackPremise([WORDY], { stubs: [{ port: 7788, http: 3, ws: 0, turns: 0 }], refused: S_GAP.refused }).verdict === 'red',
        '锁②失效：回环明明走通过（桩收到 3 笔 HTTP），值不符照样能赖给环境')
      check(E.judgeLoopbackPremise(['不使用 AI 模型应真的做了一次分组聚合'], S_GAP).verdict === 'red',
        '锁③失效：产品没在任何一条里说过"通道没成"，归因不明也被折成抖动（D5-T-165 立案要避免的洗白）')
      check(E.judgeLoopbackPremise([WORDY], {}).verdict === 'red',
        '台账读不出来时猜了前提：读不到就是读不到，这一格照红')
      check(E.isTransportWording('连不上 Step Studio WebSocket：socket hang up') === true
        && E.isTransportWording('报告数字应逐数可溯，实际 pending') === false,
        '锁③那把文案尺子失真：要么认不出中文那句"连不上"，要么把普通判据词当成传输层原话')

      /* 批 W：模型那一跳的前提（D7-T-CHANNEL-1 / D5-T-245）。核心是**同一份读数、两种问法必须给出
       * 不同结论**——这既防"整窗加总"把方向丢掉，也防"按路"被写成一条放宽的口子。 */
      const WSWORDY = `回落原因应是步数耗尽，实际 "chat-failed"（连不上 Step Studio WebSocket：socket hang up）`
      const HTTPONLY = `回落原因应是步数耗尽，实际 "chat-failed"（连不上 Step Studio（fetch failed））`
      const S_HTTP_ALIVE_WS_DEAD = { stubs: [{ port: 7791, http: 5, ws: 0, turns: 0 }], refused: [], globalTurns: 9 }
      check(E.judgeLoopbackPremise([WSWORDY], S_HTTP_ALIVE_WS_DEAD, 'model-turn').verdict === 'gap',
        'HTTP 活着、模型那一跳一笔都没到时按模型前提问不落缺口：D5-T-245 那次 16/17 还是会被写成"产品坏了"')
      check(E.judgeLoopbackPremise([WSWORDY], S_HTTP_ALIVE_WS_DEAD, 'any').verdict === 'red',
        '同一份读数按 any 问也落了缺口：按路取数被写成了放宽（整窗走通过的东西不能被记成"没采到证"）')
      /* 两把新锁：接线被拼错、通道整条坏了。这两格防的是**新通道自己造出来的假绿**——
       * 它们只在 model-turn 分支上存在，所以各配一支变异（变异表里"锁②′被摘""锁③′被摘"那两支）。 */
      const WSBADTARGET = 'Step Studio WebSocket 连接失败：connect ECONNREFUSED；cause=ECONNREFUSED 目标=127.0.0.1:9999'
      check(E.judgeLoopbackPremise([WSBADTARGET], S_HTTP_ALIVE_WS_DEAD, 'model-turn').verdict === 'red',
        '锁②′失效：WS 地址被拼到别的端口（真接线缺陷）也被记成"没采到证"——real-model.js:147 反对的正是这个写法')
      check(E.judgeLoopbackPremise([WSWORDY], { ...S_HTTP_ALIVE_WS_DEAD, globalTurns: 0 }, 'model-turn').verdict === 'red',
        '锁③′失效：整轮从未有过一次模型回合（通道整条坏了）还被放行成缺口')
      check(E.judgeLoopbackPremise([WSWORDY], { stubs: S_HTTP_ALIVE_WS_DEAD.stubs, refused: [] }, 'model-turn').verdict === 'red',
        '锁③′的兜底被拆：globalTurns 数不出来时静默当 0 或当"未知"跳过（读不出必须照红）')
      check(E.judgeLoopbackPremise([HTTPONLY], S_HTTP_ALIVE_WS_DEAD, 'model-turn').verdict === 'red',
        '锁⑤′失效：只带 HTTP 一路的"连不上"也被拿来给模型那一跳免检——"客户端压根没去开 WS"那种真缺陷借道走出去')
      check(E.judgeLoopbackPremise([WSWORDY], { stubs: [{ port: 7791, http: 5, ws: 1, turns: 1 }], refused: [], globalTurns: 9 }, 'model-turn').verdict === 'red',
        '锁①′失效：模型回合真过完（1 次握手 / 1 个回合），值不符照样能赖给环境')
      check(E.judgeLoopbackPremise([WSWORDY], { ...S_GAP, globalTurns: 9 }, 'model-turn').verdict === 'gap',
        '整窗都没走通那一形在 model-turn 下反而不落缺口（新分支把旧分支挤掉了）')
      check(E.isWebSocketWording(WSWORDY) === true && E.isWebSocketWording(HTTPONLY) === false,
        'WS 那把专属文案尺子失真：要么认不出 WS 连接原话，要么把 HTTP 一路的"连不上"也认成模型那一跳')

      /* 通道③的缺口行必须与 record() 同形（`采证缺口[类别] 台账名 · 位置 ——原因｜目标=…｜端口此刻=…`）：
       * 下游读的就是这一行，两种缺口长两副样子等于让读的人重新学一遍格式。
       * 打印就地接住不外印（与 ⑤ 同一口径：本判据要在全量变异树里各跑一遍）。 */
      const ledger3 = E.createEvidenceLedger('ci-probe-anchor-③')
      const write3 = process.stdout.write.bind(process.stdout)
      const sink3 = []
      process.stdout.write = (chunk) => { sink3.push(String(chunk)); return true }
      let premGap = null
      try {
        premGap = await ledger3.recordPremise('[锚点] 通道③', E.judgeLoopbackPremise([WORDY], S_GAP), [WORDY])
      } finally {
        process.stdout.write = write3
      }
      const printed3 = sink3.join('')
      check(/采证缺口\[unreachable\] ci-probe-anchor-③ · \[锚点\] 通道③[^\n]*｜目标=127\.0\.0\.1:7788\s*｜端口此刻=/.test(printed3),
        `通道③的缺口行不再交出"｜目标= …｜端口此刻= …"：${printed3.replace(/\n/g, ' ⏎ ').slice(0, 160) || '(一条都没印出来)'}`)
      check(ledger3.tally().unreachable === 1 && premGap.premise === true,
        `通道③要归进 unreachable 那一类并留住"这是前提缺口"的标记（实际 ${JSON.stringify(ledger3.tally())}）`)
      check(E.exitCodeTrio(0, ledger3) === 2 && E.exitCodeTrio(1, ledger3) === 1,
        '通道③的缺口没参与三态退出码：红优先、无红有缺口记 2，顺序一倒就都是假的')

      /* 接线：五个位点 + 一处自测，少一处就是那一族的"值不符"又走回判据红。
       * 数的是**调用点**而不是函数定义——把某一处摘掉时定义还在，只比定义的锚点不会红。 */
      /* 接线：七个位点 + 两处自测，少一处就是那一族的"值不符"又走回判据红。
       * 数的是**调用点**而不是函数定义——把某一处摘掉时定义还在，只比定义的锚点不会红。
       * 阈值必须跟着真实位点数走：批 W 给 [8] 加了第二处调用点后，`>= 6` 一度退化成
       * "摘掉 [2] 那一处还照样绿"——是变异「[2] 分流从调用点被摘」不生效时抓出来的（D5-T-246）。 */
      const routed = hits(studio, 'await premiseGap(')
      check(routed >= 7, `通道③的分流只剩 ${routed} 处调用点（[2] 场景 / [3] 能力 / [3] 列角色 / [4] 变异 / [5] 等效 / [8] 自测×2 = 7 处；摘掉任意一处都该红）`)
      if (!studio.includes('const mark = openSight()')) bad.push('场景窗没开：读数变回全程序累计，前一格的失败会替后一格"背锅"')
      if (!studio.includes('loopbackRefused.push({ port, code:')) bad.push('网络闸不再记录回环失败 ⇒ 锁①失去独立读数，判定只能靠判据文案（自己证自己）')
      if (!studio.includes('http: s.state.requests.length,')) bad.push('锁②不再从夹具自己那侧取"HTTP 收到过几笔"的读数')
      if (!studio.includes('ws: s.state.upgrades,')) bad.push('读数不再把 WS 握手与 HTTP 请求分开放（批 U 那个加总数一回来，"哪一路没通"就又被压扁了）')
      if (!studio.includes('turns: s.state.turnSeq,')) bad.push('读数不再记模型回合数 ⇒ 模型那一跳过没过去无人能答（D7-T-CHANNEL-1 的前提）')
      if (!studio.includes('globalTurns: stubLedger.reduce')) bad.push('不再交"整轮累计回合数" ⇒ 锁③′失去局部/全局这把形状尺：通道整条坏了会被当成每一窗的抖动，一路放行成缺口')
      if (!/premiseGap\([^\n]*'model-turn'\)/.test(studio)) bad.push('列角色那几组没有按"模型那一跳"问前提（D5-T-245 的形状会重新落成判据真红）')
      if (!/if \(g\.path !== 'pre-model'/.test(studio)) bad.push('列角色那两格 pre-model 的窄口径没了：它们本来就不该让桩收到东西，"值不符"从此能借环境走出去')
      if (!studio.includes('[8] 通道③前提判定自测')) bad.push('[8] 通道③自测段没了：可控制造失败这条路又回到"靠自然复现验收"（真实树 5/5 全绿证明不了任何事）')
      if (!fixture.includes('state.upgrades += 1')) bad.push('夹具不再累计握手数 ⇒ "这一窗走通过一次"读不出来，锁②退化成活集合（一连就断，读了个 0）')
      if (!/stubLedger\.push\(\{ port, state/.test(fixture)) bad.push('夹具不再登记在位台账 ⇒ 通道③失去"本窗建过哪几枚桩"的读数')
      if (!fixture.includes('options.rejectUpgrade === true')) bad.push('夹具不再有"HTTP 活、WS 死"这一档 ⇒ 模型那一跳的前提只能等自然复现（D5-T-237 立过的反面：约 9 次里才红 2 次，跑 5 次没红证明不了任何事）')

      /* ⑩ 反空转：读不到任何一份文件时不许"全绿通过"；行为判据条数也得上眼。 */
      const scanned = [stateSrc, gates, studio, fixture, ...siblings.map(([, s]) => s)]
      if (scanned.some((x) => x.length < 200)) bad.push('有文件读出来是空的（判据在拿空串比锚点）')
      if (live < 12) bad.push(`行为判据只剩 ${live} 条（静态锚点代替不了实测：分类/端口复检/缺口账/退出码/措辞都得真跑一次）`)
      return {
        ok: bad.length === 0,
        detail: bad.length
          ? bad
          : [`三态口径只住 evidence-state 一处（${WANT_EXPORTS.length} 个导出符号）· 行为实测 ${live} 条（分类器 / 目标与栈顶与端口守卫 / 缺口标记格式 / 缺口账与退出码与末行措辞 / 红优先顺序 / 分诊与门槛计数 / 通道③三把锁逐条正反两试，逐条走 check() 计数，不分组报数：分组数字是自己数出来的，数错一次就成了一条假证据）· gates.js verdictOf 三档齐、真红先退、缺口打 ⚠、绿行写"0 道不作数" · studio-check 分诊 ${triage} 处／failures+=1 ${failInc} 处／门槛 ${floor} · 通道③接线 ${routed} 处（[2]/[3]×2/[4]/[5]/[8]）· 五道同类各 1 处三态收场（读 ${scanned.length} 份）`],
      }
    },
  },
  {
    id: 'real-model-honesty',
    title: '真跑档不许把"没真跑"读成绿（批 D-2）：模式判定、三态裁决、通道分诊、gates.js 接线各读一次',
    run: async (ctx) => {
      const strip = (rel) => stripComments(ctx.readFile(join(ctx.repo, rel)))
      const NEED = [
        'stepx/test/real-model-check.js', 'stepx/lib/real-model.js', 'stepx/test/gates.js',
        /* 批 E-2 起这条facet 还管"通道接进了产品面"：能力、共享运行时、界面的由谁生成说法都在射程里，
         * 少任何一份 ⇒ 红（判据没了出处，不许读成"这条过了"）。 */
        'stepx/abilities/_str_agent_dev/stragent_generate_report.js',
        'stepx/abilities/_str_agent_dev/stragent_ask_followup.js',
        'stepx/lib/agent-runtime.js',
        'android/app/src/main/java/zcx/datainsight/platform/Models.kt',
        /* 批 E-4：健康面的模型段要有**唯一**出处，且两处消费方（/health、诊断包）与
         * 界面解析都在射程里——少一份就是"形状没处可量"。 */
        'stepx/lib/model-backend.js',
        'stepx/server.js',
        'stepx/lib/diagnostics.js',
        'android/app/src/main/java/zcx/datainsight/platform/EnginePayloads.kt',
      ]
      const absent = NEED.filter((rel) => !existsSync(join(ctx.repo, rel)))
      if (absent.length) return { ok: false, detail: [`真跑档的落点文件不在场：${absent.join('、')}（诚实性判据没有出处了）`] }

      /* 四件纯函数从**被检出的那一份**装起来（与 evidence-tristate ③ 同口径）：变异树里改了的
       * decide/conclude/triage/endLine 必须被这里真跑到，静态锚点只作补充。装不起来就是红——
       * 门禁自己被改坏时，"读不到判据"绝不允许等于"这条判据过了"。 */
      const req = createRequire(join(ctx.repo, 'stepx', 'test', 'ci-probe-anchor.js'))
      let G = null
      try {
        G = req(join(ctx.repo, 'stepx', 'test', 'real-model-check.js'))
      } catch (e) {
        return { ok: false, detail: [`真跑档门禁装不起来（四件纯函数拿不到）：${e.message}`] }
      }
      const R = req(join(ctx.repo, 'stepx', 'lib', 'real-model.js'))
      const E = req(join(ctx.repo, 'stepx', 'test', 'evidence-state.js'))
      if (typeof G.decide !== 'function' || typeof G.conclude !== 'function' || typeof G.triage !== 'function'
        || typeof G.endLine !== 'function') {
        return { ok: false, detail: [`真跑档没把 decide/conclude/triage/endLine 交给外部尺子（实际 ${typeof G.decide}/${typeof G.conclude}/${typeof G.triage}/${typeof G.endLine}）：三态判读与末行形状只剩门禁自说自话`] }
      }

      const gate = strip('stepx/test/real-model-check.js')
      const gates = strip('stepx/test/gates.js')
      const bad = []
      let live = 0
      const check = (cond, msg) => { live += 1; if (!cond) bad.push(msg) }
      const hits = (src, needle) => src.split(needle).length - 1

      /* ① decide：五格判定各问一次。要害是"自动真跑"这条路根本不存在——真跑必须显式要求。 */
      const FAKE_KEY = 'sk-0000000000000000000000000000c0ffee'
      const mkEnv = (over = {}) => ({
        [R.REAL_MODEL_ENV.backend]: 'real',
        [R.REAL_MODEL_ENV.key]: FAKE_KEY,
        [R.REAL_MODEL_ENV.base]: 'https://provider.invalid/v1',
        [R.REAL_MODEL_ENV.model]: 'probe-model',
        ...over,
      })
      const no = { rehearsal: false, wantLive: false }
      check(G.decide({}, no).mode === 'off', '缺省没判成 off：未启用也可能开始联网（CI 永不联网 ⇒ 这一格必须死）')
      const envReady = G.decide(mkEnv(), no)
      check(envReady.mode === 'off', '开关与 Key 齐了就自动真跑：真跑必须由 DI_REAL_MODEL=1 显式要求')
      const refused = G.decide({}, { rehearsal: false, wantLive: true })
      check(refused.mode === 'refused', `要求真跑而通道开关没开应判 refused，实际 ${refused.mode}（没开关时不许把"要求"当成"已启用"）`)
      const noKey = G.decide(mkEnv({ [R.REAL_MODEL_ENV.key]: '' }), { rehearsal: false, wantLive: true })
      check(noKey.mode === 'gap' && String(noKey.message).includes(R.REAL_MODEL_ENV.key),
        `缺凭据应判缺口并点名变量名，实际 ${noKey.mode}｜${String(noKey.message).slice(0, 80)}`)
      check(!String(noKey.message).includes(FAKE_KEY), '缺口文案里漏出了 Key 的字面值')
      const liveCase = G.decide(mkEnv(), { rehearsal: false, wantLive: true })
      check(liveCase.mode === 'live' && liveCase.base === 'https://provider.invalid/v1' && liveCase.model === 'probe-model',
        `开关+Key+显式要求应判 live 并原样交出地址与模型，实际 ${JSON.stringify({ m: liveCase.mode, b: liveCase.base, mo: liveCase.model })}`)
      const reh = G.decide(mkEnv(), { rehearsal: true, wantLive: true })
      check(reh.mode === 'rehearsal' && /^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(String(reh.base)),
        `回放档必须压过真跑且指向回环地址（不然"回放"会变成另一次真联网）：${reh.mode}｜${reh.base}`)
      check(/fetchImpl: rehearsal \? createReplayFetch\(replayModel\(\), recorder\) : createCountingFetch/.test(gate),
        '回放的 fetch 选择不再是"回放脑或计数真 fetch"（真跑与回放的通道被合并 ⇒ 名叫回放的这一档会打服务商）')
      check(!/\boptions\.key\b/.test(Function.prototype.toString.call(R.createRealModelRun)),
        'createRealModelRun 里出现了 options.key：Key 有了第二条进入路径（绕过"只从环境注入"）')

      /* ② conclude：穷举模式 × 真红 × 缺口 × 可审数字，把"0 只允许出现在真跑档"数干净。
       *    逐条 check() 会把 160 次循环变成 160 条判据（分母虚胖），所以这里扫完再按**规则**判一次。 */
      const MODES = ['off', 'refused', 'gap', 'rehearsal', 'live']
      const combos = []
      const zeroLeaks = []
      const redLeaks = []
      const notRunSaysPass = []
      for (const mode of MODES) {
        for (const failures of [0, 1]) {
          for (const gaps of [0, 2]) {
            for (const auditChecked of [0, 3]) {
              const v = G.conclude({ mode, failures, gaps, auditChecked, reason: 'r' })
              combos.push({ mode, failures, gaps, auditChecked, code: v.code, text: v.text })
              if (v.code === 0 && (mode !== 'live' || failures || gaps || auditChecked === 0)) zeroLeaks.push(`${mode}/${failures}/${gaps}/${auditChecked}`)
              if (failures > 0 && v.code !== 1) redLeaks.push(`${mode}:code=${v.code}`)
              if (v.code !== 0 && /通过/.test(v.text)) notRunSaysPass.push(`${mode}:${v.text}`)
            }
          }
        }
      }
      check(combos.length === MODES.length * 8, `裁决穷举只剩 ${combos.length} 组合（模式名单被改短 ⇒ "0 的准入条件"没被数干净）`)
      check(zeroLeaks.length === 0, `非"真跑档且零真红零缺口且有可审数字"也交出了退出码 0：${zeroLeaks.join('、')}`)
      check(redLeaks.length === 0, `有真红时没退 1（缺口能把红洗成"不作数"）：${redLeaks.join('、')}`)
      check(notRunSaysPass.length === 0, `不作数的结案文案说了"通过"：${notRunSaysPass.slice(0, 2).join('｜')}`)
      /* 可审数字为零时不许冒充结论：这一格是"真跑档但模型一句数字都没写"的形状。 */
      check(G.conclude({ mode: 'live', failures: 0, gaps: 0, auditChecked: 0, reason: '' }).code === 2,
        '真跑但零处可审数字时没退 2（零判断冒充成结论）')

      /* ③ triage 跑在**真客户端**交回的异常上，不跑在想象的形状上（与 [0] 同一族做法，两份互不抄）。 */
      const clientErr = async (kind, status, body) => {
        const client = R.createRealModelClient({
          key: FAKE_KEY, baseUrl: 'http://127.0.0.1:7799/v1', model: 'probe-model',
          fetchImpl: kind === 'net'
            ? () => { throw netErr() }
            : async () => ({ status, ok: status >= 200 && status < 300, async text() { return JSON.stringify(body || {}) } }),
        })
        try {
          await client.complete([{ role: 'user', content: 'x' }], {})
          return null
        } catch (e) {
          return e
        }
      }
      const netErr = () => {
        const err = new Error('fetch failed')
        err.code = 'ECONNREFUSED'
        err.cause = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
        return err
      }
      const triageWant = [
        ['服务商答 400（形状不对）', await clientErr('http', 400, { error: { message: 'bad shape' } }), 'red'],
        ['服务商答 404（路径不对）', await clientErr('http', 404, {}), 'red'],
        ['服务商拒凭据 401', await clientErr('http', 401, { error: { message: 'bad key' } }), 'gap:auth'],
        ['服务商限流 429', await clientErr('http', 429, {}), 'gap:quota'],
        ['对端没答话（500）', await clientErr('http', 500, {}), 'gap:transport'],
        ['连不上（传输层）', await clientErr('net'), 'gap:transport'],
      ]
      for (const [name, err, want] of triageWant) {
        check(err !== null && G.triage(err) === want,
          `通道分诊「${name}」期望 ${want}，实际 ${err === null ? '客户端没报错（这一档没测到）' : G.triage(err)}`)
      }
      check(G.triage(new Error('某个没标 kind 的异常')) === 'red', '认不出 kind 的异常被折成缺口：产品缺陷从此可以借道"没采到证"')
      check(G.triage(Object.assign(new Error('超总时限'), { deadlineExceeded: true })) === 'gap:deadline',
        '超总时限没记成时限缺口（它会和判据真红同形）')
      /* 归因方向：传输层那一条必须被 harness 认成 unreachable 且带 目标=，真红那一条不许带。 */
      const netLine = triageWant.find((c) => c[0] === '连不上（传输层）')[1]
      check(E.classifyEvidenceError(netLine) === 'unreachable' && String(netLine.message).includes('目标='),
        '传输层失败不再同时满足"分类器认成 unreachable + 消息带 目标="：现场端口复检没东西可读')
      const redLine = triageWant.find((c) => c[0] === '服务商答 400（形状不对）')[1]
      check(E.classifyEvidenceError(redLine) !== 'unreachable' && !String(redLine.message).includes('目标='),
        'HTTP 已应答的真红被读成"连不上"（红被洗成缺口）')

      /* ④ 循环没收口那条路：必须**先问 triage**，真红就地判红；缺口账收的是捕获到的真错误。
       *    这一族只能静态钉（子进程跑一遍要 2 秒 × 全量变异树，探针会变成慢动作），
       *    钉的是"接线形状"，行为面由 ①②③ 那份真函数承担。
       *    比对取**分支片段**而不是整份源码：全文件有 9 处 `await evidence.record(`，拿整份比锚点
       *    会让"这一处的 await 掉了"被另外 8 处顶掉——锚点漂了还自称有牙（变异自证跑出来才发现）。
       *    窗口从停因判断那一行起，到该分支的收尾 `  }` 止。 */
      const lines = gate.split('\n')
      const brStart = lines.findIndex((l) => /if \(loop\.stopReason !== 'finish' \|\| !loop\.report\) \{/.test(l))
      const brTail = brStart >= 0 ? lines.slice(brStart, brStart + 20).findIndex((l, i) => i > 0 && l === '  }') : -1
      const branch = brStart >= 0 && brTail > 0 ? lines.slice(brStart, brStart + brTail + 1).join('\n') : ''
      check(branch.length > 300, '[4] 没收口分支定位失败：这一族判据没有出处了（停因判断那一行被改名或拆走 ⇒ 必须同步这里）')
      check(/const want = raw \? triage\(raw\) : null/.test(branch), '没收口分支不再问 triage：通道交回的语义失败会被一律记成缺口（真红优先于缺口这行字没了落点）')
      check(/if \(want === 'red'\) \{/.test(branch), '没收口分支没有真红那条路（bad-request 一类的产品缺陷能借道不作数）')
      check(hits(branch, 'raw || new Error(') === 1, '缺口账又只收合成消息：捕获到的真错误被丢掉，归因方向退化成 assembly')
      check(/await evidence\.record\(/.test(branch), '[4] 记缺口不再 await：现场端口复检还没跑完就读末行标记')
      check(/raw\.transport === true/.test(branch) && /gap\.kind === 'unreachable'/.test(branch),
        '传输层归因方向不再被钉（不可达被记成装配缺口 ⇒ D7-T-OBS-1 那种"抖动还是没做成"没人分得出）')

      /* ⑤ 末行形状与退出码同向（批 D-3 补的那一格）：真跑档首版产物里 off 与 rehearsal 两档
       * 末行印 `✅ …0 条采证缺口`、退出码却是 2 ——「没跑」与「绿」同形，批 D-4 的统计脚本在
       * 3 份旧读数上读到 2 份形状矛盾才把它揪出来。判据跑**出口那一份函数**（G.endLine），
       * 并钉两条出口路径都真的走它：只改函数不改调用点，等于守了个没人调用的小抄。 */
      const q = (s) => JSON.stringify(String(s)).slice(0, 170)
      const el0 = G.endLine({ code: 0, checks: 99, failures: 0, gaps: 0, text: '真跑档判据全绿' })
      const el2 = G.endLine({ code: 2, checks: 99, failures: 0, gaps: 0, text: '本轮没有真跑读数 ⇒ 不作数' })
      const el2g = G.endLine({ code: 2, checks: 99, failures: 0, gaps: 2, text: '2 条采证缺口 ⇒ 本轮不作数' })
      const el1 = G.endLine({ code: 1, checks: 99, failures: 3, gaps: 0, text: '3 条判据真红' })
      check(el0.startsWith('✅') && /99 条判据/.test(el0), `退 0 的末行必须以 ✅ 开头并带条数，实际 ${q(el0)}`)
      check(!el2.startsWith('✅') && el2.startsWith('⚠') && el2.includes('⇒ 本轮不作数'),
        `零真红零缺口但退 2（没真跑/回放档/零处可审）时末行仍冒 ✅：「没跑」与「绿」同形，实际 ${q(el2)}`)
      check(el2.includes('本轮没有真跑读数'), `退 2 的末行把结案依据丢了（读的人只剩一个 ⚠，不知道为什么不作数）：${q(el2)}`)
      check(el2g.startsWith('⚠') && /2 条采证缺口/.test(el2g), `有缺口时末行不再落进 ⚠ 那一支或没带缺口条数：${q(el2g)}`)
      check(el1.startsWith('❌') && /3 条失败/.test(el1), `退 1 的末行不落进 ❌ 或不带失败条数（红被写成不作数）：${q(el1)}`)
      check(hits(gate, 'say(endLine({') === 1 && hits(gate, 'console.log(endLine({') === 1,
        `两条出口路径不再各调一次 endLine（正常 ${hits(gate, 'say(endLine({')} 处／异常 ${hits(gate, 'console.log(endLine({')} 处）：形状守卫只剩函数没人用`)
      check(hits(gate, "verdictLine('真跑档'") === 1,
        `末行措辞的调用点不再是恰好 1 处（${hits(gate, "verdictLine('真跑档'")} 处）：出口绕过 endLine 就会把 ✅ 配在非零退出上`)

      /* ⑥ gates.js 接线：条件注册 + 显式跳过，两处缺一不可，且不许出现无条件 run。 */
      check(/const realModelOn = process\.env\.DI_REAL_MODEL === '1'/.test(gates),
        'gates.js 的启用位不再读 DI_REAL_MODEL（换个变量名就会把"未启用"与"没接线"混成一件）')
      check(hits(gates, "if (realModelOn) run('真模型端到端 real-model-check.js', 'real-model-check.js')") === 1,
        '真模型那道在 gates.js 里的条件注册不是恰好 1 处（漏注册 = 清单里没有这道；两处 = 两套口径）')
      check(!/^\s*run\('真模型端到端/m.test(gates), '真模型那道被无条件 run ⇒ CI 会联网、会把没凭据读成满屏红')
      check(/if \(!realModelOn\) console\.log\(/.test(gates) && gates.includes('跳过：真模型端到端'),
        '未启用时不再单独打跳过行（不进 results 又不说出来 = 漏跑与少一道绿同形）')
      check(gates.includes('不计进"N/N 通过"'), '跳过那行不再声明"不计进 N/N 通过"（分母怎么少了一格没人交代）')

      /* ⑦ 能力装配面（批 E-1/E-2）：真模型通道接进了**产品那条路**，不是只接进门禁自己复制的编排。
       * 能跑函数的都跑函数（switchState 三读法、engineLabel 的真跑那一支都取自被检出的那一份文件），
       * 跑不了的（能力的选择器、Kotlin 的由谁生成说法）才钉静态锚点——纯函数被改坏时静态锚点会跟着红，
       * 而只看锚点会漏掉"函数还在、返回值变了"这一族。 */
      const abilitySrc = strip('stepx/abilities/_str_agent_dev/stragent_generate_report.js')
      const followSrc = strip('stepx/abilities/_str_agent_dev/stragent_ask_followup.js')
      const ktSrc = strip('android/app/src/main/java/zcx/datainsight/platform/Models.kt')
      let RT = null
      try {
        RT = req(join(ctx.repo, 'stepx', 'lib', 'agent-runtime.js'))
      } catch (e) {
        bad.push(`agent-runtime 装不起来（能力侧的由谁生成说法没有出处了）：${e.message}`)
      }
      check(R.REAL_MODEL_TRANSPORT === 'openai_compatible',
        `lib 的 transport 词表不再是 openai_compatible（实际 ${R.REAL_MODEL_TRANSPORT}）：出现第二种写法，两条通道在结果里就分不开了`)
      check(R.realModelSwitchState({}).state === 'off' && R.realModelSwitchState({}).written === false,
        '开关没写应读成"未开启且没写过"')
      for (const v of ['real', 'on', '1']) {
        check(R.realModelSwitchState({ [R.REAL_MODEL_ENV.backend]: v }).state === 'on',
          `开关写 ${v} 应读成开启（只认这三个值，认不出就得说"读不出"）`)
      }
      /* 大小写与空白（批 E-2 第一版判据在这里自己假红了一次，红档留 android/build/acct5-ci-probe-e2-1.txt）：
       * lib 读开关是 trim 完再 toLowerCase()，所以 `REAL` / `On` / ` 1 ` 都**表达了意图**，读成开启是对的。
       * 反过来挡这些值，代价是那台机器静默走不使用 AI 模型——比"多认一种写法"大得多。这条正向钉住折大小写与
       * 去空白，谁哪天把 lowerCase 摘了就当场红。空白值折完为空 ⇒ 与"没写"同形（off / written=false）：
       * 这是有意取的边界（空白没表达任何意图），单独钉一条，免得哪天改成 invalid 时没人发现口径动过。 */
      for (const v of ['REAL', 'On', ' 1 ']) {
        check(R.realModelSwitchState({ [R.REAL_MODEL_ENV.backend]: v }).state === 'on',
          `开关写 ${JSON.stringify(v)} 没读成开启（认得出意图的值被挡回去 ⇒ 这台机器静默走不使用 AI 模型）`)
      }
      check(R.realModelSwitchState({ [R.REAL_MODEL_ENV.backend]: '   ' }).state === 'off'
        && R.realModelSwitchState({ [R.REAL_MODEL_ENV.backend]: '   ' }).written === false,
        '空白开关值不再与"没写"同形：口径在这里动过，但没人交代')
      for (const v of ['maybe', '0', 'false', 'ture']) {
        const s = R.realModelSwitchState({ [R.REAL_MODEL_ENV.backend]: v })
        check(s.state === 'invalid' && s.written === true,
          `开关写 ${JSON.stringify(v)} 读成 ${JSON.stringify(s)}：写了但认不出的值必须是 invalid 且写明写过，`
          + '否则"读不出开关状态"会被说成"已确认关闭"（EX-13 第 4 步那一族换把开关复现）')
      }
      if (RT && typeof RT.engineLabel === 'function') {
        const rl = RT.engineLabel({ transport: 'openai_compatible', backend: 'model', model: 'probe-model' })
        check(/真实模型/.test(rl) && !/真实插件|不使用 AI 模型/.test(rl),
          `能力侧的 engineLabel 把真跑那一支说成别的：${JSON.stringify(String(rl).slice(0, 90))}`)
        check(/规则替身/.test(RT.engineLabel({ transport: 'local', backend: 'rule' })),
          'engineLabel 的"规则替身"那一支被一起改掉：对照面没了')
      }
      check(/transport:\s*REAL_MODEL_TRANSPORT/.test(abilitySrc) && /backend:\s*'model'/.test(abilitySrc),
        '能力的通道选择器不再从 lib 取 transport 词表（自己新写一种拼法 ⇒ 结果里的由谁生成与门禁读的口径分叉）')
      check(/transport:\s*channel\.transport/.test(abilitySrc),
        '能力交出的成功引擎不再由选中的通道决定（写回固定 studio ⇒ 真模型那一轮在结果 JSON 里被说成 Studio）')
      check(/createRealModelRun\(\{/.test(abilitySrc) && /realModelSwitchState\(process\.env\)/.test(abilitySrc),
        '能力不再自己装配真跑通道（批 E-1 的接线退回"lib 有、产品面没接"）')
      check(/real-\$\{channel\.run\.reason\}|`real-/.test(abilitySrc),
        '回落原因不再带通道归属（真模型缺凭据会被界面说成"未登录 Step Studio"）')
      check(/openai_compatible 真模型/.test(followSrc),
        '追问能力的 engine 说法没跟着报告面加真模型那一支（同一条结果在两张卡上说法不同）')
      check(/transport == "openai_compatible"/.test(ktSrc) && /transport == "studio" \|\| transport == "openai_compatible"/.test(ktSrc),
        '界面的由谁生成说法（label 或 isModel）没覆盖 openai_compatible：真模型那一轮会被归成插件、轨迹会被说成"按预设顺序调用的"')
      check(/"real-needs_login"/.test(ktSrc) && /"needs_login" -> "已回落：未登录 Step Studio"/.test(ktSrc),
        '界面回落说法里真模型那一支没了，或 Studio 那条被一起改掉（两条通道缺的东西不同，共一个 slug 就是互相顶替）')
      /* 门禁自己的那条正向锚点也在射程里：E-1 之前它写的是"能力没接入 ⇒ 判红"，接线落地后同批改成正向。
       * 谁把它改回去（或把锚点名单里那一格删掉），这条就红——门禁与产品口径分叉要当场看得见。 */
      check(/for \(const anchor of \['createRealModelRun'/.test(gate)
        && !/assert\(!abilitySource\.includes\('createRealModelRun'\)/.test(gate),
        '真跑门禁又回到"能力没接入 ⇒ 判红"的写法（或正向锚点名单被改空）：批 E-1 的接线没了守它的人')

      /* ⑦ E-4：健康面的模型段。/health 免鉴权，所以这一段既要"说全"（真模型三态上得来），
       * 又要"少说"（Key/地址/缺哪一格一律不出现）。能装起来就跑函数；跑不了就红——
       * 静态锚点只证"字还在"，证不了"三态没有互相顶替"。 */
      const serverSrc = strip('stepx/server.js')
      const diagSrc = strip('stepx/lib/diagnostics.js')
      const ktPayloadSrc = strip('android/app/src/main/java/zcx/datainsight/platform/EnginePayloads.kt')
      let MB = null
      try {
        MB = req(join(ctx.repo, 'stepx', 'lib', 'model-backend.js'))
      } catch (e) {
        bad.push(`model-backend 装不起来（健康面模型段没有出处）：${e.message}`)
      }
      if (MB) {
        const shape = (o) => JSON.stringify(Object.keys(o).sort())
        const offB = MB.modelBackendStatus({})
        check(shape(offB) === shape({ active: 1, enabled: 1, mode: 1, model: 1, ready: 1, real: 1 }),
          `健康面模型段不再是六键（实际 ${shape(offB)}）：界面、诊断包与检查会各读各的`)
        check(shape(offB.real) === shape({ model: 1, ready: 1, state: 1, written: 1 }),
          `真模型子段不再是四键（实际 ${shape(offB.real)}）`)
        check(offB.active === 'rule' && offB.real.state === 'off' && offB.real.written === false && offB.real.ready === false,
          `什么都没开时健康面应读成"不使用 AI 模型、开关没写"，实际 ${JSON.stringify({ a: offB.active, r: offB.real })}`)
        check(!('key' in offB) && !('base' in offB) && !('missing' in offB)
          && !/needs_login|keyPresent|baseProblem/.test(JSON.stringify(offB)),
          '/health 的模型段里出现了凭据位置/地址/缺格这类排查字段：免鉴权面多说一个字都是泄漏')
        const onB = MB.modelBackendStatus({
          [R.REAL_MODEL_ENV.backend]: 'real', [R.REAL_MODEL_ENV.key]: FAKE_KEY, [R.REAL_MODEL_ENV.model]: 'probe-model',
        })
        check(onB.active === 'real' && onB.real.state === 'on' && onB.real.written === true
          && onB.real.ready === true && onB.real.model === 'probe-model',
        `真模型开且凭据齐时健康面读成 ${JSON.stringify({ a: onB.active, r: onB.real })}：界面照它就说不出"真模型在跑"`)
        check(!JSON.stringify(onB).includes(FAKE_KEY), '健康面回执里能拼出 Key 字面值')
        const noKeyB = MB.modelBackendStatus({ [R.REAL_MODEL_ENV.backend]: 'on' })
        check(noKeyB.active === 'real' && noKeyB.real.ready === false,
          `开了但缺凭据时通道仍应被选中、ready 为 false，实际 ${JSON.stringify({ a: noKeyB.active, r: noKeyB.real })}（把"选中"折成"没开"就丢了缺凭据这句提示）`)
        const badB = MB.modelBackendStatus({ [R.REAL_MODEL_ENV.backend]: 'maybe' })
        check(badB.real.state === 'invalid' && badB.real.written === true && badB.active === 'rule',
          `写了但认不出的开关在健康面读成 ${JSON.stringify(badB.real)}：unknown 冒充了"确认关闭"`)
        const studioB = MB.modelBackendStatus({ STEPX_MODEL_BACKEND: 'studio' })
        check(studioB.active === 'studio' && studioB.enabled === true,
          `只开 Studio 时健康面应读成 studio，实际 ${JSON.stringify({ a: studioB.active, e: studioB.enabled })}`)
        const bothB = MB.modelBackendStatus({
          STEPX_MODEL_BACKEND: 'studio', [R.REAL_MODEL_ENV.backend]: 'real', [R.REAL_MODEL_ENV.key]: FAKE_KEY,
        })
        check(bothB.active === 'real',
          '两条通道都开时健康面没把真模型排在前面（与能力那一侧的选择器分叉 ⇒ 界面说 studio、报告写真模型）')
      }
      check(/modelBackendStatus\(process\.env\)/.test(serverSrc) && !/studioStatus\(process\.env\)/.test(serverSrc),
        '/health 的模型段又回到只描述 Studio（真模型开关状态没上运行前提示面）')
      check(/modelBackendStatus\(vars\)/.test(diagSrc),
        '诊断包 config.json 的模型段没走同一个函数：诊断与 /health 早晚各说各的')
      check(/activeModelChannel\(process\.env\) === 'real'/.test(abilitySrc)
        && /require\('\.\.\/\.\.\/lib\/model-backend'\)/.test(abilitySrc),
      '能力的通道分支不再复用 activeModelChannel（通道规则又有了第二份：改一处、另一处不知道）')
      check(/val real: RealModelStatus\? = null/.test(ktSrc) && /val active: String = ""/.test(ktSrc),
        '界面的模型通道 DTO 没有 real/active 两段：引擎交了真模型状态，界面也读不到')
      check(/"真模型开关读不出"/.test(ktSrc) && /real\?\.state == "invalid"/.test(ktSrc),
        '界面把"开关读不出"折回了"未开启"（unknown 冒充确认关闭）')
      check(/real = mb\.optJSONObject\("real"\)/.test(ktPayloadSrc) && /active = mb\.optString\("active", ""\)/.test(ktPayloadSrc),
        '解析层没读 real/active 两段：/health 交了、界面拿不到')

      /* ⑧ 反空转：读到东西的份数 + 行为判据条数下限。
       * 门槛只许更严：批 E-2 之前实测 42 条、下限 32（留 10 的余量）；⑦ 块把开关读法与由谁生成说法
       * 加进来后实测 65，下限按同一余量抬到 55；批 E-4 的健康面块（六键/三态/选中≠就绪/零泄漏）
       * 再加一批后实测值见产物，下限随之上移到 75——停在 55 等于允许"静悄悄少掉二十条判据"。 */
      const scanned = [gate, gates, abilitySrc, followSrc, ktSrc, ktPayloadSrc, serverSrc, diagSrc,
        Function.prototype.toString.call(R.createRealModelRun)]
      if (scanned.some((s) => s.length < 200)) bad.push('有文件读出来是空的（判据在拿空串比锚点）')
      if (live < 75) bad.push(`行为判据只剩 ${live} 条（静态锚点代替不了实测：判定/裁决穷举/分诊/末行形状/开关读法/健康面三态都得真跑一次）`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad
          : [`decide 五格判定真跑（缺省与"开关齐了"都进不了 live、回放钉回环）· conclude 穷举 ${combos.length} 组合：0 只出现在真跑+零红+零缺口+有可审数字，真红恒退 1，不作数文案零"通过" · triage 跑在 ${triageWant.length + 2} 条真客户端异常上（400/404 是真红、401/429 是凭据与限流、500 与连不上是传输）+ 归因方向两条 · endLine 四档真跑（退 0 才许 ✅，退 2 的零缺口轮也冒绿就是"没跑"与"绿"同形）+ 两条出口路径各调一次、措辞调用点恰好 1 处 · [4] 没收口接线静态钉 5 处 · gates.js 条件注册恰好 1 处 + 跳过行 + 无裸 run · ⑦ 能力装配面：开关 12 读法（三态 × 认得出/认不出/空白/大小写）+ 由谁生成说法 2 条真跑 + 静态锚点 8 处（lib 词表 / channel.transport / 自选装配 / real- 前缀 / 追问同形 / Kotlin 说法 / 回落 slug / 门禁正向锚点）· E-4 健康面：六键形状 + 三态（off/on/invalid）+ 选中≠就绪 + 两通道先后 + 零泄漏（行为 10 条）+ 静态锚点 6 处（/health 出处 / 诊断包同函数 / 能力单一出处 / DTO 两段 / 「读不出」说法 / 解析层）（行为判据 ${live} 条，读 ${scanned.length} 份）`],
      }
    },
  }
  ]
}
