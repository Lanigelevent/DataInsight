/* 自动拆分自 ci-probe.mjs：parity-text 域的静态判据（32 条）。 */
export function createParityTextChecks(env) {
  const { createHash, diagnosticsParityCache, existsSync, join, modelVerifyParityCache, pathToFileURL, readFileSync, readdirSync, relative, sessionParityCache, stripComments, studioParityCache } = env
  return [
  {
    id: 'studio-protocol-parity',
    title: '批 CT-1-b：Studio 协议金标——引擎模块重跑与冻结金标逐条比（引擎侧漂移当场红）；金标的出处、用例分母、六组覆盖与二进制规则各有锁',
    run: async (ctx) => {
      /* 立案形状：把站点协议搬进 Kotlin 之前先冻一份**跑出来的**行为金标（D5-T-369：
       * 期望与实现同源就是自己给自己作证）。这把尺子每次重跑引擎模块 + 本地 mock，
       * 与金标逐字比——引擎改了协议而金标没重冻，这里当场红。
       * Kotlin 那一侧由 StudioLoginParityTest 拿同一份金标对账（JVM 闸门），两把尺子共用一份期望。
       *
       * 重跑按**输入摘要**缓存：这把尺子真读的只有四份引擎源 + 取数器 + 冻结器 + 金标，
       * 字节没变就把上一趟读数原样复用（变异自证有 788 支，每支重跑一遍 mock 会把链拖成几小时）。
       * 摘要覆盖了全部输入 ⇒ 缓存命中不代表"没查"，而是"这些字节上一趟刚查过"。 */
      const bad = []
      const baselinePath = join(ctx.android, 'app/src/test/resources/studio-baseline/baseline.json')
      if (!existsSync(baselinePath)) {
        return { ok: false, detail: ['Studio 金标不在场：先跑 DI_APPLY=1 node android/studio-baseline-build.mjs'] }
      }
      const inputs = [
        join(ctx.repo, 'stepx/lib/studio-login.js'), join(ctx.repo, 'stepx/lib/studio-store.js'),
        join(ctx.repo, 'stepx/lib/model-studio.js'), join(ctx.repo, 'stepx/lib/error-code.js'),
        join(ctx.android, 'studio-probe-harness.mjs'), join(ctx.android, 'studio-baseline-build.mjs'),
        baselinePath,
      ]
      const missingInput = inputs.filter((p) => !existsSync(p))
      if (missingInput.length) return { ok: false, detail: [`金标重跑的输入件不在场：${missingInput.join('、')}`] }
      const digest = createHash('sha256').update(inputs.map((p) => readFileSync(p)).reduce((a, b) => Buffer.concat([a, b]))).digest('hex')
      if (studioParityCache.digest !== digest) {
        let rerun
        try {
          const mod = await import(pathToFileURL(join(ctx.android, 'studio-baseline-build.mjs')).href)
          rerun = await mod.checkStudioBaseline(ctx.repo)
        } catch (err) {
          return { ok: false, detail: [`金标重跑器装不起来（引擎模块或取数器坏了）：${err.message}`] }
        }
        studioParityCache.digest = digest
        studioParityCache.rerun = rerun
      }
      const rerun = studioParityCache.rerun
      let doc
      try { doc = JSON.parse(ctx.readFile(baselinePath)) } catch (err) {
        return { ok: false, detail: [`Studio 金标解析不了：${err.message}`] }
      }
      const meta = doc.meta || {}
      const cases = Array.isArray(doc.cases) ? doc.cases : []
      if (!String(meta.generator || '').includes('studio-login.js')) bad.push('金标的 generator 没登记生成它的引擎实现：期望值的出处不可追')
      if (cases.length < 30) bad.push(`金标只 ${cases.length} 条用例（下限 30：六组行为 + 五条出访边界 + 退出复验）`)
      const ids = cases.map((c) => c.id)
      if (new Set(ids).size !== ids.length) bad.push('金标里有重复用例 id')
      const groups = new Set(cases.map((c) => c.group))
      for (const g of ['A-账号', 'B-发码', 'C-登录', 'D-粘贴', 'E-配置', 'F-出访边界']) {
        if (!groups.has(g)) bad.push(`金标缺组「${g}」：覆盖面缩水`)
      }
      /* 规则面分两棵树：镜像树可能不带 .gitattributes（CT-0b 的教训），缺席时整臂跳过并点名。 */
      const attrsPath = join(ctx.repo, '.gitattributes')
      let ruleNote = '本轮跳过：这棵树没带 .gitattributes'
      if (existsSync(attrsPath)) {
        const has = ctx.readFile(attrsPath).includes('studio-baseline/** -text')
        if (!has) bad.push('.gitattributes 少了 studio-baseline/** -text：行尾过滤器会改写逐字对账的金标')
        ruleNote = has ? '-text 规则在场' : '缺规则'
      }
      if (!rerun.ok) bad.push(...rerun.detail)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `引擎重跑与金标逐条一致：${rerun.caseCount} 条用例（含边界证据），ID 两侧各数一遍无差集`,
          `金标出处登记到引擎实现 · 六组覆盖 · 规则面 ${ruleNote}`,
        ],
      }
    },
  },
  {
    id: 'studio-protocol-drift',
    title: '批 CT-1-b：Kotlin StudioProtocol.kt 的每个常量/路径/文案必须在引擎源里读得到（单向漂移尺：Kotlin 发明措辞或引擎漂走当场红）',
    run: (ctx) => {
      /* 立案形状：协议搬进 Kotlin 之后，最便宜的坏法是"顺手改一句文案/一个常量"——
       * 两处各写一套正是这次搬迁要消灭的形状。这把尺子把 Kotlin 协议件里的字符串字面量
       * 逐条拿去引擎语料里读：读不到就是漂了。方向是 Kotlin→引擎（引擎→Kotlin 的行为漂移
       * 由 studio-protocol-parity 与 JVM 对账管）。只扫 StudioProtocol.kt：措辞与常量都收在那一件，
       * 传输/落盘/动作件引用它，不另抄。 */
      const bad = []
      const ktFiles = [
        'app/src/main/java/zcx/datainsight/platform/studio/StudioProtocol.kt',
        'app/src/main/java/zcx/datainsight/platform/studio/StudioCookie.kt',
        'app/src/main/java/zcx/datainsight/platform/studio/StudioChatProtocol.kt',
      ]
      const kt = ktFiles.map((rel) => stripComments(ctx.read(rel))).join('\n')
      const corpus = [
        'stepx/lib/studio-login.js', 'stepx/lib/studio-store.js',
        'stepx/lib/model-studio.js', 'stepx/lib/error-code.js',
      ].map((p) => ctx.readFile(join(ctx.repo, p))).join('\n')
      const unescape = (s) => s.replace(/\\(["\\nrt])/g, (m, c) => ({ '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t' }[c]))
      /* 正则段的一条窄规则：Kotlin/JVM 的字符类里 `[`/`]` 必须转义，而 JS 正则不必
       * （实测 JVM 吃引擎那种 `[\]]` 会报 Unclosed character class）⇒ 以 `^` 开头且含
       * `\[`/`\]` 的段，两侧都剥掉这两个转义后比。只放行这一处差别，其余转义仍逐字比。 */
      const loose = (s) => s.replace(/\\\[/g, '[').replace(/\\\]/g, ']')
      const corpusLoose = loose(corpus)
      const literals = [...kt.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
      let checked = 0
      let regexSegs = 0
      const missing = []
      for (const lit of literals) {
        const text = unescape(lit)
        for (const seg of text.split(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/)) {
          if (seg.length < 6) continue
          checked += 1
          if (corpus.includes(seg)) continue
          const regexLike = seg.startsWith('^') && /\\\[|\\\]/.test(seg)
          if (regexLike) {
            regexSegs += 1
            if (corpusLoose.includes(loose(seg))) continue
          }
          missing.push(seg)
        }
      }
      /* 护栏：扫描面必须活着（下限 40 条），且自测锚点必须读不到——否则这把尺子在空转。 */
      if (checked < 40) bad.push(`只扫到 ${checked} 条字面量（下限 40）：取样通道没活着，这把尺子此刻什么都不能证明`)
      if (corpus.includes('Studio协议漂移自测锚点')) bad.push('自测锚点意外出现在引擎语料里：尺子坏了')
      for (const seg of missing) bad.push(`Kotlin 的措辞/常量在引擎源里读不到：「${seg.slice(0, 60)}」⇒ 要么引擎漂了要么 Kotlin 发明了它`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`Kotlin 协议件 ${checked} 条字面量段逐条在引擎语料里读得到（四份引擎源合读；其中 ${regexSegs} 条正则段按"字符类括号转义"窄规则比；自测锚点读不到）`],
      }
    },
  },
  {
    id: 'studio-chat-protocol',
    title: 'T-STUDIO-LLM-PROTO-1：Studio 回合走站点自己的 /api/projects + WS；帧语义/去重/超时/取消都在，且不再兜回 OpenAI 兼容运输',
    run: (ctx) => {
      const proto = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/studio/StudioChatProtocol.kt'))
      const prompt = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/studio/StudioPrompt.kt'))
      const transport = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/studio/OkHttpStudioChatTransport.kt'))
      const client = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/StudioLlmClient.kt'))
      const studio = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/studio/StudioClient.kt'))
      const chatClient = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/studio/StudioChatClient.kt'))
      const wiring = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt'))
      const bad = []
      for (const need of [
        'wss://studio-api.stepx.com/ws', 'project.switch', 'chat.send', 'message.append',
        'context.update', 'turn.completed', 'turn.failed', 'user.banned',
      ]) if (!proto.includes(need)) bad.push(`Studio 回合协议缺帧/常量：${need}`)
      for (const need of ['ACK_MS = 400', 'IDLE_MS = 40_000', 'TURN_MS = 90_000', 'PING_MS = 25_000']) {
        if (!proto.includes(need)) bad.push(`Studio 回合时间口径缺：${need}`)
      }
      if (!/seen\.add\("\$frameSid:\$seq"\)/.test(proto)) {
        bad.push('message.append 没按 sessionId:seq 去重（同一帧可重复投递）')
      }
      if (!/frame\.has\("turnId"\) && frame\.optString\("turnId", ""\) != currentTurnId/.test(proto)) {
        bad.push('外来 turnId 没被过滤（别的回合的正文会串进来）')
      }
      for (const need of ['flatten', 'projectKey', 'defuseMarkers']) {
        if (!prompt.includes(need)) bad.push(`提示词摊平缺：${need}`)
      }
      for (const need of ['StudioTurnAccumulator', 'StudioChatProtocol.ping', 'StudioChatProtocol.interrupt', 'StudioChatException']) {
        if (!transport.includes(need)) bad.push(`WS 传输缺：${need}`)
      }
      if (!client.includes('chat.chatTurn(')) bad.push('StudioLlmClient 没走 StudioChatPort.chatTurn（又兜回 OpenAI 兼容运输）')
      if (client.includes('OpenAiCompatLlmClient')) bad.push('StudioLlmClient 仍把 Studio 当 OpenAI 兼容端点（站点 404 的成因）')
      /* D5-T-425 写侧（2026-12-02）：成功/失败各落一行，没报的令牌留 null；接线必须指向台账。 */
      if (!client.includes('result.totalTokens.takeIf { it > 0 }, true, null')) {
        bad.push('Studio 成功回合不落用量账（没报的令牌会被写成 0 或整行消失）')
      }
      if (!client.includes('false, "model_unavailable"')) bad.push('Studio 失败回合不落账（失败被演成没发生）')
      /* 写侧必须落在 Studio 回调块里：LOCAL 通道也有一次 append，只查"文件里出现过"会让
       * Studio 写被摘掉后仍然为绿（run 3778 变异「入参递给空气」没被抓住的根因）。 */
      if (!/studioInProcessReady\(\)\s*\}\)\s*\{[^}]*?ModelUsageLedger\.append\(/.test(wiring)
        || !wiring.includes('ModelUsageLedger.UsageRow(')) {
        bad.push('用量台账写侧没接线（D5-T-425 又断）')
      }
      for (const need of ['sessionCookie()', 'chatTurn(', 'createProject(', 'StudioProtocol.PROJECTS_PATH']) {
        if (!chatClient.includes(need)) bad.push(`StudioChatClient 缺回合供给：${need}`)
      }
      if (!studio.includes('StudioChatClient(env, store, transport)')) {
        bad.push('StudioClient 没把回合供给装到独立持有者上（聊天面混回登录件）')
      }
      if (!wiring.includes('localServices.studioClient?.let') || !wiring.includes('studio.chat')) {
        bad.push('realClient 没把 Studio 回合供给接进 StudioLlmClient')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['WS 回合帧/去重/过滤/超时/取消齐 · 提示词摊平与指纹在 · StudioLlmClient 走 StudioChatPort · 项目创建接线'],
      }
    },
  },
  {
    id: 'model-verify-parity',
    title: '批 CT-1-e：接入自证金标——引擎三件纯件重跑与冻结金标逐条比；出处/分母/七组覆盖/-text 规则/本机接线各有锁',
    run: async (ctx) => {
      /* 立案形状：把自证的判定与文案搬进本机（ModelVerifyCore / ModelRoles / CredentialRedaction 三件）之前，
       * 先冻一份**跑出来的**行为金标（D5-T-369：期望与实现同源就是自己给自己作证）。这把尺子每次重跑引擎
       * 三件纯件与金标逐字比——引擎改了判定而金标没重冻，这里当场红。Kotlin 那一侧由 ModelVerifyParityTest
       * 拿同一份 input 喂本机实现再比 reading，两把尺子共用一份期望；ModelVerifyLocalTest 另管装配层那四档归因。 */
      const bad = []
      const baselinePath = join(ctx.android, 'app/src/test/resources/model-verify-baseline/baseline.json')
      if (!existsSync(baselinePath)) {
        return { ok: false, detail: ['接入自证金标不在场：先跑 DI_APPLY=1 node android/model-verify-baseline-build.mjs'] }
      }
      const inputs = [
        join(ctx.repo, 'stepx/lib/model-verify.js'), join(ctx.repo, 'stepx/lib/model-roles.js'),
        join(ctx.repo, 'stepx/lib/real-model.js'), join(ctx.repo, 'stepx/lib/model-studio.js'),
        join(ctx.android, 'model-verify-probe-harness.mjs'), join(ctx.android, 'model-verify-baseline-build.mjs'),
        baselinePath,
      ]
      const missingInput = inputs.filter((p) => !existsSync(p))
      if (missingInput.length) return { ok: false, detail: [`金标重跑的输入件不在场：${missingInput.join('、')}`] }
      const digest = createHash('sha256').update(inputs.map((p) => readFileSync(p)).reduce((a, b) => Buffer.concat([a, b]))).digest('hex')
      if (modelVerifyParityCache.digest !== digest) {
        let rerun
        try {
          const mod = await import(pathToFileURL(join(ctx.android, 'model-verify-baseline-build.mjs')).href)
          rerun = await mod.checkModelVerifyBaseline(ctx.repo)
        } catch (err) {
          return { ok: false, detail: [`金标重跑器装不起来（引擎纯件或取数器坏了）：${err.message}`] }
        }
        modelVerifyParityCache.digest = digest
        modelVerifyParityCache.rerun = rerun
      }
      const rerun = modelVerifyParityCache.rerun
      let doc
      try { doc = JSON.parse(ctx.readFile(baselinePath)) } catch (err) {
        return { ok: false, detail: [`接入自证金标解析不了：${err.message}`] }
      }
      const meta = doc.meta || {}
      const cases = Array.isArray(doc.cases) ? doc.cases : []
      if (!String(meta.generator || '').includes('model-verify.js')) bad.push('金标的 generator 没登记生成它的引擎实现：期望值的出处不可追')
      if (cases.length < 40) bad.push(`金标只 ${cases.length} 条用例（下限 40：七组行为——目录归一/候选选择/逐候选判定/跳过归因/整轮/摘要与档位/脱敏）`)
      const ids = cases.map((c) => c.id)
      if (new Set(ids).size !== ids.length) bad.push('金标里有重复用例 id')
      const groups = new Set(cases.map((c) => c.group))
      for (const g of ['A-目录归一', 'B-候选选择', 'C-逐候选判定', 'D-跳过归因', 'E-整轮', 'F-摘要与档位', 'G-脱敏']) {
        if (!groups.has(g)) bad.push(`金标缺组「${g}」：覆盖面缩水`)
      }
      const kinds = new Set(cases.map((c) => c.kind))
      for (const k of ['normalizeList', 'pickCandidates', 'judgeCandidate', 'skippedRoles', 'verifyAccess', 'roles', 'summary', 'redact']) {
        if (!kinds.has(k)) bad.push(`金标里没有「${k}」这一类用例：那件纯件此刻没人在比`)
      }
      /* 规则面分两棵树：镜像树可能不带 .gitattributes（CT-0b 的教训），缺席时整臂跳过并点名。 */
      const attrsPath = join(ctx.repo, '.gitattributes')
      let ruleNote = '本轮跳过：这棵树没带 .gitattributes'
      if (existsSync(attrsPath)) {
        const has = ctx.readFile(attrsPath).includes('model-verify-baseline/** -text')
        if (!has) bad.push('.gitattributes 少了 model-verify-baseline/** -text：行尾过滤器会改写逐字对账的金标')
        ruleNote = has ? '-text 规则在场' : '缺规则'
      }
      /* 接线：判定核在场不等于有人调用它（本仓第三种前提：建好、有测试、只差接线）。 */
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const verifyFn = /fun (?:AppViewModel\.)?verifyModelAccess\(\)\s*\{([\s\S]*?)\n    \}/.exec(vm)
      if (!verifyFn) bad.push('读不到 verifyModelAccess 的函数体：接线这一格的前提没了，不折成通过')
      else {
        if (!/verifyModelAccessInProcess\(\)/.test(verifyFn[1])) bad.push('接入自证没按分析路径分流：进程内那一路仍在量引擎的通道配置，说的不是同一件事（A1 同族）')
        /* 批 CT-1-f：路径分流点随两路开关退役——自证只有本机这一条发起处，
         * "读本轮路径"这件事不再存在。上一格仍钉调用处真的在场（不是只留声明）。 */
        if (/AnalysisPaths\.of\(/.test(verifyFn[1])) bad.push('自证又长出一条路径分流：运行面已退役，多一条分支就是多一个选不到东西的开关')
      }
      if (!/ModelVerifyCore\.verifyAccess\(/.test(vm)) bad.push('本机判定核没人调用：金标对得再齐，屏幕上那一格仍是引擎的回执')
      if (!/ModelVerifyLocal\.reportOf\(/.test(vm)) bad.push('自证报告没经装配层映射：字段会在这里丢一格（消费者读的是 ModelVerifyReport）')
      if (!/register = false/.test(vm)) bad.push('自证造端口时仍把自证脱敏命中计进用户分析回合（register=false 不再生效）')
      for (const f of ['app/src/test/java/zcx/datainsight/platform/ModelVerifyParityTest.kt', 'app/src/test/java/zcx/datainsight/platform/ModelVerifyLocalTest.kt']) {
        if (!existsSync(join(ctx.android, f))) bad.push(`JVM 对账件不在场：${f}`)
      }
      if (!rerun.ok) bad.push(...rerun.detail)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `引擎重跑与金标逐条一致：${rerun.caseCount} 条用例（输入现场与读数两侧都比），ID 两侧各数一遍无差集`,
          `七组覆盖 · 八类纯件都有用例 · 规则面 ${ruleNote} · 分流与装配接线在场（含 register=false 不抢停止键）`,
        ],
      }
    },
  },
  {
    id: 'model-verify-drift',
    title: '批 CT-1-e：本机判定核/三档/脱敏三件的文案与常量必须在引擎源里读得到（单向漂移尺：本机发明措辞或引擎漂走当场红）',
    run: (ctx) => {
      /* 只扫**逐字搬过来的那三件**：ModelVerifyCore.kt（判定与整轮话术）、ModelRoles.kt（三档长话）、
       * CredentialRedaction.kt（四步脱敏的形状）。装配层 ModelVerifyLocal.kt 有意**不扫**——
       * 它说的是本机看得见的东西（认证没过（HTTP 401）、回了 N 字），那些句子在引擎里没有对应物，
       * 拿这把尺子去罚它就是把合法的本机措辞判成漂移（D5-T-167 / 批 12 那课：补宽前先问会不会罚合法引用）。
       * 方向是 Kotlin→引擎；引擎→Kotlin 的行为漂移由 model-verify-parity 与 JVM 对账管。 */
      const bad = []
      const ktFiles = [
        'app/src/main/java/zcx/datainsight/platform/ModelVerifyCore.kt',
        'app/src/main/java/zcx/datainsight/platform/ModelRoles.kt',
        'app/src/main/java/zcx/datainsight/platform/CredentialRedaction.kt',
      ]
      const missingFile = ktFiles.filter((f) => !existsSync(join(ctx.android, f)))
      if (missingFile.length) return { ok: false, detail: [`漂移尺要读的 Kotlin 件不在场：${missingFile.join('、')}`] }
      const kt = ktFiles.map((rel) => stripComments(ctx.read(rel))).join('\n')
      const corpusFiles = ['stepx/lib/model-verify.js', 'stepx/lib/model-roles.js', 'stepx/lib/real-model.js', 'stepx/lib/model-studio.js', 'stepx/server.js']
      const corpus = corpusFiles.map((p) => ctx.readFile(join(ctx.repo, p))).join('\n')
      const unescape = (s) => s.replace(/\\(["\\nrt])/g, (m, c) => ({ '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t' }[c]))
      const literals = [...kt.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
      let checked = 0
      const missing = []
      for (const lit of literals) {
        const text = unescape(lit)
        for (const seg of text.split(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/)) {
          if (seg.length < 6) continue
          checked += 1
          if (!corpus.includes(seg)) missing.push(seg)
        }
      }
      /* 护栏：扫描面必须活着（下限 20 段），且自测锚点必须读不到——否则这把尺子在空转。 */
      if (checked < 20) bad.push(`只扫到 ${checked} 条字面量段（下限 20）：取样通道没活着，这把尺子此刻什么都不能证明`)
      if (corpus.includes('接入自证漂移自测锚点')) bad.push('自测锚点意外出现在引擎语料里：尺子坏了')
      for (const seg of missing) bad.push(`本机的措辞/常量在引擎源里读不到：「${seg.slice(0, 60)}」⇒ 要么引擎漂了要么本机发明了它`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`本机三件 ${checked} 条字面量段逐条在引擎语料里读得到（${corpusFiles.length} 份引擎源合读；装配层的本机措辞有意不在扫描面内；自测锚点读不到）`],
      }
    },
  },
  {
    id: 'ability-catalog-local',
    title: '批 CT-1-e：能力目录两路各读各的真源——进程内那一路现读 core 声明（不抄名单、不编中文名/落位/风险级），空态按来路分档',
    run: (ctx) => {
      /* 立案形状：目录此前只有一个来路（引擎 /search），本地默认值是空表 ⇒ 引擎不在场时目录恒空，
       * 而界面那句「引擎还没交回」在进程内那一路是**假因**。归宿不是抄一份名单（D5-T-327 那一族），
       * 而是现读 core 自己的声明。这把尺子钉四件事：分流读本轮路径、本机那一支真读 core、
       * 两个出口同源、以及"不许替 core 编它没声明的格"。 */
      const bad = []
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const host = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt'))
      const pure = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessCatalog.kt'))
      const fn = /fun (?:AppViewModel\.)?loadCatalog\(\)\s*\{([\s\S]*?)\n\}/.exec(vm)
      if (!fn) bad.push('读不到 loadCatalog 的函数体：这一格的前提没了，不折成通过')
      else {
        /* 批 CT-1-f：路径分流随两路开关退役——目录只有 core 声明这一条真源。
         * 改钉反向：不许再向引擎要目录，也不许再长出一条路径分支。 */
        if (/client\.search|AnalysisPaths\.of\(/.test(fn[1])) {
          bad.push('能力目录又向引擎要目录或又长出一条路径分支：运行面已退役，那一支恒空且是假因')
        }
        if (!/loadInProcessCatalog\(\)/.test(fn[1])) {
          bad.push('能力目录不再读 core 自己的声明：这一路的真源没接上，清单恒空')
        }
        if (!/loadInProcessCatalog\(\)/.test(fn[1])) bad.push('分流点没调本机那一支：分流成了摆设')
      }
      /* 🔴 档案不许被跳过（2026-11-12 设备读数抓到的回归）：智能体档案与三轴设定今天仍由引擎声明，
       * 进程内那一路也要用。先前 loadCatalog 在进程内那一支提前 return，把 agents 一起跳过 ⇒
       * 装完新包后概览页永远停在「引擎还没交出智能体档案」，分析起不来。 */
      const lc = /fun (?:AppViewModel\.)?loadCatalog\(\)\s*\{([\s\S]*?)\n\}/.exec(vm)
      if (!lc) bad.push('读不到 loadCatalog：档案这一格的前提没了')
      else {
        if (!/agents = listOf\(local\) \+ s\.agents\.filterNot \{ it\.id == localId \}/.test(lc[1])) bad.push('loadCatalog 不再写 agents：本机合成的那份档案没进状态，分析起不来')
        if (/if \(inProcess\) loadInProcessCatalog\(\)\s*\n\s*return@launch/.test(lc[1])) bad.push('进程内那一支又提前 return 了：引擎档案被跳过（设备上是「引擎还没交出智能体档案」）')
      }
      const local = /(?:internal )?suspend fun (?:AppViewModel\.)?loadInProcessCatalog\(\)\s*\{([\s\S]*?)\n\}/.exec(vm)
      if (!local) bad.push('读不到 loadInProcessCatalog 的函数体：本机来路这一格在空转')
      else {
        if (!/AgentHost\.declaredCapabilities\(\)/.test(local[1])) bad.push('本机目录不读 core 的声明（AgentHost.declaredCapabilities()）：那就只剩抄名单或空表兜底')
        /* 反向：读清单这一支不许造端口（真客户端会花钱，占位端口会撞 CW-2 那把锁）。 */
        if (/UnprovisionedLlmClient\(|clientFor\(|realClient\(/.test(local[1])) bad.push('读目录时造了模型端口：读一份声明不该打模型，也不该为凑形状去碰占位端口那把锁')
        if (!/InProcessCatalog\.of\(/.test(local[1])) bad.push('声明没经纯层映射：界面会自己拼字段，拼出来的那几格没人对账')
        if (!/CatalogOrigin\.UNKNOWN/.test(local[1])) bad.push('读不到时不记 UNKNOWN：拿空表冒充「core 声明了零条」')
      }
      if (!/fun capabilities\(\): List<PluginCapability> = host\.capabilities\(\)/.test(host)) {
        bad.push('AgentHost 没把 core 的能力面交出来：本机目录就没有真源')
      }
      if (!/fun declaredCapabilities\(\): List<PluginCapability> = StrAgentPlugin\(\)\.capabilities\(\)/.test(host)) {
        bad.push('只读声明那个出口不在场（或改成自己攒清单）：目录的真源必须是上游插件清单')
      }
      if (!/fun capabilityIds\(\): List<String> = capabilities\(\)\.map/.test(host)) {
        bad.push('capabilityIds 另读一遍 host.capabilities()：两个出口各读一次就是两处真值（C-001）')
      }
      /* core 只声明 id/kind/description；中文名、落位、风险级是引擎 publicShape 加的，本机不许替它编。 */
      for (const invented of ['displayName', 'riskLevel', 'surface']) {
        if (pure.includes(invented)) bad.push(`InProcessCatalog 里出现「${invented}」：core 不声明这一格，填默认值就是假装它声明过`)
      }
      if (/listOf\(\s*DeclaredCapability\(/.test(pure)) bad.push('纯层里出现写死的声明清单：把某个时刻的真值当现值（D5-T-327 那一族）')
      /* 批 CT-1-f：引擎那一档来路已无生产者，空态两档改成"core 声明为空"与"还没读到"。
       * 判据意图不变（两档不许并成一句），取数位置跟着纯层走。 */
      if (!pure.includes('还没读到能力目录（来路未知，条数不说）。')) bad.push('「还没读到」那一档的空态句不见了：两档空态要各说各的')
      if (!pure.includes('core 这一份声明是空的')) bad.push('进程内那一路的空态没点名 core：把「core 声明为空」说成「引擎还没交回」就是假因')
      if (!pure.includes('声明不等于本机已接线')) bad.push('副标题没说「声明不等于本机已接线」：core 声明五条而本仓只接了两条，不说清就是把声明当在场')
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/InProcessCatalogTest.kt'))) {
        bad.push('JVM 对账件不在场：InProcessCatalogTest（含真读一次 core 声明那一格）')
      }
      /* 智能体档案也要有本机出处（2026-11-12 设备现场立案，D7 `T-AGENT-PROFILE-LOCAL-1`）：
       * 这台专用模拟器的引擎起不来时，概览页读「由谁生成：由谁生成待引擎就绪」+「引擎还没交出智能体档案」，
       * **分析连配都配不起来**——`agents` 与 `selectedAgentId` 的唯一出处是引擎 `/search`。
       * 今天那是一句实话，CT-1-f 拔掉运行面之后就等于"分析功能整体不可用"，所以这一步不许挂在
       * `result != null` 那一支里。 */
      const ia = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/InProcessAgents.kt'))
      const vmSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const uiSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const modelSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/Models.kt'))
      if (!/id = AnalysisPaths\.IN_PROCESS_AGENT_ID/.test(ia)) bad.push('本机档案的 id 不再认 IN_PROCESS_AGENT_ID：报告分流与追问分流（都按报告自己的 agentId 认）会指错那一路')
      if (!/name = "本机分析（进程内）"/.test(ia)) bad.push('本机档案的名字与报告抬头那句不再同串：档案与产物说两个名字，用户无从核对')
      if (!/tools = emptyList\(\)/.test(ia) || !/focus = emptyList\(\)/.test(ia)) {
        bad.push('本机档案给 core 编了工具面：core 声明的是能力面不是某个智能体自带的工具，界面那句「未声明自带工具」才是实话（D3-D-047）')
      }
      for (const [field, method] of [['REPORT_METHOD', 'in-process:report'], ['FOLLOWUP_METHOD', 'in-process:followup']]) {
        const m = new RegExp(`const val ${field} = "([^"]*)"`).exec(ia)
        if (!m) bad.push(`本机档案的 ${field} 读不出：这一格没有出处`)
        else if (/^(stragent_|insight_)/.test(m[1])) bad.push(`${field} 长得像引擎方法名（${m[1]}）：留着会被 Node 那一路当方法名发出去`)
        else if (m[1] !== method) bad.push(`${field} 现读「${m[1]}」（应「${method}」）：两个出口各写一份就会漂移`)
      }
      if (!/InProcessAgents\.profile\(\)/.test(vmSrc)) bad.push('loadCatalog 不再合成那份档案：引擎缺席时 agents 永远空表，分析整条被闸死')
      if (!/agents = listOf\(local\) \+ s\.agents\.filterNot \{ it\.id == localId \}/.test(vmSrc)) {
        bad.push('那份档案不再排在最前或没去重：切换路径会留下两枚同 id 的档案，「谁来做这次分析」读到的可能是引擎那枚')
      }
      /* 批 CT-1-f：「换回 Node 那一路」这个动作不存在了，选中位恒指向本机那枚档案。
       * 改钉正面：选中位就是那枚 id（不许留一个选不到东西的分支）。 */
      if (!/selectedAgentId = localId,/.test(vmSrc)) {
        bad.push('loadCatalog 没把选中位定到本机那枚档案：分析入口会停在"没有可报的由谁生成"')
      }
      /* 由谁生成提示：只认这一轮结果；没有由谁生成就明确说未标注，不借已退役的引擎解释。 */
      if (!/transport\.isBlank\(\) -> "未标注由谁生成"/.test(modelSrc)) {
        bad.push('由谁生成标签不再只认这一轮结果：退回一句"待引擎就绪"就是把不存在的进程当供给方（假因，C-045）')
      }
      if (/由谁生成待引擎就绪/.test(uiSrc)) bad.push('「由谁生成待引擎就绪」那句又回来了：运行面已退役，这是假归因')
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/agent/InProcessAgentsTest.kt'))) {
        bad.push('JVM 件不在场：InProcessAgentsTest（档案形状与 canReport 那一格）')
      }
      /* 设置页那两颗动作键也不许只认引擎健康（同一条 2026-11-12 现场）：「自证接入」当时直接变成
       * 「自证接入（引擎未就绪）」且禁用、「导出诊断包」同样 disabled——而这两件正是 CT-1-e 搬进本机的。
       * 界面点不到的功能不是功能：搬进来却没接出口，与没搬等价。 */
      const setSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt') +
        ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ProviderEditorDialog.kt'))
      /* 引擎健康读数已不存在；当前动作只由本机这一轮是否在跑决定，不再等远端。 */
      if (/actionsEnabled|localSupplyInUse|state\.health/.test(setSrc)) {
        bad.push('设置页又长出一道"等引擎就绪"的闸：本机供给不该被已退役的远端健康闸住')
      }
      if (!/enabled = !state\.accessTesting,/.test(setSrc) || !/enabled = !state\.diagnosing,/.test(setSrc)) {
        bad.push('连接测试/诊断包键的 enabled 不再只由本轮运行态决定：本机供给在场时它们必须点得到')
      }
      if (/enabled = !state\.accessTesting && health != null/.test(setSrc) || /enabled = health != null && !state\.diagnosing/.test(setSrc)) {
        bad.push('连接测试或诊断包回到只读 health：本机动作不需要引擎在场')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['目录两路各读各的真源（引擎 /search ‖ core 声明）· 两个出口同源 · 不编中文名/落位/风险级 · 三档空态各一句 · 读目录不打模型', '智能体档案有本机出处：进程内那一路不挂在 result != null 上 · id 认 IN_PROCESS_AGENT_ID · 不替 core 编工具面 · 换回 Node 时选中位退回'],
      }
    },
  },
  {
    id: 'diagnostics-parity',
    title: '批 CT-1-e：诊断包金标——引擎纯件重跑与冻结金标逐条比；本机供给的分流/脱敏输入/logcat 只读本进程/缺席点名各有锁',
    run: async (ctx) => {
      /* 立案形状：诊断包是用户唯一的自助取证通道，而「先脱敏再落盘」是它的安全前提。
       * 搬进本机之后，脱敏/截断/zip 字节由 36 条**跑出来的**金标逐字对账（JVM DiagnosticsParityTest
       * 拿同一份 input 喂本机件）；这把尺子每次重跑引擎与金标比，引擎漂了当场红。
       * 组装算法与本机供给的诚实性由 JVM DiagnosticsBundleTest 管（含 canary 真被抹掉那一格）。 */
      const bad = []
      const baselinePath = join(ctx.android, 'app/src/test/resources/diagnostics-baseline/baseline.json')
      if (!existsSync(baselinePath)) {
        return { ok: false, detail: ['诊断包金标不在场：先跑 DI_APPLY=1 node android/diagnostics-baseline-build.mjs'] }
      }
      const inputs = [
        join(ctx.repo, 'stepx/lib/diagnostics.js'),
        join(ctx.android, 'diagnostics-probe-harness.mjs'), join(ctx.android, 'diagnostics-baseline-build.mjs'),
        baselinePath,
      ]
      const missingInput = inputs.filter((p) => !existsSync(p))
      if (missingInput.length) return { ok: false, detail: [`金标重跑的输入件不在场：${missingInput.join('、')}`] }
      const digest = createHash('sha256').update(inputs.map((p) => readFileSync(p)).reduce((a, b) => Buffer.concat([a, b]))).digest('hex')
      if (diagnosticsParityCache.digest !== digest) {
        let rerun
        try {
          const mod = await import(pathToFileURL(join(ctx.android, 'diagnostics-baseline-build.mjs')).href)
          rerun = await mod.checkDiagnosticsBaseline(ctx.repo)
        } catch (err) {
          return { ok: false, detail: [`金标重跑器装不起来（引擎纯件或取数器坏了）：${err.message}`] }
        }
        diagnosticsParityCache.digest = digest
        diagnosticsParityCache.rerun = rerun
      }
      const rerun = diagnosticsParityCache.rerun
      let doc
      try { doc = JSON.parse(ctx.readFile(baselinePath)) } catch (err) {
        return { ok: false, detail: [`诊断包金标解析不了：${err.message}`] }
      }
      const meta = doc.meta || {}
      const cases = Array.isArray(doc.cases) ? doc.cases : []
      if (!String(meta.generator || '').includes('diagnostics.js')) bad.push('金标的 generator 没登记生成它的引擎实现：期望值的出处不可追')
      if (cases.length < 30) bad.push(`金标只 ${cases.length} 条用例（下限 30：脱敏 / 凭据判定 / 截断 / zip 字节四组）`)
      const ids = cases.map((c) => c.id)
      if (new Set(ids).size !== ids.length) bad.push('金标里有重复用例 id')
      const groups = new Set(cases.map((c) => c.group))
      for (const g of ['A-脱敏', 'B-凭据判定', 'C-截断', 'D-zip 字节']) {
        if (!groups.has(g)) bad.push(`金标缺组「${g}」：覆盖面缩水`)
      }
      if (!Array.isArray(meta.coverageLimits) || meta.coverageLimits.length < 3) bad.push('金标 meta 没写覆盖面边界：声称范围会被悄悄扩大')
      const attrsPath = join(ctx.repo, '.gitattributes')
      let ruleNote = '本轮跳过：这棵树没带 .gitattributes'
      if (existsSync(attrsPath)) {
        const has = ctx.readFile(attrsPath).includes('diagnostics-baseline/** -text')
        if (!has) bad.push('.gitattributes 少了 diagnostics-baseline/** -text：行尾过滤器会改写逐字对账的金标')
        ruleNote = has ? '-text 规则在场' : '缺规则'
      }
      /* 接线与诚实性：分流、脱敏输入三源、logcat 只读本进程、缺席点名、redacted 不写死。 */
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const fn = /fun (?:AppViewModel\.)?exportDiagnostics\(\)\s*\{([\s\S]*?)\n\}/.exec(vm)
      if (!fn) bad.push('读不到 exportDiagnostics 的函数体：这一格的前提没了，不折成通过')
      else {
        /* 批 CT-1-f：路径分流随两路开关退役，诊断包只有本机这一条出处。改钉反向。 */
        if (/AnalysisPaths\.of\(|client\.diagnostics/.test(fn[1])) bad.push('诊断包又长出一条路径分流或又去拿引擎回执：运行面已退役，那一支是假取证')
        if (!/exportDiagnosticsInProcess\(\)/.test(fn[1])) bad.push('分流点没调本机那一支')
      }
      const local = /(?:internal )?suspend fun (?:AppViewModel\.)?exportDiagnosticsInProcess\(\)\s*\{([\s\S]*?)\n\}/.exec(vm)
      if (!local) bad.push('读不到 exportDiagnosticsInProcess 的函数体：本机供给这一格在空转')
      else {
        const diagHelpers = (/(?:private )?fun diagnosticsSecrets\([\s\S]*?\n\}/.exec(vm)?.[0] ?? '') +
          '\n' + (/(?:private )?suspend fun exportDiagnosticsWithAction\([\s\S]*?\n\}/.exec(vm)?.[0] ?? '')
        const localBody = local[1] + '\n' + diagHelpers
        if (!/DiagnosticsLocal\.export\(/.test(localBody)) bad.push('本机诊断包没走 DiagnosticsLocal.export：脱敏与成包会被绕过')
        if (!/KeyReceipt\.Present/.test(localBody)) bad.push('脱敏输入少了模型 Key 那一源')
        if (!/secretsForRedaction/.test(localBody)) bad.push('脱敏输入少了 Studio 会话那一源（或改成自己拼路径读会话文件）')
        if (!/host-token/.test(localBody)) bad.push('脱敏输入少了宿主令牌文件那一源')
      }
      const logcat = /(?:internal )?fun (?:AppViewModel\.)?readOwnLogcat\(\)[^\n]*\{([\s\S]*?)\n    \}/.exec(vm)
      if (!logcat) bad.push('读不到 readOwnLogcat：logcat 那一格在空转')
      else {
        if (!/--pid=/.test(logcat[1])) bad.push('logcat 不再只读本进程（--pid）：会把同设备其他应用的日志卷进包里')
        if (!/DiagnosticsLocal\.LogcatReading\("", "logcat 读不出/.test(logcat[1])) bad.push('logcat 读不到时不交回原因：缺一段日志会被读成「没有异常」')
      }
      const bundle = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/DiagnosticsBundle.kt'))
      const diagTests = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/DiagnosticsBundleTest.kt'))
      if (!/redacted = redactor === DEFAULT_REDACTOR/.test(bundle)) bad.push('redacted 被写死：注入 identity 做正向对照时元信息会先撒谎')
      if (!bundle.includes('private fun capJsonl(text: String, maxBytes: Int): CappedText') ||
        !bundle.includes('val capped = if (item.name.endsWith(".jsonl")) capJsonl(safe, room) else capText(safe, room)')) {
        bad.push('JSONL 截断没走完整行：真机诊断包的 runtime-log.jsonl 会留下半行/纯文本说明，逐行解析必红')
      }
      if (!diagTests.includes('JSONL 截断保持完整行且逐行可解析')) {
        bad.push('缺 JSONL 完整行截断的 JVM 回归：诊断包内容校验只能等真机才暴露')
      }
      if (!diagTests.includes('JSONL 截断不把中文切成坏字节')) {
        bad.push('缺 JSONL 中文跨界截断的 JVM 回归：ASCII 样本证明不了 UTF-8 边界')
      }
      const redaction = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/DiagnosticsRedaction.kt'))
      for (const layer of ['SESSION_ASSIGN', 'COOKIE_LINE', 'BEARER', 'SIGNED_HEADERS', 'KEYED_VALUE', 'PRIVATE_KEY_BLOCK']) {
        if (!redaction.includes(layer)) bad.push(`脱敏少了一层「${layer}」：整行 Cookie / 私钥块 / 签名头这些形状会漏进包`)
      }
      const localSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/DiagnosticsLocal.kt'))
      for (const name of ['health.json', 'calls.json', 'audit-tail.jsonl']) {
        if (!localSrc.includes(name)) bad.push(`缺席材料没点名「${name}」：没有这份材料会被读成这份材料是空的`)
      }
      for (const f of ['app/src/test/java/zcx/datainsight/platform/DiagnosticsParityTest.kt', 'app/src/test/java/zcx/datainsight/platform/DiagnosticsBundleTest.kt']) {
        if (!existsSync(join(ctx.android, f))) bad.push(`JVM 对账件不在场：${f}`)
      }
      if (!rerun.ok) bad.push(...rerun.detail)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `引擎重跑与金标逐条一致：${rerun.caseCount} 条用例（输入现场与读数两侧都比），ID 两侧各数一遍无差集`,
          `四组覆盖 · 规则面 ${ruleNote} · 分流与三源脱敏输入在场 · logcat 只读本进程 · 六层脱敏齐 · 三条缺席材料点名 · redacted 由用了哪枚脱敏器决定`,
        ],
      }
    },
  },
  {
    id: 'diagnostics-drift',
    title: '批 CT-1-e：本机脱敏与成包两件的正则/文案/常量必须在引擎源里读得到（单向漂移尺）',
    run: (ctx) => {
      /* 只扫逐字搬过来的两件：DiagnosticsRedaction.kt（六道形态 + 通用词表）与 DiagnosticsBundle.kt
       * （截断说明 + 格式串）。DiagnosticsLocal.kt 有意不扫：它说的是本机这一路的实况
       * （四条材料、三条缺席、来路），那些句子在引擎里没有对应物，拿尺子罚它就是罚合法的本机说法。 */
      const bad = []
      const ktFiles = [
        'app/src/main/java/zcx/datainsight/platform/DiagnosticsRedaction.kt',
        'app/src/main/java/zcx/datainsight/platform/DiagnosticsBundle.kt',
      ]
      const missingFile = ktFiles.filter((f) => !existsSync(join(ctx.android, f)))
      if (missingFile.length) return { ok: false, detail: [`漂移尺要读的 Kotlin 件不在场：${missingFile.join('、')}`] }
      const kt = ktFiles.map((rel) => stripComments(ctx.read(rel))).join('\n')
      const corpus = ctx.readFile(join(ctx.repo, 'stepx/lib/diagnostics.js'))
      const unescape = (s) => s.replace(/\\(["\\nrt])/g, (m, c) => ({ '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t' }[c]))
      const literals = [...kt.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
      /* 一条窄豁免（与 studio 那把尺子的字符类括号规则同思路）：ISO 时刻的格式串是本机表达
       * `new Date(ms).toISOString()` 的写法，引擎源里没有这个字面量。豁免它但**正向钉死它**：
       * 格式必须正好是这一串（改一个字母文件名就与引擎那份对不上），行为另由 JVM 的 fileStamp 读数钉。 */
      const ISO_PATTERN = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
      if (!kt.includes(ISO_PATTERN)) bad.push('ISO 时刻格式串不在场或被改了：文件名会与引擎那份对不上（这一条不走语料比，走正向钉）')
      let checked = 0
      let escapedForm = 0
      const missing = []
      for (const lit of literals) {
        /* 切段在**原始（仍带转义）形态**上做，然后两种形态各试一次：
         * Kotlin 写 "\n" 而引擎模板串里是字面的 \n，只比一种会把合法写法判成漂移。
         * 只放行这一处差别（与 studio-protocol-drift 的字符类括号窄规则同思路），其余仍逐字比。 */
        for (const rawSeg of lit.split(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/)) {
          if (rawSeg.length < 6) continue
          checked += 1
          if (corpus.includes(rawSeg)) { escapedForm += 1; continue }
          const seg = unescape(rawSeg)
          if (seg.length >= 6 && corpus.includes(seg)) continue
          if (rawSeg === ISO_PATTERN || seg === ISO_PATTERN) continue
          missing.push(seg)
        }
      }
      if (checked < 15) bad.push(`只扫到 ${checked} 条字面量段（下限 15）：取样通道没活着，这把尺子此刻什么都不能证明`)
      if (corpus.includes('诊断包漂移自测锚点')) bad.push('自测锚点意外出现在引擎语料里：尺子坏了')
      for (const seg of missing) bad.push(`本机的正则/文案在引擎源里读不到：「${seg.slice(0, 60)}」⇒ 要么引擎漂了要么本机发明了它`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`本机两件 ${checked} 条字面量段逐条在引擎 diagnostics.js 里读得到（本机供给那一件的实况措辞有意不在扫描面内；自测锚点读不到）`],
      }
    },
  },
  {
    id: 'empty-cta-first',
    title: 'T-EMPTY-CTA-FOLD-1：空态卡排在导入入口之前（新用户第一屏就是那颗一键 CTA）；顺序锁只防回退，退出条件仍是设备上不许滚就点得到',
    run: (ctx) => {
      /* 立案形状：空态原来排在导入入口那一整块之后，那块有两颗 Button + 三颗 TextButton + 一排语言选择
       * + 两行说明，在复刻视口上把 CTA 顶到折叠线以下；LazyColumn 不组视口外的项 ⇒ 无障碍树里根本没有它，
       * D-108 断的「第一屏就点得到」于是不成立。修的是**顺序**不是高度（高度赌不得：换个视口又红）。
       * 这把锁只防"有人把它排回去"，**不替代设备读数**：D-108 必须在不滚的那一帧转绿才算关闭。 */
      const bad = []
      const src = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const secSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt'))
      const emptyAt = secSrc.indexOf('本机还没有数据集')
      /* 拆分后空态卡与导入入口已不在同一个文件：空态卡在 DsSections 的 dsHead* 里，
       * 入口行仍内联在 LazyColumn。顺序改按**调用序**认：屏幕里 dsHead* 调用必须在内联 `importing = state.fileImporting` 之前。 */
      const screenSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt'))
      const headCall = screenSrc.search(/dsHead\d+\(/)
      const importAt = secSrc.indexOf('ImportTableButton(')
      if (emptyAt < 0) return { ok: false, detail: ['空态卡不在场了：P1-3 那条「一次点按从空态到报告」没有载体'] }
      if (importAt < 0) return { ok: false, detail: ['读不到导入入口那一块：顺序这一格的前提没了，不折成通过'] }
      if (emptyAt < 0 || importAt < 0 || !(emptyAt < importAt)) bad.push('空态卡又排到导入入口之后了：CTA 会被顶到折叠线以下，D-108 在这个视口上必然红')
      const guard = /state\.datasets\.isEmpty\(\) -> item \{[\s\S]{0,400}?EmptyState\(/.test(src)
      if (!guard) bad.push('空态卡不再由 datasets.isEmpty() 分支守着：有数据时也摆一张「本机还没有数据集」就是假话')
      if ((src.match(/本机还没有数据集/g) || []).length !== 1) bad.push('空态标题不止一处：两处各写一遍就是两处真值（C-001）')
      /* 一键 CTA 的两颗按钮都还在空态里（搬顺序不许顺手搬丢动作）。 */
      const block = secSrc.slice(emptyAt, emptyAt + 2000)
      if (!block.includes('onSampleAnalyze')) bad.push('空态里那颗「导入样例并立即分析」的回调不见了：一键动线断了')
      if (block.includes('onImportSample')) bad.push('空态又长出「只导入样例」第二颗按钮：P6.2 已合并为 1')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['空态卡在导入入口之前且只有一处 · 由 datasets.isEmpty() 分支守着 · 一键 CTA 恰好一颗（P6.2 已合并样例入口；设备那一格 D-108 仍是唯一退出条件）'],
      }
    },
  },
  {
    id: 'followup-stream-local',
    title: '批 CT-1-f 前置：追问逐字流式由本机装饰器供——只包追问那一路、不吞上游回调、增量上屏、落地清空；退役账最后一格 blocked 由此关闭',
    run: (ctx) => {
      /* 立案形状：core 的 chatStep 本来就走 streamChat(onToken)，只是追问那一路没传回调 ⇒
       * 增量无处可去。本机装一枚装饰器把回调补上（不改上游、不砍功能）。这把尺子钉四件事：
       * 装饰器形状对、只包追问那一路（分析那一路再包会双写）、增量真上屏、落地真清空。 */
      const bad = []
      const dec = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/StreamingFollowupClient.kt'))
      if (!/onToken\?\.invoke\(token\)/.test(dec)) bad.push('装饰器吞掉了上游传来的 onToken：上游哪天自己传回调，它的消费方会静默失效')
      if (!/sink\(token\)/.test(dec)) bad.push('装饰器没把增量交给 sink：包了等于没包')
      const order = dec.indexOf('onToken?.invoke(token)')
      const sinkAt = dec.indexOf('sink(token)')
      if (order >= 0 && sinkAt >= 0 && order > sinkAt) bad.push('先本机后上游：顺序反了会让上游消费方拿到滞后一拍的增量')
      if (!/override fun chat\([\s\S]{0,220}?delegate\.chat\(/.test(dec)) bad.push('chat 没原样委托：token 账与请求形态会被装饰器改写')
      if (!/override fun cancelActive\(\)[\s\S]{0,120}?CancellableLlmClient\)\?\.cancelActive\(\)/.test(dec)) bad.push('取消没转给被包的客户端：「停止」那一键掐不到在途 HTTPS')
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const fuRun = /fun runInProcessFollowup\([\s\S]*?\n    \}/.exec(vm)
      const fuPrep = /(?:private |internal )?suspend fun prepareFollowup\([\s\S]*?\n\}/.exec(vm)
      if (!fuRun || !fuPrep) bad.push('读不到 runInProcessFollowup / prepareFollowup：这一格的前提没了，不折成通过')
      else {
        const fu = fuRun[0] + fuPrep[0]
        if (!/StreamingFollowupClient\((?:host\.clientFor\(plan, access\)|rawClient)\)/.test(fu)) bad.push('追问那一路没包装饰器：又回到整段回答，退役账那格关不掉')
        if (!/followupStreamText = soFar/.test(fu)) bad.push('增量只攒不上屏（sink 没写 followupStreamText）：界面永远看不到逐字')
        if (!/followupStreamText = ""/.test(fu)) bad.push('落地/失败时不清空流式正文：屏上一份、库里另一份就是假账')
      }
      /* 反向：分析那一路不许也包（它已有 bodyListener → ChapterStream，再包会双写同一格）。 */
      const runPort = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/analysis/AnalysisRunPort.kt'))
      const an = /(?:private |internal )?fun runInProcessAnalysis\([\s\S]*?\n    \}/.exec(vm)
      if (!an) bad.push('读不到 runInProcessAnalysis：反向那一格在空转')
      else if (/StreamingFollowupClient/.test(an[0]) || /StreamingFollowupClient/.test(runPort)) {
        bad.push('分析那一路也被装饰器包了：与 bodyListener 双写同一格，正文会重复')
      }
      const ui = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      if (!/if \(state\.followupRunning\)/.test(ui) || !/正在组织回答…/.test(ui)) {
        bad.push('追问运行态没有可见进度：增量仍被保留，但界面必须说明正在组织回答')
      }
      if (/Text\(state\.followupStreamText/.test(ui)) bad.push('追问把原始流式增量直接当最终回答展示：思考/推理会污染正文')
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/agent/StreamingFollowupClientTest.kt'))) {
        bad.push('JVM 对账件不在场：StreamingFollowupClientTest')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['装饰器形状对（先上游后本机、chat/取消原样委托）· 只包追问那一路 · 增量上屏且落地清空 · 追问卡真渲染 · JVM 件在场'],
      }
    },
  },
  {
    id: 'followup-history',
    title: 'A7 / P2.4：追问历史近 6 轮全文、更早确定性折成「已做/结论/待办」；从会话文件读回，读不到退回原两条',
    run: (ctx) => {
      const pure = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/FollowupHistory.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const bad = []
      if (!/fun compress\(/.test(pure) || !/fun ofSessionMessages\(/.test(pure)) bad.push('追问历史纯层缺 compress/ofSessionMessages：长会话又只能全量回传')
      if (!/recent: Int = RECENT_TURNS/.test(pure)) bad.push('近 N 轮窗口不是带判据的常量：压缩可能随手关掉')
      for (const section of ['已做：', '结论：', '待办：']) {
        if (!pure.includes(section)) bad.push(`摘要缺「${section.slice(0, 2)}」那一段：三段式被折成一段`)
      }
      if (!/history = FollowupHistory\.compress\(historyTurns\)\.turns/.test(vm)) bad.push('追问请求不再交压缩后的历史：长会话成本回到线性')
      if (!/localServices\.readSession\(/.test(vm)) bad.push('追问历史不从会话文件读回：多轮问答在第二轮起就丢了')
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/agent/FollowupHistoryTest.kt'))) {
        bad.push('JVM 对账件不在场：FollowupHistoryTest')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['近 6 轮全文 · 更早折成已做/结论/待办 · 从会话文件读回 · 短历史原样不动'],
      }
    },
  },
  {
    id: 'studio-kotlin-wiring',
    title: '批 CT-1-b：七个动作真走本地件 + EX-09 五条边界各有真实现且被消费 + 退出复验被消费 + 就绪度是真生产者（接线尺）',
    run: (ctx) => {
      /* 立案形状：行为对账（JVM 金标）证明"跑起来对"，这把尺子证明"接线没被拆"——
       * 五条出访边界错一条就是凭据泄漏面，而拆掉一条守卫可能恰好不改变任何一条金标用例的读数
       * （ defense-in-depth 的那几条）。所以每条边界钉"实现 + 消费点"，退出复验钉"结论真被消费"。 */
      const bad = []
      const read = (rel) => stripComments(ctx.read(rel))
      const count = (s, n) => s.split(n).length - 1
      const api = read('app/src/main/java/zcx/datainsight/platform/StudioApi.kt')
      /* 批 CT-1-f 第一刀：本机供给搬去 LocalServices，尺子跟着指过去（断言内容一字未改）。 */
      const localSvc = read('app/src/main/java/zcx/datainsight/platform/LocalServices.kt')
      const transport = read('app/src/main/java/zcx/datainsight/platform/studio/StudioTransport.kt')
      const boundary = read('app/src/main/java/zcx/datainsight/platform/studio/StudioBoundary.kt')
      const store = read('app/src/main/java/zcx/datainsight/platform/studio/StudioSessionStore.kt')
      const env = read('app/src/main/java/zcx/datainsight/platform/studio/StudioEnv.kt')
      const privateFiles = read('app/src/main/java/zcx/datainsight/platform/studio/StudioPrivateFiles.kt')
      const flow = read('app/src/main/java/zcx/datainsight/platform/studio/StudioFlow.kt')
      const client = read('app/src/main/java/zcx/datainsight/platform/studio/StudioClient.kt')
      const vm = read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + read('app/src/main/java/zcx/datainsight/AppSideState.kt') + read('app/src/main/java/zcx/datainsight/AppServices.kt') + read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + read('app/src/main/java/zcx/datainsight/AppSamples.kt') + read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt')
      const channels = read('app/src/main/java/zcx/datainsight/platform/agent/ModelChannels.kt')
      // ① 七个扩展走本地件：不再 POST 引擎 /studio/，信封助手与七个签名都在
      if (api.includes('post("/studio/')) bad.push('StudioApi 仍在 POST 引擎 /studio/：供给方没换')
      if (count(api, 'studioEnvelope(') < 8) bad.push(`studioEnvelope 现读 ${count(api, 'studioEnvelope(')} 处（应 ≥8：七调用 + 一定义）`)
      for (const name of ['studioStatus', 'studioSendCode', 'studioLogin', 'studioPasteSession', 'studioLogout', 'studioEnable', 'studioModels']) {
        if (!api.includes(`fun LocalServices.${name}(`)) bad.push(`扩展 ${name} 不在场：用户点得到的动作少了一件`)
      }
      if (!localSvc.includes('internal val studioClient')) bad.push('LocalServices 没有本地件入口：七个扩展无处可走')
      // ② 五条边界：实现 + 消费点各数一遍（判定住 Boundary，消费在 Boundary+Transport 两件里数）
      const anchors = [
        ['transportAllowed(', boundary, 3, '传输白名单'],
        ['cookieTargetAllowed(', boundary + transport, 4, 'cookie 目的地白名单'],
        ['bodyTargetAllowed(', boundary + transport, 2, '表单同源'],
        ['boundary.refuseFor(urlText,', transport, 1, '拨号前守卫'],
        ['preDialRefusal(', transport, 2, '守卫被 rawRequest 调用'],
        ['refusal("plain"', boundary, 1, '明文拒绝'],
        ['refusal("body"', boundary + transport, 1, '表单越域拒绝'],
        ['refusal("cross"', boundary, 1, '跨域拒绝'],
      ]
      for (const [needle, body, min, label] of anchors) {
        const n = count(body, needle)
        if (n < min) bad.push(`EX-09「${label}」的锚点「${needle}」现读 ${n} 处（应 ≥${min}）：边界被拆或没被消费`)
      }
      // ③ Set-Cookie 只按这一跳目的地收：jar 合并必须带目的地判定
      if (!transport.includes('res.setCookies.isNotEmpty() && boundary.cookieTargetAllowed(current)')) {
        bad.push('jar 合并不再判这一跳的目的地：越界主机的 Set-Cookie 会进 jar（POISON 投毒面）')
      }
      // ④ 退出复验：stillThere 定义 + 两处消费；logout 必须消费 failed 结论
      if (count(store + privateFiles, 'studioStillThere(') < 3) {
        bad.push(`退出复验的 studioStillThere 现读 ${count(store + privateFiles, 'studioStillThere(')} 处（应 ≥3）：删完不复验`)
      }
      if (!client.includes('if (cleared.status == "failed")')) bad.push('logout 不消费复验结论：删不掉也会被称成已退出')
      // ⑤ 验证双通路都在，且真的被两个动作调用
      if (!flow.includes('StudioProtocol.CHECK_PATH') || !flow.includes('StudioProtocol.PROJECTS_PATH')) {
        bad.push('验证双通路少了一条：loginHost 与 studio 两个结论不再各有出处')
      }
      if (count(client + flow, 'verifySession(') < 3) bad.push('验证双通路没被两个动作调用（登录 / 粘贴各一次）')
      // ⑥ 就绪度真生产者 + 措辞同批
      if (!vm.includes('studioClient?.inProcessReady()')) bad.push('Studio 就绪度不再读本地会话件')
      if (vm.includes('studioInProcessReady(): Boolean = false')) bad.push('就绪度退回恒 false：真生产者被拆了')
      if (!channels.includes('还没有可用的登录态')) bad.push('ModelChannels 的未就绪措辞没跟上真生产者')
      if (channels.includes('进程内这一路还没有它的配置源')) bad.push('旧措辞还在场：把用户支去登录一个已经登录着的东西')
      // ⑦ 零泄漏：回执不许 put cookie
      if (client.includes('.put("cookie"')) bad.push('StudioClient 把 cookie put 进了回执：泄漏面')
      // ⑧ canon 五类占位两侧同口径（取数器 ↔ JVM 测试）
      const harness = ctx.readFile(join(ctx.android, 'studio-probe-harness.mjs'))
      const parityTest = ctx.readFile(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/studio/StudioLoginParityTest.kt'))
      for (const ph of ['<ts>', '<device>', '<wait>', '<port>', '<code>']) {
        if (!harness.includes(ph)) bad.push(`canon 占位 ${ph} 在取数器侧缺席`)
        if (!parityTest.includes(ph)) bad.push(`canon 占位 ${ph} 在 JVM 侧缺席：两侧归一口径分叉`)
      }
      /* ⑨ 设置页改为 Plutrol 式服务商配置：目录、来源摘要、编辑弹窗与连接测试都必须真接线；
       * 已下架的「模型通道」卡不许回来。模型选择只发生在分析页。 */
      const set = read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt') +
        read('app/src/main/java/zcx/datainsight/ui/screens/ProviderEditorDialog.kt')
      for (const anchor of ['ProviderCatalog.providers.forEach', 'SourceRow(', 'ApiKeyPanel(', 'enabled = !state.accessTesting,']) {
        if (!set.includes(anchor)) bad.push(`服务商配置接线缺格：${anchor}`)
      }
      if (set.includes('ModelChannelRows.localAll(') || set.includes('展开模型通道') || set.includes('动作效果核对')) {
        bad.push('设置页又摆回已下架的模型通道或动作效果核对')
      }
      const initAndStart = (/\n    init \{[^\n]*\}/.exec(vm) ?? [''])[0] +
        '\n' + (/(?:internal )?fun AppViewModel\.startViewModel\(\) \{[\s\S]*?\n\}/.exec(vm) ?? [''])[0]
      if (!/loadStudioStatus\(\)/.test(initAndStart)) {
        bad.push('init 里没有 loadStudioStatus()：没进过 Studio 那一屏的人打开设置页只会看到「登录状态读取中…」')
      }
      /* 同一批的第二张卡（存储）：份数与读不出的件数本机数得出来，落盘开关与最近写错误**没有本机对应物**。 */
      const sr = read('app/src/main/java/zcx/datainsight/platform/StorageRows.kt')
      if (!/KeyValueList\(\s*StorageRows\.local\(/.test(set) || !/StorageRows\.collapsedHint\(/.test(set)) {
        bad.push('存储卡不再走本机行：份数与读不出的件数本机数得出来，不许写「存储实况未知」')
      }
      if (/storageLocal/.test(set)) {
        bad.push('存储卡又长出一处"走哪侧"判定：与模型通道卡同一个口径这件事，现在由"只有一侧"保证')
      }
      for (const row of ['"落盘" to NO_LOCAL_SOURCE', '"最近写盘错误" to NO_LOCAL_SOURCE']) {
        if (!sr.includes(row)) bad.push(`本机侧开始替引擎编这一格（${row}）：没有观测过的开关不许折成"开"或"无"（C-040）`)
      }
      if (!sr.includes('还没数过（不是零份）')) bad.push('份数不再区分"还没数过"与"零份"：批 CC 那条口径在这里会漂回去')
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/StorageRowsTest.kt'))) {
        bad.push('JVM 件不在场：StorageRowsTest（四格含"没数过不折成零"与"没有对应物的两格"）')
      }
      /* 「开关三步相邻」这一臂**随批 CT-1-f 整条退役**：路径开关、prefs 键与 setter 都已真删，
       * 只剩一条路 ⇒ 没有"拨开关"这个动作，也就没有"拨完留在上一条路"这种缺陷。
       * 取代者＝无（不是漏了，是这件事不再存在）；反向锁在 model-credential-hygiene 那格
       * （界面或接线里不许再长出 onSetAnalysisPath / notAppliedReason）。
       *
       * 📌 历史诚实登记原样留着（不追改）：这条断言在退役前**始终没有配到能咬的变异**——
       * p11–p15 试过切函数体 / 200 字内顺序 / 严格相邻 + 改名靶三种写法，靶子都确实改到了字节
       * （前置体检报过"锚点落空"证明锚点找得到），`ability-catalog-local` 却始终没变红，
       * 成因未查。所以它当时的凭据只有 ① 设备原文（`D-164` 那一红）② 正向断言，
       * 从未被算进"有牙"的清单。退役不把这个未查项洗掉：它仍挂在 D7/D5 待查。 */
      if (/KEY_ANALYSIS_PATH|fun setAnalysisPath/.test(vm)) {
        bad.push('路径开关又长回 ViewModel：运行面已退役，留一个选不到东西的开关就是死控件（「重启引擎」那一形）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          '七个扩展走本地件（无 /studio/ POST）· 五条边界实现+消费各数一遍 · jar 合并按目的地收 · 退出复验被消费 · 验证双通路 · 就绪度真生产者 · 回执无 cookie · canon 五占位两侧同口径',
          '设置页为服务商配置面：ProviderCatalog / SourceRow / ApiKeyPanel / 连接测试真接线 · 模型通道与动作效果核对均已下架 · loadStudioStatus 在 init 里有调用点',
        ],
      }
    },
  },
  {
    id: 'session-store-parity',
    title: '批 CT-1-c：会话金标——引擎 session-store 重跑与冻结金标逐条比（漂移当场红）；接线：六件走本地权威 / 旧目录迁移接线 / 损坏隔离与 LRU 都在',
    run: async (ctx) => {
      /* 立案形状：会话从引擎搬进本机之前先冻一份**跑出来的**行为金标（D5-T-369）。
       * 本机是权威（不是缓存）：引擎旧目录只作一次性迁移来源；损坏件与 LRU 的口径逐字照搬。
       * 重跑按输入摘要缓存（同 studio-protocol-parity）：变异自证里绝大多数变异不碰这些字节。 */
      const bad = []
      const baselinePath = join(ctx.android, 'app/src/test/resources/session-baseline/baseline.json')
      if (!existsSync(baselinePath)) return { ok: false, detail: ['会话金标不在场：先跑 DI_APPLY=1 node android/session-baseline-build.mjs'] }
      const inputs = [
        join(ctx.repo, 'stepx/lib/session-store.js'),
        join(ctx.android, 'session-probe-harness.mjs'),
        join(ctx.android, 'session-baseline-build.mjs'),
        baselinePath,
      ]
      const missingInput = inputs.filter((p) => !existsSync(p))
      if (missingInput.length) return { ok: false, detail: [`会话金标重跑的输入件不在场：${missingInput.join('、')}`] }
      const digest = createHash('sha256').update(inputs.map((p) => readFileSync(p)).reduce((a, b) => Buffer.concat([a, b]))).digest('hex')
      if (sessionParityCache.digest !== digest) {
        let rerun
        try {
          const mod = await import(pathToFileURL(join(ctx.android, 'session-baseline-build.mjs')).href)
          rerun = await mod.checkSessionBaseline(ctx.repo)
        } catch (err) {
          return { ok: false, detail: [`会话金标重跑器装不起来：${err.message}`] }
        }
        sessionParityCache.digest = digest
        sessionParityCache.rerun = rerun
      }
      const rerun = sessionParityCache.rerun
      let doc
      try { doc = JSON.parse(ctx.readFile(baselinePath)) } catch (err) {
        return { ok: false, detail: [`会话金标解析不了：${err.message}`] }
      }
      const meta = doc.meta || {}
      const cases = Array.isArray(doc.cases) ? doc.cases : []
      if (!String(meta.generator || '').includes('session-store.js')) bad.push('金标的 generator 没登记生成它的引擎实现')
      if (cases.length < 24) bad.push(`金标只 ${cases.length} 条用例（下限 24：六件 + 淘汰 + 损坏 + 迁移面）`)
      const ids = cases.map((c) => c.id)
      if (new Set(ids).size !== ids.length) bad.push('金标里有重复用例 id')
      /* 规则面分两棵树：镜像树可能不带 .gitattributes（CT-0b 的教训）。 */
      const attrsPath = join(ctx.repo, '.gitattributes')
      let ruleNote = '本轮跳过：这棵树没带 .gitattributes'
      if (existsSync(attrsPath)) {
        const has = ctx.readFile(attrsPath).includes('session-baseline/** -text')
        if (!has) bad.push('.gitattributes 少了 session-baseline/** -text：行尾过滤器会改写逐字对账的金标')
        ruleNote = has ? '-text 规则在场' : '缺规则'
      }
      /* 接线：六件走本地、旧目录迁移接线、损坏隔离与 LRU 都在。 */
      const read = (rel) => stripComments(ctx.read(rel))
      const localSvc = read('app/src/main/java/zcx/datainsight/platform/LocalServices.kt')
      const route = read('app/src/main/java/zcx/datainsight/platform/session/SessionRoute.kt')
      const repo = read('app/src/main/java/zcx/datainsight/platform/session/SessionRepository.kt')
      const vm = read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + read('app/src/main/java/zcx/datainsight/AppSideState.kt') + read('app/src/main/java/zcx/datainsight/AppServices.kt') + read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + read('app/src/main/java/zcx/datainsight/AppSamples.kt') + read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt')
      /* 批 CT-1-f 第 3 步：会话五件从 Extras 拆到 `SessionApi.kt`（同包扩展 ⇒ 调用点一字未改），
       * 取数位置跟着搬——判据内容一字不改，改的是"从哪份文件读"。删除刀之后 Extras 已不在盘上，
       * "不许 POST 引擎 /sessions"这一格改钉留下的那份供给件（同一句实话，换了持有者）。 */
      const sessionApi = read('app/src/main/java/zcx/datainsight/platform/SessionApi.kt')
      if (sessionApi.includes('post("/sessions"')) bad.push('会话仍在 POST 引擎 /sessions：供给方没换')
      if (!sessionApi.includes('SessionRoute.dispatch(')) bad.push('sessions() 不再走本地分发（拆批后锚点要跟到 SessionApi）')
      if (!sessionApi.includes('SessionRoute.list(')) bad.push('listSessions() 不再走本地列表（拆批后锚点要跟到 SessionApi）')
      if (!localSvc.includes('internal val sessionRepository')) bad.push('LocalServices 没有本地会话权威入口')
      if (!localSvc.includes('SessionRepository(dir = File(it, "sessions")')) bad.push('会话目录没有指到 app 私有 sessions/')
      if (!localSvc.includes('legacyDir = File(it, "app/.data/sessions")')) bad.push('旧引擎目录迁移没有接线（历史会话会消失）')
      const appContainer = ctx.read('app/src/main/java/zcx/datainsight/AppContainer.kt')
      if (!appContainer.includes('LocalServices(application.filesDir, KeystoreStudioSecretCodec())')) bad.push('宿主没有把 files 根与 Studio 会话 Keystore 加封口一起交给本地件')
      if (!ctx.read('app/src/main/java/zcx/datainsight/platform/studio/StudioSessionStore.kt').includes('cookieCipher') || !ctx.read('app/src/main/java/zcx/datainsight/platform/studio/StudioEnv.kt').includes('secretCodec')) bad.push('Studio 会话存储不再支持 Keystore 加密写 cookie（P0-4 加封口被摘）')
      for (const action of ['create', 'get', 'addMessage', 'setReport', 'rename', 'archive', 'delete', 'status']) {
        if (!route.includes(`"${action}" ->`)) bad.push(`SessionRoute 少了动作「${action}」`)
      }
      for (const fn of ['fun create(', 'fun get(', 'fun list(', 'fun addMessage(', 'fun setReport(', 'fun rename(', 'fun archive(', 'fun remove(', 'fun status(']) {
        if (!repo.includes(fn)) bad.push(`SessionRepository 少了 ${fn}`)
      }
      if (!repo.includes('storage.corrupt[id]?.let')) bad.push('损坏件不再点名（命中该 id 时应抛出原因）')
      if (!repo.includes('storage.evict(maxEntries)')) bad.push('LRU 淘汰不再在场')
      if (!rerun.ok) bad.push(...rerun.detail)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `引擎重跑与金标逐条一致：${rerun.caseCount} 条用例，ID 两侧各数一遍无差集`,
          `六件走本地权威（无 /sessions POST）· 旧目录迁移接线 · 损坏隔离与 LRU 在场 · 规则面 ${ruleNote}`,
        ],
      }
    },
  },
  {
    id: 'grant-flag-registry',
    title: '批 CO-2（K1 收口）：设备上「谁批的」那几张许可——跟踪脚本里真消费的每一个 `--allow-*` 都要在 D6 的授权口径里有名有姓（单向：代码 → 文档；反向幻影归 CP，理由见正文）',
    run: (ctx) => {
      /* 立案形状（现读）：D6 §2.8 那条列了 `--allow-wipe` / `--allow-model` / `--dedicated-avd`，
       * 而 `device-check.mjs` 实际还认 `--allow-wipe-real`（真机清场那条独立许可，五件闸缺一件零删除）——
       * **文档比代码少一条**。排期里 K1 原本写成"缺 `--allow-writes`"，那是归属错了：
       * `--allow-writes` 住的是一次性走查器（`android/build/`，不入库、变异树里也没有），
       * 它不是 device-check 的参数。这把尺子钉的是**单向**：
       *   代码消费而文档没登记 ⇒ 红（下一班照文档跑，就会以为这一格根本不存在）；
       * 反向（文档写了、代码不认）今天会把走查器名下那条读成幻影 ⇒ 不由这把尺子管，见下面注释。
       * 覆盖面只扫**跟踪在库的** android 顶层 .mjs：`android/build/` 是一次性脚本，
       * 变异树根本不复制它，把它算进分母会得到一把"每次读数不一样"的尺子。
       * ci-probe 自己也在这堆 .mjs 里，必须摘出去（SELF）：它不消费任何许可，而它的**变异定义**
       * 里就写着 `--allow-*` 字面量——不摘就会把自己造的坏样本读成"代码在吃一条没登记的许可"
       * （"扫全仓文本的判据必须先把自己摘干净"这一族本仓撞过第五次）。摘掉要有护栏：
       * 分母里必须仍有真消费工具那件，否则"全被排除"看起来也像"零缺陷"。 */
      const doc = ctx.read('../docs/OPERATIONS.md')
      const SELF = 'ci-probe.mjs'
      const files = readdirSync(ctx.android).filter((f) => f.endsWith('.mjs') && f !== SELF).sort()
      if (!files.includes('device-check.mjs')) {
        return { ok: false, detail: [`扫描集合里没有 device-check.mjs（现读 ${files.length} 个 .mjs：${files.join(' / ')}）：取样通道没活着，这把尺子此刻什么都不能证明`] }
      }
      const used = new Map()
      for (const f of files) {
        for (const m of stripComments(ctx.read(f)).matchAll(/(--allow-[a-z-]+)/g)) {
          if (!used.has(m[1])) used.set(m[1], new Set())
          used.get(m[1]).add(f)
        }
      }
      const bad = []
      const listed = [...used.keys()].sort()
      if (listed.length === 0) bad.push(`跟踪脚本里一个 --allow-* 都没读到（扫了 ${files.length} 个 .mjs）：取样通道没活着，这条判据此刻什么都不能证明`)
      for (const flag of listed) {
        const where = [...used.get(flag)].sort().join(' / ')
        if (!doc.includes('`' + flag + '`')) bad.push(`代码在吃 ${flag}（${where}），D6 的授权口径里没有它 ⇒ 下一班按文档跑会以为这格不存在`)
      }
      /* 只钉"代码 → 文档"这一个方向（K1 的形状就是文档少一条）。
       * 反向"文档登记了但代码不认"的幻影参数**不由这把尺子管**：今天 D6 里有一条 `--allow-writes`
       * 归一次性走查器（住在不入库、变异树里也不存在的 `android/build/`），把它算进来会得到一把
       * "在真实树绿、在变异树红"的尺子——那种尺子比没尺子更糟。要管它得先把走查器入库，那归 CP。 */
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `授权参数单向对账 ${listed.length}/${listed.length} 全在 D6 有登记（扫 ${files.length} 个跟踪 .mjs，判据自身已摘出、护栏要求 device-check.mjs 在场）：${listed.join(' / ')}`,
          '口径照旧：非破坏性设置按长期授权自主执行但逐项报明；清库 / 真模型 / AMOO 三条一轮一授权、不继承',
        ],
      }
    },
  },
  {
    id: 'device-write-roster-parity',
    title: '批 CP（T-STAYON-1 的收口方式）：驱动真正发过的每一条设备写都要落在一个有"备份→写→每条退出路径写回→读回逐字比"的机制里，逐处由行内 WRITE:<机制> 标记清点——漏标记、认错机制、机制少了还原那一半，都会红',
    run: (ctx) => {
      /* 立案形状（批 AX / D5-T-284，本条在 CP 收口）：`svc power stayon true` 写了设备设置却没人还原。
       * 上一班的收口是"名单 + 一段候选面清单"——清单是**第二处答案**：加了新写而清单没改，没有任何东西会红
       * （本仓在 D5-T-230 / D5-T-237 记过同一族两次）。所以这一条改成机器判：**发写的那一行必须自带标记**，
       * 标记说清它归哪个机制，机制自己要有"写"与"还原"两侧的证据。
       * 现读实况：今天驱动真发过的只有两种机制（roster / audio）+ 一类无持久状态的 action；
       * 清单里那些 `appops` / `wm size` / `svc data|wifi` / `ime` **一条都没被发过**，
       * 所以这里**不预造格子**——给没发过的写造一行名单，等于造一条恒绿的假证据。将来谁加了，标记漏了当场红。 */
      const src = ctx.read('device-check.mjs')
      const lines = src.split('\n')
      const bad = []
      const MECHS = new Set(['roster', 'audio', 'action', 'ime'])
      /* 调用点识别：**正面列出写形状**，不写"排除读"的负规则——上一版用负规则，把 `settings get`
       * 与裸 `wm size`（读当前尺寸）读成了写，三条假红差点让人去给读数加还原。
       * 写形状的认法：`settings put|delete`、`svc power stayon` / `svc data|wifi|bluetooth`、
       * 带值的 `wm size|density`、`appops set`、`pm grant|revoke`、`ime enable|set`，
       * 以及名单/计划交出来的 argv 变量（`writeArgv` / `restoreArgv` / `w.table` 那类）。 */
      const CALL = /\b(?:panelAdb|adb)\(/
      const WRITE_SHAPE = /'(?:settings|svc|appops|pm|ime)'\s*,\s*'(?:put|delete|stayon|set|enable|grant|revoke|data|wifi|bluetooth)'|'wm'\s*,\s*'(?:size|density)'\s*,|'wm'\s*,\s*'dismiss-keyguard'|writeArgv|restoreArgv/
      const sites = []
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]
        if (!CALL.test(line) || !WRITE_SHAPE.test(line)) continue
        const marked = /WRITE:([a-z]+)/.exec(line)
        sites.push({ line: i + 1, mech: marked ? marked[1] : null, text: line.trim().slice(0, 60) })
        if (!marked) bad.push(`第 ${i + 1} 行发了一条设备写却没有 WRITE:<机制> 标记：${line.trim().slice(0, 72)}`)
        else if (!MECHS.has(marked[1])) bad.push(`第 ${i + 1} 行的标记认错机制：WRITE:${marked[1]}（认的只有 roster / audio / action）`)
      }
      if (sites.length === 0) bad.push('一条设备写都没扫到：取样通道没活着，这把尺子此刻什么都不能证明')
      /* 每个机制都要"写"与"还原"两侧都在场：只有写侧＝把设备留在测试状态而日志上看不出来（批 AX 立案那一形）。 */
      const byMech = (mech) => sites.filter((s) => s.mech === mech)
      for (const mech of ['roster', 'audio', 'ime']) {
        const hits = byMech(mech)
        if (hits.length < 2) bad.push(`机制 ${mech} 只扫到 ${hits.length} 处写点（要"写"与"写回"两侧都在）：只剩一侧就是把还原当承诺`)
      }
      /* roster 那半的读回：还原写完必须再读一次逐字比，否则"写回"不等于"回到原样"。 */
      if (!/const after = readDeviceSettingValue\(e\)/.test(src)) bad.push('设备写还原后不再读回原值：写回≠回到原样，判据说的"已还原"就没有读数')
      /* 兜底要认**这一族自己的那一个**处理器：文件里还有别的 `process.on('exit')`，
       * 只查"有没有 exit 处理器"会把"设备写那半被摘掉"读成绿（锚点也一样：整段两行才唯一）。 */
      if (!/process\.on\('exit', \(\) => \{[\s\S]{0,200}restoreIme\(\)[\s\S]{0,200}if \(!deviceWritesApplied \|\| deviceWritesRestored\) return/.test(src)) {
        bad.push('异常退出那条路不再还原设备写：批 AX 立案的原形就是"只写在正常收场那条路上"')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `设备写点 ${sites.length} 处全部带机制标记：roster ${byMech('roster').length} · audio ${byMech('audio').length} · action ${byMech('action').length} · ime ${byMech('ime').length}（写/写回两侧齐，读回与 exit 兜底在场）`,
          '不预造格子：appops / wm size·density / svc data·wifi / pm grant 今天一条都没被驱动发过 ⇒ 名单里不给它们立空行；将来加了不带标记就红',
        ],
      }
    },
  },
  {
    id: 'freshness-deferral-coverage',
    title: '批 CP（D7 `T-EMUBUILD-1` 的验收那一半）：新鲜度粗筛摘出去的每一类输入都要点名一个真在读它的闸——函数排除了而名单没声明、声明了而函数不再那样排、点名的文件或符号不在场，三种都红',
    run: async (ctx) => {
      /* 立案形状：批 BI（D5-T-330）把 `assets` 与 `src/test` 从 `D-003` 的比较集里摘出去是**对的**
       * （第二十一轮就是被那两处误当界面输入拦掉的，一整轮带模型的回归在第 ② 步收场）。
       * 但"摘出去"这句话本身不给任何保证：把一道闸挪到另一道闸的盲区里，比留着误报更糟。
       * 所以这一条不重做排除逻辑，只钉**交代**：每一类摘掉的都要说清由谁兜，
       * 而且那个"谁"必须真在场、真读得到那个符号。
       * 反面教材就在本批写码时现撞了一次：兜底符号一开始写成 `expectedMarker`，
       * 而 `payload-marker-check.mjs` 从来没有这个名字（真名是 `readPayloadFacts`；该核对器
       * 已随批 CU 整件退役，assets 那一档的兜底同批重指到 audit-apk 的 reconcileEvidence）——
       * 正是这把尺子要抓的形状：一句写错的兜底声明比没有声明更危险，因为它看着像有。 */
      const guard = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const bad = []
      const sample = [
        'android/app/src/main/java/x/Y.kt',
        'android/app/src/main/assets/build-info.json',
        'android/app/src/test/java/x/YTest.kt',
        'android/app/src/androidTest/java/x/S.kt',
      ]
      const filtered = guard.filterApkFreshnessInputs({ paths: sample })
      const emitted = [...new Set(filtered.dropped.map((d) => d.id).filter(Boolean))]
      if (emitted.length === 0) bad.push(`排除面扫不出任何带 id 的档（dropped ${filtered.dropped.length} 条却没 id）：这把尺子没有分母，等于没在检查`)
      if (!filtered.kept.some((p) => p.includes('main/java'))) bad.push('`main/java` 被排掉了：排除面大于判定域（D5-T-330 那条老坑的另一半）')
      const declared = (guard.FRESHNESS_DEFERRALS ?? []).map((d) => d.id)
      if (declared.length === 0) bad.push('FRESHNESS_DEFERRALS 不在场或为空：摘出去的输入没人交代由谁兜住')
      for (const id of emitted) if (!declared.includes(id)) bad.push(`粗筛排除了「${id}」这一类，但兜底名单里没有它 ⇒ 这道闸被挪进了盲区`)
      for (const id of declared) if (!emitted.includes(id)) bad.push(`兜底名单声明了「${id}」，可粗筛已经不那样排了 ⇒ 名单成了摆设（写两遍就会有两套答案）`)
      for (const d of guard.FRESHNESS_DEFERRALS ?? []) {
        let text = null
        try {
          text = ctx.read(d.coveredBy.replace(/^android\//, ''))
        } catch {
          bad.push(`${d.id} 的兜底闸文件不在场：${d.coveredBy}`)
          continue
        }
        if (!new RegExp(`\\b${d.symbol}\\b`).test(stripComments(text))) bad.push(`${d.id} 说由 ${d.coveredBy} 的 ${d.symbol} 兜住，但那个符号在该文件里读不到 ⇒ 兜底声明是幻影`)
        if (!/\S/.test(String(d.note ?? ''))) bad.push(`${d.id} 的兜底说明是空的：理由要能被下一班读到，不然等于没有理由`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `摘出去 ${emitted.length}/${emitted.length} 类都有兜底交代（${emitted.join(' / ')}）；点名文件与符号逐条在场：${(guard.FRESHNESS_DEFERRALS ?? []).map((d) => `${d.id}→${d.coveredBy.split('/').pop()}#${d.symbol}`).join('，')}`,
          '两条排除的理由各归各处：assets 由 audit-apk 的声明逐字比对 + 证据对账兜、src/test 属 criteria 组由包侧哈希兜（mtime 不再是身份）',
        ],
      }
    },
  },
  {
    id: 'agent-core-wiring',
    title: 'T-AGENT-CORE-1 阶段 A：str-agent 经组合构建进 App——缺目录当场失败、只吃 str-agent 一个坐标、适配层零 Android',
    run: (ctx) => {
      const settings = ctx.read('settings.gradle')
      const app = ctx.read('app/build.gradle')
      const libs = ctx.read('gradle/libs.versions.toml')
      const bad = []
      if (!/includeBuild\(strAgentDir\)/.test(settings)) bad.push('settings.gradle 不再 includeBuild str-agent：App 编不进进程内 agent')
      if (!/throw new GradleException\("str-agent 组合构建目录缺失/.test(settings)) bad.push('兄弟仓缺失不再当场失败 ⇒ 可能静默出一个没有 agent core 的包')
      if (!/substitute\(module\("com\.stragent:str-agent"\)\)\.using\(project\(":str-agent"\)\)/.test(settings)) bad.push('坐标替换没有显式指到子模块 :str-agent ⇒ 根项目同坐标会让解析 not unique（红件 ac-compile-1）')
      if (!/implementation libs\.str\.agent/.test(app)) bad.push('app 不再依赖 str-agent')
      const coords = [...libs.matchAll(/group = "com\.stragent", name = "([^"]+)"/g)].map((m) => m[1])
      if (JSON.stringify(coords) !== '["str-agent"]') bad.push(`版本目录里 com.stragent 的坐标应只有 str-agent，现读 ${JSON.stringify(coords)}（data / host / engine-duckdb / bench 带 HTTP 服务端、JDBC、DuckDB 原生库，Android 上没有）`)
      if (/com\.stragent:(data|host|engine-duckdb|bench)/.test(app + libs + settings)) bad.push('构建脚本里出现了 str-agent 的桌面模块坐标')
      /* 覆盖面按目录现扫，不写死文件名：原先只读 3 件，而 agent/amoo/dataset 三个纯契约子包已有 13 件，
       * 新加的 ExecJournal / EgressConsent / DatasetSandbox 等谁都没在锁里。范围只到这三个子包——
       * platform/ 根下的 OcrImages / ExportShare 等是 Android 薄执行件，扩到整层会把正常写法判红。 */
      const contract = ctx.sourceFiles.filter((p) => /[\\/]platform[\\/](agent|amoo|dataset)[\\/]/.test(p))
      if (contract.length === 0) bad.push('platform 契约子包一个文件都没扫到：覆盖面为空不等于零 Android')
      for (const p of contract) {
        if (/^import android\./m.test(ctx.readFile(p))) bad.push(`${relative(ctx.android, p)} 引入了 Android import：宿主适配层不再 JVM 可测`)
      }
      /* D3-D-062 补：str-agent 的输出改到本仓 build/str-agent/，不与对方工作树里并发的 gradle 抢同一个 build 目录。
       * 每个调 gradle 的入口都要带这支 init 脚本；脚本只在"被 DataInsight include"时生效（对方单独构建不受影响）。 */
      const init = ctx.read('gradle/str-agent-out.init.gradle')
      if (!/parent\.rootProject\.name != 'DataInsight'/.test(init) || !/build\/str-agent/.test(init)) bad.push('str-agent-out.init.gradle 不再只作用于被 DataInsight include 的构建，或不再改到本仓 build/str-agent')
      if (!ctx.read('build-apk.ps1').includes('str-agent-out.init.gradle" clean assembleRelease')) bad.push('build-apk.ps1 出包不带 str-agent-out 初始化脚本 ⇒ 又去写对方的 build/，与对方并发构建互踩增量缓存（ac-chain-1/2 的形状）')
      const gate = ctx.read('di-gate.cmd')
      const buildEmu = ctx.read('emulator/build-emu.mjs')
      const gateHits = (gate.match(/str-agent-out\.init\.gradle/g) ?? []).length
      if (gateHits !== 3) bad.push(`di-gate.cmd 带 init 脚本的 gradle 调用应为 3 处（detekt / 单测 / 出包），现读 ${gateHits}`)
      if (!gate.includes('gradle-9.8.1') || gate.includes('gradle-8.10.2')) bad.push('di-gate.cmd 的 Gradle 必须统一为 9.8.1（AGP 9.4.1 的最低要求是 9.6）')
      if (!gate.includes(':app:testQaUnitTest') || gate.includes('testDebugUnitTest')) bad.push('di-gate.cmd 必须跑现行 QA 单测任务 :app:testQaUnitTest，不能留旧的 testDebugUnitTest')
      const pinHits = (gate.match(/-PstrAgentDir=%DI_STR_AGENT_DIR%/g) ?? []).length
      if (pinHits !== 3) bad.push(`di-gate.cmd 三次 Gradle 调用都必须显式透传 DI_STR_AGENT_DIR，现读 ${pinHits} 处`)
      if (!buildEmu.includes('gradle-9.8.1') || buildEmu.includes('gradle-8.10.2')) bad.push('build-emu.mjs 的默认 Gradle 必须与发布链一致为 9.8.1')
      const toolingText = gate + buildEmu + ctx.read('emulator/run-check.mjs') + ctx.read('emulator/launch-emulator.mjs') + ctx.read('device-check.mjs') + ctx.read('build-apk.ps1')
      if (/C:[\\/]Users[\\/]USER[\\/]toolchain/i.test(toolingText)) bad.push('本地交付脚本又写死了开发机 toolchain 路径：应从 ANDROID_TOOLCHAIN / HOME 推导')
      const fpSource = stripComments(ctx.read('build-fingerprint.mjs'))
      if (!fpSource.includes('upstream: packaged.upstream')) bad.push('sidecar 没有继承随包上游身份：两份来源回执在中间分家')
      if (!fpSource.includes('packaged.aggregate !== fp.aggregate')) bad.push('sidecar 写入前不核随包指纹：可能把后来修改的树写成旧包来源')
      const host = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const chat = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      if (!/progressListener = onProgress/.test(host)) bad.push('str-agent progressListener 没接宿主回调：阶段进度到不了界面')
      if (!/checkpointDir = File\(root, "checkpoints"\)/.test(host) || !/checkpointDir = checkpointDir/.test(host)) {
        bad.push('str-agent checkpointDir 没固定到应用私有根下')
      }
      if (!/onProgress = onProgress/.test(vm) || !/agentProgress = AgentProgress\(/.test(vm)) bad.push('ViewModel 没把 str-agent 阶段进度转成界面状态')
      if (!/state\.agentProgress\?\.takeIf \{ state\.agentRunning \}/.test(chat)) bad.push('聊天页没消费 str-agent 阶段进度')
      return { ok: bad.length === 0, detail: bad.length ? bad : [`组合构建接线在场：缺目录即失败 / 只依赖 ${coords.join('、')} / 契约层 ${contract.length} 件零 Android / sidecar 继承随包来源 / progress+checkpoint 双端口接线`] }
    },
  },
  {
    id: 'local-llm-runtime',
    title: '5.2 本机模型常驻与首 token：句柄进程级复用/释放有销毁/TTFT 与 token 数落账不折零',
    run: (ctx) => {
      const bad = []
      const jni = ctx.read('prebuilt/mnn/jni/local_llm_jni.cpp')
      if (!/firstWriteUs/.test(jni) || !/SetLongArrayRegion/.test(jni)) bad.push('JNI 不再记首写出时刻（TTFT 退回 llm_bench 代理口径）')
      if (!/getContext\(\)/.test(jni) || !/output_tokens\.size\(\)/.test(jni)) bad.push('JNI 不再取 MNN 上下文读数（prefill/decode/产出 token 数）')
      /* 2026-12-27 真机 4B 管廊全链：输出含 4 字节 UTF-8（emoji），直接 NewStringUTF 被 CheckJNI 判非法并以 SIGABRT 中止。 */
      if (!/jstring newJavaString\(/.test(jni) || !/NewString\(out\.data\(\)/.test(jni)) {
        bad.push('JNI 输出没走 UTF-8→UTF-16 转换：4 字节 UTF-8（emoji）会让 NewStringUTF 在 CheckJNI 下 SIGABRT')
      }
      if (/NewStringUTF\((?:text\.c_str\(\)|buffer\.takeAll\(\)\.c_str\(\)|mPending\.c_str\(\))/.test(jni)) {
        bad.push('JNI 仍把模型输出直接交给 NewStringUTF：标准 UTF-8 4 字节/非法字节不被 Modified UTF-8 接受')
      }
      /* 5.3 起运行时选项从 C++ 常量搬到 LocalRuntimeOptions（可覆盖、可 A/B）；
       * 钉住的内容不许变：low 精度 / low 内存 / 4 线程 = llm_bench 真机口径。 */
      const runtimeOptions = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/LocalRuntimeOptions.kt')
      for (const pin of ['"precision":"low"', '"memory":"low"', '"thread_num":4', '"sampler_type":"mixed"', '"mixed_samplers":["penalty","greedy"]', '"repetition_penalty":1.2']) {
        if (!runtimeOptions.includes(pin)) {
          bad.push(`本机模型不再钉 low 精度/内存/4 线程：读数与 llm_bench 真机口径分家（缺 ${pin}）`)
        }
      }
      /* 选项必须真的交给 MNN，且在 load 之前（MNN 只在 initRuntime 里读这些键）。 */
      const setAt = jni.indexOf('set_config(options)')
      const loadAt = jni.indexOf('llm->load()')
      if (setAt < 0) bad.push('JNI 没把 Kotlin 给的运行时选项交给 MNN：选项形同虚设')
      else if (loadAt >= 0 && setAt > loadAt) bad.push('运行时选项在 load() 之后才设：MNN 不会生效')
      const native = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/NativeLocalLlm.kt')
      if (!/nativeGenerate\(handle: Long, prompt: String, maxTokens: Int, readings: LongArray\): String/.test(native)) {
        bad.push('JNI 声明没带读数回填数组')
      }
      for (const anchor of ['nativeCancel(handle: Long)', 'nativeResetCancel(handle: Long)', 'nativeWasCancelled(handle: Long): Boolean']) {
        if (!native.includes(anchor)) bad.push(`JNI 取消面缺失：${anchor}`)
      }
      for (const anchor of ['llm->cancel()', 'llm->reset_cancel()', 'LlmStatus::USER_CANCEL']) {
        if (!jni.includes(anchor)) bad.push(`JNI 没接 MNN 取消状态：${anchor}`)
      }
      const resident = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ResidentLocalLlm.kt')
      if (!/if \(current != 0L && dir == loadedDir && options == loadedOptions\) return current/.test(resident)) {
        bad.push('句柄不再复用：第二次本机分析会再加载一份 1.9GB 权重')
      }
      const destroyHits = (resident.match(/engine\.destroy\(current\)/g) ?? []).length
      if (destroyHits !== 2) bad.push(`销毁句柄的出口应为 2 处（释放/换目录），现读 ${destroyHits}：少一处就是内存泄漏`)
      if (!/internal val residentLocalLlm = ResidentLocalLlm\(NativeLocalLlmEngine\)/.test(resident)) {
        bad.push('没有进程级常驻实例：分析/追问各持一份句柄')
      }
      const policy = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ReportWritingPolicy.kt')
      for (const anchor of ['合计必须覆盖全部项目', '分组与排序必须使用同一口径', '小数加法先统一小数位', '严格只输出该结构', '报告要点必须逐条回指原材料', '不得把两个事实合并成新的合计', '禁止 Markdown', '禁止引入材料外的数字', '销量或件数', '不得把数据摘要中的内部字段名']) {
        if (!policy.includes(anchor)) bad.push(`报告计算/输出口径缺失：${anchor}`)
      }
      const lengthPolicy = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ReportLengthPolicy.kt')
      if (!/\"executive\" -> 400(?:\r?\n|,)/.test(lengthPolicy) || !/\"bulletin\" -> 300(?:\r?\n|,)/.test(lengthPolicy)) {
        bad.push('一页纸/快讯硬篇幅兜底缺失：executive=400、bulletin=300')
      }
      if (!ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt').includes('ReportLengthPolicy.enforce(typeId, result.report)')) {
        bad.push('报告生成出口没有消费硬篇幅兜底')
      }
      const client = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/LocalLlmClient.kt')
      if (!/runtime\.generate\(modelDir, prompt/.test(client)) bad.push('客户端没走常驻运行时')
      if (!/readings\.ttftMs\)/.test(client)) bad.push('首 token 读数没进用量回调')
      if (!/const val MAX_NEW_TOKENS = 16384/.test(client)) bad.push('输出安全上限不再钉 16K（病态循环的硬停边界）')
      if (!/truncated = false\b/.test(client)) bad.push('命中安全上限仍报 truncated：core 会按截断续写放大 4–5×')
      if (!/override fun cancelActive\(\) = runtime\.cancelActive\(\)/.test(client)) bad.push('本机停止键没接到常驻运行时')
      if (!/result\.cancelled/.test(client) || !/GenerationCancelled/.test(client) || !/local_cancelled/.test(client)) {
        bad.push('本机取消没交回取消异常/取消账，可能把部分文本冒充成功')
      }
      if (!/fun cancelActive\(\)/.test(resident) || !/engine\.cancel\(generation\.handle\)/.test(resident) ||
          !/engine\.resetCancel\(active\)/.test(resident) || !/engine\.wasCancelled\(active\)/.test(resident)) {
        bad.push('常驻运行时缺原子取消/复位/状态回读')
      }
      if (!/budgetedLocalPrompt\(messages, MAX_PROMPT_CHARS\)/.test(client)) {
        bad.push('客户端没走按消息装箱的提示词预算（整段 take 会切掉整条 user 任务）')
      }
      const budget = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/LocalPromptBudget.kt')
      if (!/blocks\.lastIndex/.test(budget) || !/block\.take\(room\)/.test(budget)) {
        bad.push('提示词预算不再按「从新到旧、保最新 user」装箱')
      }
      const budgetTest = ctx.read('app/src/test/java/zcx/datainsight/platform/LocalPromptBudgetTest.kt')
      if (!budgetTest.includes('长提示词保留用户任务并截断系统头')) bad.push('提示词预算测试锚点缺失：长提示词保留用户任务')
      const wiring = ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt')
      if (!/Times\(start, end, ttft = ttft\)/.test(wiring)) bad.push('用量台账没写 ttft（读数不进账）')
      const localModel = ctx.read('app/src/main/java/zcx/datainsight/presentation/localmodel/LocalModelController.kt')
      if (!/residentLocalLlm\.release\(\)/.test(localModel)) bad.push('下载/释放动作没接常驻运行时')
      const screen = ctx.read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt')
      if (!/onReleaseLocalModel/.test(screen)) bad.push('设置页没有释放常驻模型的入口')
      const root = ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt')
      if (!/onReleaseLocalModel = viewModel::releaseLocalModel/.test(root)) bad.push('释放动作没接线')
      const qaCancel = ctx.read('app/src/qa/java/zcx/datainsight/LocalModelBenchmarkActivity.kt')
      for (const anchor of ['cancelAfterMs', 'nativeCancel(handle)', 'nativeWasCancelled(handle)', 'nativeResetCancel(handle)', 'LOCAL_MODEL_CANCEL|']) {
        if (!qaCancel.includes(anchor)) bad.push(`QA 真机取消探针缺失：${anchor}`)
      }
      const test = ctx.read('app/src/test/java/zcx/datainsight/platform/agent/ResidentLocalLlmTest.kt')
      for (const anchor of ['模型只加载一次', '释放后销毁句柄', '生成失败不换句柄', '换模型目录先销毁旧句柄', '换运行时选项会重建句柄', '停止在途生成', '读数不折零']) {
        if (!test.includes(anchor)) bad.push(`常驻测试锚点缺失：${anchor}`)
      }
      const clientTest = ctx.read('app/src/test/java/zcx/datainsight/platform/agent/LocalLlmClientTest.kt')
      for (const anchor of ['提示词不再截断 全量送入', '长提示词保留用户任务', '用量回调带首 token 与产出 token', '生成失败落失败账', '本机取消交回取消异常', '输出安全上限 16K 只挡病态循环 命中后硬停不触发续写', '流式追问逐段转发', '引擎不支持增量时整段当一个增量']) {
        if (!clientTest.includes(anchor)) bad.push(`首 token 测试锚点缺失：${anchor}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['常驻句柄复用 + 释放销毁 + 换目录先销毁；TTFT/prefill/decode/token 数由 JNI 回填并进用量账；设置页释放入口与 JVM 正反例在场'],
      }
    },
  },
  {
    id: 'local-model-catalog',
    title: '本机模型目录：现役默认/候选纯文本/选择落位/真机基准采证不漂',
    run: (ctx) => {
      const bad = []
      const dir = 'app/src/main/assets/local-model'
      const catalog = JSON.parse(ctx.read(`${dir}/catalog.json`))
      const ids = catalog.models.map((name) => JSON.parse(ctx.read(`${dir}/${name}`)).id)
      if (catalog.defaultModelId !== 'qwen3.5-4b') bad.push('默认本机模型不再是 PZ261A 实测质量最优的 Qwen3.5-4B')
      if (ids.join('|') !== 'qwen3-1.7b|qwen3.5-4b') bad.push(`本机模型目录集合漂移（2B 已按 2026-12-25 用户决定下线）：${ids.join('、')}`)
      for (const id of ['qwen3.5-4b']) {
        const spec = JSON.parse(ctx.read(`${dir}/${id}.json`))
        if (spec.textOnly !== true) bad.push(`${id} 没有显式标为纯文本`)
        if (spec.files.some((f) => f.path.startsWith('visual.'))) bad.push(`${id} 仍把视觉权重放进纯文本下载清单`)
        if (!spec.files.some((f) => f.path === 'llm.mnn.weight')) bad.push(`${id} 缺少文本权重`)
        for (const name of ['config.json', 'llm_config.json']) {
          const file = spec.files.find((f) => f.path === name)
          if (!file?.assetPath?.startsWith(`local-model/overrides/${id}/`)) bad.push(`${id} 的 ${name} 没有内置纯文本配置来源`)
          else if (!existsSync(join(ctx.android, 'app/src/main/assets', file.assetPath))) bad.push(`${id} 的内置配置资产不在场：${file.assetPath}`)
        }
        const config = JSON.parse(ctx.read(`${dir}/overrides/${id}/config.json`))
        if (config.jinja?.context?.enable_thinking !== false) bad.push(`${id} 仍启用思考链泄漏`)
        if (id === 'qwen3.5-4b' && spec.recommended !== true) bad.push('PZ261A 实测最优 4B 未标为推荐')
      }
      const store = ctx.read('app/src/main/java/zcx/datainsight/platform/LocalModelStore.kt')
      if (!store.includes('const val CATALOG_ASSET = "local-model/catalog.json"')) bad.push('LocalModelStore 没读模型目录')
      if (!store.includes('fun select(context: Context, id: String): Boolean')) bad.push('LocalModelStore 没有持久化选择入口')
      if (!store.includes('fun root(context: Context): File = root(context, selectedId(context))')) bad.push('本机模型落点仍写死单模型目录')
      const controller = ctx.read('app/src/main/java/zcx/datainsight/presentation/localmodel/LocalModelController.kt')
      if (!controller.includes('LocalModelStore.specs(app)') || !controller.includes('LocalModelStore.select(app, id)')) bad.push('本机模型控制器没有目录枚举与切换接线')
      if (!controller.includes('residentLocalLlm.release()')) bad.push('切换模型没有先释放常驻句柄')
      const screen = ctx.read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt')
      if (!screen.includes('LocalModelPanel(state = state, actions = actions)')) bad.push('设置页没有挂载本机模型面板')
      const panel = ctx.read('app/src/main/java/zcx/datainsight/ui/screens/LocalModelPanel.kt')
      if (!panel.includes('state.localModels') || !panel.includes('onSelect(model.id)')) bad.push('本机模型面板没有目录选择入口')
      const access = ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt')
      if (!access.includes('modelId = spec?.id')) bad.push('本机客户端没有使用所选模型 id')
      if (!access.includes('localModelLabel()')) bad.push('模型来源标签没有跟随所选模型')
      const sources = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ModelSources.kt')
      if (!sources.includes('label = inputs.localModelLabel')) bad.push('本机模型标签又被写死')
      const bench = ctx.read('app/src/androidTest/java/zcx/datainsight/LocalModelBenchmarkDeviceTest.kt')
      for (const anchor of ['modelDir', 'warmup', 'LOCAL_MODEL_BENCH_SUMMARY|', 'VmHWM', 'ReportWritingPolicy.REQUIREMENTS', 'budgetedLocalPrompt', 'text.substring(start, end + 1)']) {
        if (!bench.includes(anchor)) bad.push(`本机基准台缺少采证锚点：${anchor}`)
      }
      const qaBench = ctx.read('app/src/qa/java/zcx/datainsight/LocalModelBenchmarkActivity.kt')
      for (const anchor of ['LOCAL_MODEL_BENCH_SUMMARY|', 'ReportWritingPolicy.REQUIREMENTS', 'budgetedLocalPrompt', 'WAKE_LOCK', 'text.substring(start, end + 1)']) {
        if (!qaBench.includes(anchor)) bad.push(`QA 本机基准入口缺少锚点：${anchor}`)
      }
      const suite = JSON.parse(ctx.read('app/src/androidTest/assets/local-model-benchmark.json'))
      const caseIds = suite.map((item) => item.id)
      if (suite.length !== 10 || new Set(caseIds).size !== suite.length) bad.push('本机基准测试集不再是 10 枚唯一用例')
      const groupRanking = suite.find((item) => item.id === 'group-ranking')
      if (groupRanking?.numbers?.join('|') !== '2000|1500') bad.push('group-ranking 期望与西店 1 月 1500 的输入不一致')
      const tableTotal = suite.find((item) => item.id === 'table-total')
      if (tableTotal?.exact !== '3500') bad.push('table-total 期望与三行输入合计 3500 不一致')
      const toolSelection = suite.find((item) => item.id === 'tool-selection')
      if (toolSelection?.exact !== 'stragent_get_group_aggregate') bad.push('tool-selection 期望与可用工具清单不一致')
      const noRestatement = suite.find((item) => item.id === 'no-task-restatement')
      if (noRestatement?.numbers?.join('|') !== '2000|700' || !noRestatement?.forbids?.includes('占地面积') || !noRestatement?.forbids?.includes('销量')) bad.push('no-task-restatement 未钉住原数字与反幻觉')
      const structured = suite.find((item) => item.id === 'structured-json')
      if (!structured?.forbids?.includes('```') || !structured?.forbids?.includes('说明')) bad.push('structured-json 未禁止 Markdown 与解释')
      const report = suite.find((item) => item.id === 'report-faithfulness')
      if (!report?.forbids?.includes('2700') || !report?.forbids?.includes('74%')) bad.push('report-faithfulness 未禁止材料外数字')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['目录 2 枚（1.7B + 4B；2B 已下线） · 默认 4B（PZ261A 实测质量最优） · 4B 纯文本无视觉权重 · 选择/落点/标签动态 · 基准台 10 用例自洽且保留 JSONL 与汇总锚点'],
      }
    },
  },
  {
    id: 'model-routing',
    title: '模型路由：本机优先/云端可见兜底，具体模型不静默改道',
    run: (ctx) => {
      const bad = []
      const routes = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ModelRoutes.kt')
      if (!routes.includes('const val AUTO_ID: String = "auto:local-first"')) bad.push('自动路由 id 漂移')
      if (!routes.includes('it.channel == Channel.LOCAL && it.ready')) bad.push('自动档未要求本机模型就绪')
      if (!routes.includes('(it.channel == Channel.OPENAI || it.channel == Channel.STUDIO) && it.ready')) bad.push('云端兜底未要求云端就绪')
      if (!routes.includes('val effective = ModelSources.resolve(selected, options)')) bad.push('具体模型选择被自动路由覆盖')
      if (!routes.includes('usedFallback = true')) bad.push('云端兜底没有显式标记')
      const sources = ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ModelSources.kt')
      if (!sources.includes('ModelRoutes.option(inputs)')) bad.push('模型目录没有列出自动路由档')
      const access = ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt')
      if (!access.includes('modelChannelUseCase.route(selected, choices)')) bad.push('设置页来源解析没走自动路由')
      if (!access.includes('ModelRoutes.resolve(selected, ModelSources.build(inputs))')) bad.push('运行态解析没走自动路由')
      if (!access.includes('selectedModelId = route.requestedId')) bad.push('自动档选择没保留用户 requestedId')
      const screen = ctx.read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt')
      if (!screen.includes('ModelRouteNote(state)')) bad.push('设置页没有挂载路由落点提示')
      const note = ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ModelRouteNote.kt')
      if (!note.includes('NoteBanner(text)')) bad.push('云端兜底没有可见提示')
      const test = ctx.read('app/src/test/java/zcx/datainsight/platform/agent/ModelRoutesTest.kt')
      for (const anchor of ['自动档在本机就绪时只走本机', '自动档在本机未就绪时按顺序使用首个就绪云端', '具体模型没就绪时不借自动档静默换通道']) {
        if (!test.includes(anchor)) bad.push(`路由测试锚点缺失：${anchor}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['自动档本机优先 · 云端就绪才兜底 · 具体模型不改道 · 设置页显示实际来源 · JVM 正反例在场'],
      }
    },
  },
  {
    id: 'booking-trio',
    title: '批 CF（T-SKIP-WORDING-1 / T-RED-SOURCE-TRIAD-1 / T-EARLY-CAUSE-BULK-1）：未跑的宣布与第三态必须由**这一格自己看过的东西**给，不能由邻近分支的成败倒推',
    run: async (ctx) => {
      const dc = stripComments(ctx.read('device-check.mjs'))
      const dg = stripComments(ctx.read('device-guard.mjs'))
      const bad = []
      /* ① T-315（D5-T-315）：落点身份那一档的句子由 `safNav.taps` 与 `panelNav.listed` 给。
       * 第十八轮的现场是"导航点过 2 次、落点 marks 2 条"，而旧句印的是「那两下根本没走到」——
       * 分支条件读的是面板整条动线的成败。钉四件：两处观测都在、分档由它们决定、
       * 两种说法各自带自己的读数、那句假话不许回来。 */
      if (!/const navTaps = Number\(safNav\.taps\) \|\| 0;/.test(dc)) bad.push('落点身份那一档不再读"导航点过几次" ⇒ 句子只能由面板整条动线的成败倒推（T-315 原样回来）')
      if (!/const navMarks = Number\(panelNav\.listed \?\? 0\) \|\| 0;/.test(dc)) bad.push('落点身份那一档不再读"落点 marks 几条" ⇒ "点到了而身份没交出"与"根本没走到"又分不开')
      if (!/const navMissed = navTaps === 0 \|\| navMarks === 0;/.test(dc)) bad.push('两档的分叉不再由这两处观测决定 ⇒ 宣布的句子与它看过的东西分家（**C-045**：归因半句要由观测值逐支算）')
      if ((dc.match(/else if \(navMissed\) \{/g) ?? []).length !== 3) bad.push(`"没走到"那一档的判词只接在 ${(dc.match(/else if \(navMissed\) \{/g) ?? []).length} 格上（要 3 格：落点身份 / 可点性画像 / 点后两帧）——同一形状的复本少接一处，那一格又会拿邻近分支的成败说话`)
      if (!/导航点过 \$\{navTaps\} 次 · 落点 marks \$\{navMarks\} 条 ⇒ 这一格没被观察过/.test(dc)) bad.push('`not-run` 那一支的理由不再带这两处读数 ⇒ "没走到"又是一句没有观测撑着的话')
      if (!/导航点过 \$\{navTaps\} 次 · 落点 marks \$\{navMarks\} 条 ⇒ 点到了、身份没交出/.test(dc)) bad.push('`no-basis` 那一支的理由不再带这两处读数 ⇒ 第十八轮那种"读数说点过、句子说没走到"的矛盾可以回来')
      if (dc.includes('那两下根本没走到')) bad.push('第十八轮那句假话回来了：「那两下根本没走到」——而同一份产物上一行写着导航点过 2 次（T-315 的现场）')
      /* ② T-316（D5-T-316）：`D-149` 的 `unreadable` 走 `not-run`，不折红也不洗绿。
       * 三档互斥：绿 / 红 / 不作数，各自有自己的去处。 */
      if (!/if \(decl\.state === 'unreadable'\) \{/.test(dc)) bad.push('`D-149` 的调用点又只看 `ok` ⇒ 判据返回的第三态在记账层不存在，"不下结论"与"一条红"同时成立（T-316 原样回来）')
      if (!/skipGroup\('红的来历（本轮一次界面帧都没采过，这一格判不了）',[\s\S]{0,120}\['采集失效在场时，红话像界面观察的格子都已声明来历'\],/.test(dc)) bad.push('`unreadable` 那一档不再按未跑宣布（标题也不再是台账那条）⇒ 这一格会落成永久欠账')
      if (/record\('采集失效在场时，红话像界面观察的格子都已声明来历', true/.test(dc)) bad.push('有人把"读不出"洗成绿：`ok` 被写死成 `true`——读不出既不是通过也不是缺陷（**C-040**）')
      /* ③ T-317（D5-T-317 修法①，第二版）：提前收场把"后面整段没走到"作为**一条回合级事实**
       * 交给分档——条数由调用点从 `reconcile` 的 `undeclaredNotRun` 现算，纯层只负责归成一格并
       * 计入同一个分母。第一版是"逐格伪造宣布"：那批标题只能运行时算，台账的静态名单抠不出来，
       * 全量探针当场红（`cf-chain-ci-probe-full-1.txt` 的「名单「v」抠不出来」）。这一档现在钉三处：
       * 调用点把标记传给分档、纯层把它计入同一个分母、两处报告同数。 */
      if (!/printRoundNotices\(v, \{ early: true \}\)/.test(dc)) bad.push('提前收场不再把"整段未走"作为回合级事实交给分档 ⇒ 那 122 条又没人领（T-317 原样回来）')
      if (!/const earlyCount = earlyExit && Number\.isInteger\(earlyExit\.count\)/.test(dg)) bad.push('纯层不再认"提前收场"这一格 ⇒ 分档里没有它的位置，差额又只剩一句"没人宣布过"')
      if (!/未跑共 \$\{totalWithEarly\} 格/.test(dg)) bad.push('分档那句不再念"含提前收场"的合计 ⇒ 分档与末行又可能各数各的')
      if (!/tallyMismatch = tally === null \? null : tally - totalWithEarly/.test(dg)) bad.push('与末行对账时不再把提前收场那一格算进分母 ⇒ 明明已经归了档，差额还挂在那里')
      if (!/提前收场后整段未走 \$\{earlyCount\} 格/.test(dg)) bad.push('分档里不再点名"提前收场后整段未走 N 格" ⇒ 归了档却没人看得见（这一格的价值就是那一句）')
      /* ④ 固定输入：第三态必须可达，且"一半读不出"不许被折成"没有采集因"（`Number(null)===0` 那一族）。 */
      const g = await import(pathToFileURL(join(ctx.android, 'device-guard.mjs')).href)
      const declCases = [
        ['两个因都读不出 ⇒ 不下结论', { reds: [], declared: [], causes: { staleFrames: null, focusForeign: null } }, 'unreadable'],
        ['一个因读不出、另一个是 0 ⇒ 仍能判（不是 unreadable）', { reds: [], declared: [], causes: { staleFrames: null, focusForeign: 0 } }, 'no-capture'],
        ['有采集因而红都在名册上 ⇒ clean', { reds: [], declared: [], causes: { staleFrames: 3, focusForeign: null } }, 'clean'],
        ['有采集因、红话像界面观察而它不在名册上 ⇒ undeclared（这一档必须仍是红）', { reds: [{ title: 'D-999 假红', note: '那颗按钮不在屏上' }], declared: [], causes: { staleFrames: 2, focusForeign: null } }, 'undeclared'],
      ]
      for (const [name, input, want] of declCases) {
        const got = g.judgeRedSourceDeclaration(input).state
        if (got !== want) bad.push(`固定输入「${name}」应落 ${want}，实际 ${got} ⇒ 三态又并档：` + '绿 / 红 / 不作数必须互斥')
      }
      /* ⑤ T-FOCUS-FOLD-2 的余集（批 CF·2）：**正常轮**里"红话像界面观察而它不在名册上"不再静默——
       * 取成一档读数（`no-capture-suspects`，`ok:true` 先出声不判红：基线还没量过，直接判红会把
       * 协议类判据的措辞误伤成红）。固定输入钉住"这一档真的会出声"，锁钉住它没被并回 `no-capture`。 */
      if (!/state: 'no-capture-suspects'/.test(dg)) bad.push('"没有采集因却有嫌疑人"那一档没了 ⇒ 正常轮的"未声明"又静默（T-FOCUS-FOLD-2 的余集原样回来）')
      const quiet = g.judgeRedSourceDeclaration({ reds: [{ title: '甲', note: '屏上没有' }], declared: [], causes: { staleFrames: 0, focusForeign: 0 } })
      if (quiet.state !== 'no-capture-suspects' || quiet.ok !== true || (quiet.suspects ?? []).join('/') !== '甲' || !/先取读数/.test(quiet.note)) {
        bad.push(`固定输入「没有采集因却有嫌疑人 ⇒ 先取读数」落成 ${quiet.state}（ok=${quiet.ok}、suspects=${(quiet.suspects ?? []).join('/') || '空'}）⇒ 这一档要么静默、要么被误判成红（两种情况都会让下一轮读的人把"未声明"当没事）`)
      }
      /* ⑥ 批 CS-a（EX-06 那条不变式第一次钉成机器判据）：`[N/M]`（M 现取）这种步号**身兼两职**——
       * 既是界面进度头，又被"未覆盖"那类话当引用序号用（`device-check.mjs:2281` 就引了 [12/17]
       * 与 [17/17]）。插一步或只改一头，那句话就会安静地指到别的步骤上：这类"话还在、序号错了"
       * 的红不在本文件任何既有格子里。分母从第一个步骤头现取，不在这里抄一个写死的数。
       * 只认 0..3 个引号/换行转义字符后紧跟 `[` 的那种头——`console.error('  未覆盖：…[12/17]…'`
       * 是引用不是头，它前面有正文。 */
      const heads = [...dc.matchAll(/^ *console\.(?:log|error)\(.{0,3}?\[(\d+)\/(\d+)\]/gm)]
      if (heads.length === 0) bad.push('读不到任何 `[N/M]` 步骤头：这把尺子的分母没了出处（步骤打印改形的话它要跟着改）')
      const total = heads.length ? Number(heads[0][2]) : 0
      const nums = heads.map((h) => Number(h[1]))
      for (let k = 1; k <= total; k += 1) {
        if (!nums.includes(k)) bad.push(`第 ${k} 步没有步骤头（分母 ${total}，现读 ${nums.length} 个头）：引用它的那句话在指一个不存在的步骤`)
      }
      if (new Set(nums).size !== nums.length) bad.push(`步骤头里有重号（${nums.join('/')}）：同一个号被两步用，引用就无法定位`)
      for (const m of dc.matchAll(/\[(\d+)\/(\d+)\]/g)) {
        const k = Number(m[1])
        if (Number(m[2]) !== total) bad.push(`出现 [${m[1]}/${m[2]}]：分母与步骤头的 ${total} 不一致，改步数时漏改了这处`)
        else if (k < 1 || k > total) bad.push(`引用了第 ${k} 步而它不在 1..${total} 之内：那句话指到一个不存在的步骤（用户看到的号 ≠ 审计引用的号，EX-06）`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [
            `未跑宣布的两处观测（导航点过 N 次 / 落点 marks N 条）都在，且三格两档说法各自带读数；第十八轮那句假话不在场`,
            `D-149 的 unreadable 走 not-run（不折红不洗绿）· 提前收场按 reconcile 现算条数批量补归属并在补后复对 · 正常轮"未声明"取成 no-capture-suspects（先取读数，不判红）`,
            `步骤号两侧同源：${nums.length} 个 [N/${total}] 头 1..${total} 无缺无重，正文引用逐条落在其中（EX-06）`,
          ]
          : bad,
      }
    },
  },
  {
    id: 'compose-render-tests',
    title: 'S5-1 真实 Compose 渲染测试：运行/取消/阅读版/返回保位各有确定性落点，贴底跟随的项数与实摆项逐条对齐',
    run: (ctx) => {
      const g = stripComments(ctx.read('app/build.gradle'))
      const chat = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      const dsUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt'))
      const bad = []
      /* 基建三件：缺任何一件，"渲染测试"就退回 grep 源码（路线 S5 第 1 项明写不许只 grep）。 */
      for (const dep of [
        'testImplementation libs.compose.ui.test.junit4',
        'testImplementation libs.robolectric',
        'unitTests.includeAndroidResources = true',
      ]) {
        if (!g.includes(dep)) bad.push(`app/build.gradle 缺「${dep}」⇒ Compose 渲染测试跑不起来`)
      }
      /* 测试宿主只在 Robolectric 影子包里登记：往产品清单塞一颗空 Activity 就是测试基建进分发包。 */
      if (/androidx\.activity\.ComponentActivity/.test(ctx.read('app/src/main/AndroidManifest.xml'))) {
        bad.push('产品清单里出现了测试宿主 ComponentActivity（测试基建不许进分发包）')
      }
      const T = 'app/src/test/java/zcx/datainsight/ui/screens/'
      const files = [
        ['ChatScreenRunStateTest.kt', 18],
        ['ReportHistoryReadingTest.kt', 2],
        ['DatasetsScreenListTest.kt', 6],
      ]
      const srcs = {}
      for (const [name, want] of files) {
        const p = T + name
        if (!existsSync(join(ctx.android, p))) { bad.push(`渲染测试件不在场：${name}`); continue }
        const s = stripComments(ctx.read(p))
        srcs[name] = s
        const n = (s.match(/@Test/g) ?? []).length
        if (n < want) bad.push(`${name} 只剩 ${n} 条用例，少于点名的 ${want} 条（名单才是分母）`)
        /* 宿主登记必须排在 compose 规则外层：写进 @Before 会晚于 ActivityScenario 启动 ⇒ 整类假红/假跳过。 */
        if (!s.includes('RuleChain.outerRule(hostRule).around(compose)')) {
          bad.push(`${name} 的宿主登记没排在 compose 规则外层（@Before 晚于 @Rule 的 before()）`)
        }
        if (!s.includes('addActivityIfNotPresent')) bad.push(`${name} 不再登记测试宿主（ActivityScenario 解析不到）`)
      }
      const all = Object.values(srcs).join('\n')
      /* 每条用例点名 + 每处独有断言形状点名：只删断言不改用例名的变异也要红。 */
      const names = [
        'running_showsStopOutsideSettings_andClickReachesOnStop', 'idle_hasNoStopStrip',
        'running_streamText_isHiddenBehindProgress', 'running_agentProgress_isComposedIntoTheFlow',
        'runError_isFollowedIntoView_withoutOpeningSettings',
        'stopped_isFollowedIntoView', 'followupRunning_composerStopReachesOnStop',
        'builtInSampleReport_showsIdentityStepsAndHighlightsTogether',
        'builtInSampleReportArrival_scrollsToIdentityStepsAndHighlightsTogether',
        'agentError_isVisibleWithoutOpeningSettings', 'agentError_withReport_isFollowedIntoView',
        'agentErrorArrival_isFollowedIntoView_withoutOpeningSettings',
        'agentErrorArrival_fromScrolledChat_isFollowedIntoView', 'vmQueryChange_syncsSearchField',
        'reportOfAnotherDataset_isNotShownHere', 'restoredSession_showsMessagesAndReadOnlyArchive',
        'restoredSession_loadingAndError_eachSaysItsOwn', 'restoredSession_unreadableShowsError',
        'preview_defaultsToReadingVersion', 'rawToggle_showsMarkers_andSwitchesBack',
        'returnFromChat_keepsListPosition', 'emptyState_ctaReachableOnFirstScreen',
        'nonEmpty_pastePanelCarriesClipboardAndCamera',
      ]
      for (const n of names) {
        if (!all.includes(`fun ${n}(`)) bad.push(`渲染用例「${n}」找不到了（这条是判据的唯一落点）`)
      }
      const anchors = [
        'compose.onNodeWithText("停止").assertIsDisplayed().performClick()',
        'compose.onNodeWithText("停止").assertDoesNotExist()',
        'reveal("正在生成报告正文…")',
        'reveal("正在分析 · 第 1/2 章：初稿")',
        'compose.onNodeWithText("上一次执行失败：网络断了").assertIsDisplayed()',
        'compose.onNodeWithText("这一轮已停止，没有结果").assertIsDisplayed()',
        'compose.onNodeWithText("操作失败：报告生成被语义校验闸拒绝：测试原因").assertIsDisplayed()',
        'compose.onNodeWithText("追问失败：连接中断").assertIsDisplayed()',
        'compose.onNodeWithText("操作失败：报告生成被语义校验闸拒绝：运行中转失败").assertIsDisplayed()',
        'compose.onNodeWithText("追问失败：长会话中途掉线").assertIsDisplayed()',
        'compose.onNodeWithText("旧查询").assertDoesNotExist()',
        'compose.onNodeWithText("分析要点").assertIsDisplayed()',
        'compose.onNodeWithText("待开始").assertExists()',
        'compose.onNodeWithText("历史归档（只读）", substring = true).assertExists()',
        'compose.onNodeWithText("## 分析要点", substring = true).assertDoesNotExist()',
        'reveal("正在读取这段会话…")',
        'reveal("这份会话读不出：文件坏了")',
        'compose.onNodeWithText("预览").performClick()',
        'compose.onNodeWithText("原文").performClick()',
        'compose.onNodeWithText("阅读版").performClick()',
        'compose.onNode(hasScrollAction()).performScrollToNode(hasText("记录7"))',
        'compose.onNodeWithContentDescription("返回分析列表").performClick()',
        'compose.onNodeWithText("导入样例并立即分析").assertIsDisplayed()',
        'compose.onNodeWithText("粘贴表格文本（CSV / TSV / HTML 表格）").assertDoesNotExist()',
        'compose.onNodeWithText("粘贴数据或文字").performClick()',
      ]
      for (const a of anchors) {
        if (!all.includes(a)) bad.push(`渲染断言形状不在了：${a}（弱化断言＝这一格没人问）`)
      }
      /* 产品侧同批钉：贴底跟随的项数必须与 LazyColumn 实摆项逐条对齐。
       * 漏算哪一条，最新那条就停在屏外——真实渲染测试 runError/stopped 两格当场抓到过这一形。 */
      const block = (/val itemCount = 1 \+([\s\S]*?)\(if \(state\.followupRunning\) 1 else 0\)/.exec(chat) ?? [])[1]
      if (block === undefined) {
        bad.push('ChatScreen 的贴底项数表达式读不到（读不到不许折成"对齐"）')
      } else {
        for (const term of [
          'state.agentRunning && state.agentProgress != null', 'state.agentStreamText.isNotBlank()',
          'restoredArchive != null', 'restoredForThis == null',
          'state.runError != null', 'state.agentStopped != null', 'state.agentError != null',
        ]) {
          if (!block.includes(term)) bad.push(`贴底项数漏算「${term}」⇒ 最新那条不被跟随进视口`)
        }
      }
      if (!/state\.agentError\?\.let \{ error ->/.test(chat) ||
          !/ErrorBanner\("操作失败：\$error"\)/.test(chat) ||
          !/LaunchedEffect\(state\.agentError, state\.followupError\)[\s\S]{0,180}scrollToItem\(itemCount - 1\)/.test(chat)) {
        bad.push('agentError 没有渲染并独立滚到聊天页视口：长会话中途失败仍会静默停在屏外')
      }
      if (!/state\.followupError\?\.let \{ error ->/.test(chat) ||
          !/message = "追问失败：\$error"/.test(chat) ||
          !/onRetry = \{ actions\.onAsk\(state\.followupQuestion\) \}/.test(chat)) {
        bad.push('followupError 没有常驻在输入区上方或没有就地重试：追问失败仍会悬空')
      }
      if (!/LaunchedEffect\(state\.datasetQuery\)[\s\S]{0,180}queryState\.value = state\.datasetQuery/.test(dsUi)) {
        bad.push('VM 清查询后 UI 搜索框没同步：会出现旧搜索词配未筛选结果')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`渲染测试 ${names.length} 条用例 / ${anchors.length} 处断言形状逐个在场；基建三件齐；宿主只登记在影子包；贴底项数与错误独立滚动逐条算进`]
          : bad,
      }
    },
  },
  {
    id: 'preview-reading-layers',
    title: 'D-084 预览两层：阅读版回到原文正文片段且去标记，缺任何一层都不算"预览给了带走那份"',
    run: (ctx) => {
      const dc = stripComments(ctx.read('device-check.mjs'))
      const guard = stripComments(ctx.read('device-guard.mjs'))
      const bad = []
      for (const name of ['markdownPreviewSnippet', 'judgeMarkdownPreview']) {
        if (!guard.includes(`'${name}'`)) bad.push(`预览纯层 ${name} 没进 JUDGMENTS 名册：覆盖尺子看不见它`)
      }
      /* 批 B 把 D-083 从"预览里有没有 Markdown"一层改成两层。全量 839 支里只有 1 条 D-083 变异，
       * 而它咬的是 frame-geometry 的措辞 ⇒ 这两层此前没有专属牙（本批现取纠正后补上）。 */
      const anchors = [
        ["const previewNodeTexts = (frame) => parseFrameNodes(frame)", '预览按语义节点取文本'],
        [".flatMap((n) => [n.text, n.desc])", '正文与描述两种节点都纳入'],
        ["const rawBtn = findNodes(xml, '原文', { exact: true })[0];", '原文开关真的被找到并点下去'],
        ["const rawModeOpened = Boolean(rawBtn && findNodes(xml, '阅读版', { exact: true })[0]);", '原文开关点后真切到原文帧才交给纯层判定'],
        ["const rawSnippet = markdownPreviewSnippet(rawTexts);", '原文帧提取真实正文片段，不要求一定有标题'],
        ["const readingBtn = findNodes(xml, '阅读版', { exact: true })[0];", '切回阅读版开关真的被找到并点下去'],
        ["const readingSweep = rawSnippet !== ''", '阅读版按真实正文片段滚动核对'],
        ["const readingTexts = previewNodeTexts(readingSweep);", '阅读版帧同样按节点解码'],
        ["previewIdentity = judgeMarkdownPreview({ rawModeOpened, rawSnippet, readingTexts });", '两层取交集：缺一层不算过'],
        ["found: previewIdentity.ok", '预览identity真实进账'],
        ["previewIdentity.state === 'no-basis'", '原文或阅读版读不到时宣布未跑，不冒充产品红'],
      ]
      for (const [a, what] of anchors) {
        if (!dc.includes(a)) bad.push(`D-084 两层断言缺「${what}」：${a}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['阅读版帧与原文帧各证一件，按真实正文片段合取收场；无标题报告同样可核对，读不到时宣布未跑']
          : bad,
      }
    },
  },
  {
    id: 'text-chain-t1',
    title: 'T1 文本第二链：正文进得来（兄弟路径不动表格基准）、分段照上游纪律、确定性分析与抽取式要点可逐字回指',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/platform/'
      const seg = stripComments(ctx.read(P + 'text/ProseSegments.kt'))
      const stats = stripComments(ctx.read(P + 'text/TextStats.kt'))
      const points = stripComments(ctx.read(P + 'text/ExtractivePoints.kt'))
      const shape = stripComments(ctx.read(P + 'text/TextShape.kt'))
      const imp = stripComments(ctx.read(P + 'dataset/LocalTextImport.kt'))
      const docxText = stripComments(ctx.read(P + 'dataset/DocxTextExtractor.kt'))
      const table = stripComments(ctx.read(P + 'dataset/LocalTableImport.kt'))
      /* 唯一权威：段落用上游 core 的 TextSegment/TextContent，不在宿主另造第三套模型。 */
      if (!seg.includes('import com.stragent.core.dataset.TextSegment')) bad.push('分段不再用上游 TextSegment（宿主另造了一套段落模型）')
      if (!imp.includes('import com.stragent.core.dataset.TextContent')) bad.push('正文导入不再交回上游 TextContent')
      /* 上游 T-096 纪律：每段 2000 字上限、段号从 1 起、超长在句末切。 */
      if (!seg.includes('const val MAX_SEGMENT_CHARS = 2000')) bad.push('每段上限不再是上游纪律的 2000 字')
      if (!seg.includes('TextSegment(out.size + 1, piece')) bad.push('段号不再从 1 起（引文锚点「段 N」会整体错位）')
      if (!seg.includes('val soft = lastSentenceEnd(paragraph, start, end)')) bad.push('超长段不再找句末软断点（一律硬切）')
      /* 确定性：词频与要点都必须有全序，同分不靠 HashMap 迭代顺序。 */
      if (!stats.includes('compareByDescending<Map.Entry<String, Int>> { it.value }')) bad.push('词频不再按计数降序排')
      if (!stats.includes('.thenBy { it.key }')) bad.push('词频同分没有第二键（顺序随哈希漂移）')
      if (!points.includes('.thenBy { it.segmentIndex }')) bad.push('抽取式要点同分没有段号第二键（顺序不确定）')
      if (!points.includes('.thenBy { it.quote }')) bad.push('抽取式要点同分没有引文第三键')
      /* 标题行不是句子：进结构树、不进句数、不被抽成要点。 */
      if (!stats.includes('.filterNot { HEADING.matches(it.trim()) }')) bad.push('标题行又被当成句子（句数虚高、要点里混进标题）')
      if (!stats.includes('!isDecimalPoint(body, i)')) bad.push('小数点又被当句末（3.14 被切成两句）')
      /* 形状闸三档 + 拒绝 + 覆盖要说清原判。 */
      if (!shape.includes('enum class ContentShape { TABLE, PROSE, MIXED }')) bad.push('形状三档被改（上游 T-096 只有这三档）')
      if (!shape.includes('ShapeDecision(ContentShape.MIXED,')) bad.push('并存那一档不再交回 MIXED（表格统计链被静默丢掉）')
      if (!shape.includes('ShapeDecision(ContentShape.TABLE,')) bad.push('纯表那一档不再交回 TABLE')
      if (!shape.includes('ShapeDecision(ContentShape.PROSE,')) bad.push('纯正文那一档不再交回 PROSE')
      if (!shape.includes('require(tableRows != 0 || proseChars != 0)')) bad.push('两者都读不出时不再拒绝（会折成空文本）')
      if (!shape.includes('用户覆盖：原判')) bad.push('用户覆盖不再说出原判（静默改判）')
      /* 正文路是兄弟路径：表格那条的分派逐字不动（引擎冻结基准钉着它）。 */
      if (!table.includes('if (LocalImportFormats.looksLikeZip(bytes)) return zipTable(bytes, ext, sheetNotes)')) {
        bad.push('LocalTableImport 的分派被改了：那条路由引擎冻结基准逐格比，改它就是破基准')
      }
      if (!imp.includes('require(ext in PROSE_EXT)')) bad.push('正文路不再拒表格扩展名（会把表格吞进文本链）')
      if (!docxText.includes('cellParagraphs.add(value)') || !docxText.includes('if (inParagraph && inText) paragraph.append(ch, start, length)')) {
        bad.push('docx 全文抽取不再包含表格内段落：用户方案会退回只分析最大表之外的正文')
      }
      if (!docxText.includes('out.append(value).append("\\n\\n")')) bad.push('docx 段落不再用空行分隔（整篇会被拼成一段）')
      if (!imp.includes('已提取全部正文与表格文字')) bad.push('docx 不再如实说明全部表格文字已进入全文')
      /* 样本面：20 条用例点名 + 独有断言形状（只删断言不改名也要红）。 */
      const t1 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/ProseAnalysisTest.kt'))
      const t2 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/LocalTextImportTest.kt'))
      const names = [
        '段落按空行切且段号从一起', '每段都是归一原文的逐字子串', '单换行不分段空行才分段',
        '超长段在句末切开且不丢字', '空输入与纯空白给空段落', '统计与结构树由原文复算',
        '小数点不被当成句末', '重复段被点名而不是被删', '词频是确定性计数且可复算',
        '抽取式要点逐字回指且排序确定', '形状闸三档各带读数且两者皆无时拒绝', '用户覆盖要说清原判不静默改判',
        'txt 全文进得来且段号从一开始', 'md 正文的结构树能被确定性统计读到', 'GB18030 正文如实报解码名',
        'docx 正文与全部表格文字都进入全文', '只有表格的 docx 也能抽出可分析文字',
        '空文件与坏文件各有自己的话', '表格扩展名不被正文路吞掉', '候选信号只说要不要试正文路',
      ]
      const both = t1 + '\n' + t2
      for (const n of names) {
        if (!both.includes('fun `' + n + '`(')) bad.push(`T1 用例「${n}」找不到了`)
      }
      const anchors = [
        'assertEquals("拼回去逐字等于原文", paragraph, segments.joinToString("") { it.text })',
        'assertTrue("引文必须是该段逐字子串：${p.quote}", segment.text.contains(p.quote))',
        'assertTrue("表格单元格必须进入全文，不能只统计最大表", text.contains("store"))',
        'assertEquals(listOf(2), stats.duplicateSegments)',
        'assertTrue("表格数值必须进入全文", text.contains("2400"))',
        'assertEquals("单换行留在同一段里（行结构不丢）", 1, segments.size)',
      ]
      for (const a of anchors) {
        if (!both.includes(a)) bad.push(`T1 断言形状不在了：${a}`)
      }
      const count = (both.match(/@Test/g) ?? []).length
      if (count < names.length) bad.push(`T1 用例只剩 ${count} 条，少于点名的 ${names.length} 条`)
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`正文兄弟路径在场且表格分派逐字未动；分段照上游 2000 字/段号从 1/句末软断；词频与要点全序确定；形状三档＋拒绝＋覆盖说原判；${names.length} 条用例与 ${anchors.length} 处断言形状逐个在场`]
          : bad,
      }
    },
  },
  {
    id: 'text-record-export',
    title: 'T1c：正文记录的复制 / 分享 / 导出共用同一份 Markdown，且性质句随文带走',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const ex = stripComments(ctx.read(P + 'platform/text/TextRecordExport.kt'))
      const tr = stripComments(ctx.read(P + 'ui/screens/TextRecordScreen.kt'))
      const vm = stripComments(ctx.read(P + 'AppViewModel.kt') + ctx.read(P + 'AppSideState.kt') + ctx.read(P + 'AppServices.kt') + ctx.read(P + 'AppViewModelStart.kt') + ctx.read(P + 'AppSamples.kt') + ctx.read(P + 'presentation/text/TextController.kt') + ctx.read(P + 'presentation/text/TextControllerRuns.kt') + ctx.read(P + 'presentation/datasets/DatasetController.kt') + ctx.read(P + 'presentation/selection/SelectionController.kt') + ctx.read(P + 'presentation/export/ExportController.kt') + ctx.read(P + 'presentation/runsupport/RunSupportController.kt'))
      const count = (s, n) => s.split(n).length - 1
      if (!ex.includes('object TextRecordExport')) bad.push('TextRecordExport 不在场：正文导出没有单一出处')
      if (count(ex, '> 确定性分析（未接模型）：要点是从原文里挑出的句子，不是模型对内容的理解。') !== 1) {
        bad.push('导出件的性质句不在（或不止一处）：离开应用之后这些要点会被读成模型总结')
      }
      for (const [what, n] of [
        ['复制', 'val safe = sanitizeText(view.name, TextRecordExport.markdown(view))'],
        ['分享', 'callback(view.name, markdown)'],
      ]) {
        if (count(tr, n) !== 1) bad.push(`${what}不再用 TextRecordExport 的同一份 Markdown（现读 ${count(tr, n)} 处，应 1）：屏上一套、发出去另一套`)
      }
      if (!tr.includes('clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("正文", safe.markdown)))')) {
        bad.push('正文复制没有把脱敏后的同一份 Markdown 放进剪贴板（G-4）')
      }
      if (count(tr, 'val markdown = TextRecordExport.markdown(view)') !== 1) bad.push('分享原料不再取自 TextRecordExport')
      if (count(vm, 'TextRecordExport.markdown(view)') !== 1) bad.push('导出（文件）不再用同一份 Markdown：三种带走方式会分叉')
      /* MA-3.2 起导出多带一个来源标记，形状从单行变成多行；这一格只关"有没有把 datasetId 置空"，
       * 所以按跨行匹配，不把来源标记当成新的必要条件。 */
      if (!/exportToFile\([\s\S]{0,160}?view\.name[\s\S]{0,160}?TextRecordExport\.markdown\(view\)[\s\S]{0,80}?datasetId = null/.test(vm)) {
        bad.push('正文导出没有把 datasetId 置空：会去要一份并不存在的数据表')
      }
      if (!tr.includes('enabled = { format -> !format.needsDataset }')) bad.push('导出格式选择器不筛数据表格式：CSV / TSV / JSON 会被摆出来再报错')
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['复制 / 分享 / 导出三处同源；性质句随文；需要数据表的格式不摆'] : bad,
      }
    },
  },
  {
    id: 'text-report-t2',
    title: 'T2：文本模型总结三档（无通道不冒充）、引文与数字逐字机检三态、成功归档可回看',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const kinds = stripComments(ctx.read(P + 'platform/text/TextReportKind.kt'))
      const cite = stripComments(ctx.read(P + 'platform/text/TextCiteCheck.kt'))
      const rep = stripComments(ctx.read(P + 'platform/text/TextSummaryReport.kt'))
      const runner = stripComments(ctx.read(P + 'platform/text/TextSummaryRunner.kt'))
      const vm = stripComments(ctx.read(P + 'presentation/text/TextController.kt') + ctx.read(P + 'presentation/text/TextControllerRuns.kt'))
      const vmRoot = stripComments(ctx.read(P + 'AppViewModel.kt') + ctx.read(P + 'AppSideState.kt') + ctx.read(P + 'AppServices.kt') + ctx.read(P + 'AppViewModelStart.kt') + ctx.read(P + 'AppSamples.kt'))
      const tr = stripComments(ctx.read(P + 'ui/screens/TextRecordScreen.kt'))
      const summarizer = stripComments(ctx.read('build/upstream-pin-context-v4/core/src/main/kotlin/com/stragent/core/ai/TextSummarizer.kt'))
      const textReview = stripComments(ctx.read('build/upstream-pin-context-v4/core/src/main/kotlin/com/stragent/core/ai/TextReview.kt'))
      const evidenceBrief = stripComments(ctx.read('build/upstream-pin-context-v4/core/src/main/kotlin/com/stragent/core/brief/ReportEvidenceBrief.kt'))
      const plugin = stripComments(ctx.read('build/upstream-pin-context-v4/str-agent/src/main/kotlin/com/stragent/agent/plugin/StrAgentPlugin.kt'))
      const count = (s, n) => s.split(n).length - 1
      if (!summarizer.includes('return recoverChunkPoints(text)') || !summarizer.includes('TextChunker.splitHalves(byIndex.getValue(index))')) {
        bad.push('长文截断 JSON 恢复或失败块拆分重试不在场（后半段会静默变空）')
      }
      if (!textReview.includes('val materialIssues = mutableListOf<String>()') ||
          !textReview.includes('if (failedChunks.isNotEmpty()) materialIssues += "材料不完整：要点提取失败块 $failedChunks，不得视为完整分析"') ||
          !textReview.includes('gateIssues = issues + materialIssues')) {
        bad.push('要点失败块不再强制标记材料不完整（生成成功会被冒充完整分析）')
      }
      if (!textReview.includes('if (result.truncated || sectionIncomplete(sectionText, chars))') ||
          !textReview.includes('val repaired = repairSection(') || !textReview.includes('报告章节不完整')) {
        bad.push('章节截断不再检查与续写（后半段或结论会被静默截断）')
      }
      if (!evidenceBrief.includes('正文原文（段号）') || !plugin.includes('buildReportEvidenceBrief(ds)')) {
        bad.push('事后 review 不再吃正文证据（混合材料数字会被只看表格的复核误报）')
      }
      /* 四档：摘要三档 + 章节综述（程序定章节的综述分支）。条数锁住"不许摆没实现的档位"。 */
      for (const id of ['"summary"', '"key-points"', '"arguments"', '"chapter-review"']) {
        if (!kinds.includes(`id = ${id}`)) bad.push(`档位 ${id} 不在场`)
      }
      if (count(kinds, 'label = "') !== 4) bad.push(`档位数不是 4（现读 ${count(kinds, 'label = "')}）：未实现的档位不许摆出来`)
      /* 引文机检：逐字命中才算已核；未核是独立档，不许折成已核。 */
      if (!cite.includes('segment.text.contains(quote)')) bad.push('引文不再逐字复核（近似也标已核 = 冒充核对）')
      if (!cite.includes('CiteState.UNCHECKED')) bad.push('未核档不在：未命中的引文会被读成已核')
      /* "逐字未命中"那一支必须落 UNCHECKED（按整句锁：别处的 UNCHECKED 不能替这一格作证）。 */
      if (!cite.includes('CiteState.UNCHECKED, "段 ${p.segmentIndex} 内未逐字命中"')) bad.push('未逐字命中的引文不再落未核（会被读成已核）')
      if (!cite.includes('inRange.any { it.text.contains(n.number) }')) bad.push('数字不再按段区间逐字复核')
      /* 性质句单源：定义一处、界面念同一常量。 */
      if (count(rep, 'const val NATURE_LINE') !== 1) bad.push('性质句不再单源')
      if (!rep.includes('正文由模型生成，可能出错')) bad.push('性质句被改写（"模型可能出错"这句必须随文带走）')
      /* 档位插值必须带花括号：`$kind.label` 会在屏上漏出「SUMMARY.label」（真机抓过）。 */
      if (!rep.includes('模型总结（${kind.label}）')) bad.push('caption 档位插值丢花括号（屏上会显示枚举字面）')
      if (!tr.includes('TextSummaryReport.NATURE_LINE')) bad.push('界面不念同一句性质句（屏上一套、导出另一套）')
      /* runner：Dataset 带 text；三档参数都要真传给上游（三档不是三个按钮名）。 */
      if (!runner.includes('text = content')) bad.push('Dataset 不再带 text（文本链走回表格分支）')
      if (!runner.includes('focus = request.kind.focus()')) bad.push('视角参数不再按档位传')
      if (!runner.includes('request.kind.requirements()') || !runner.includes('ReportWritingPolicy.REQUIREMENTS')) {
        bad.push('输出要求不再同时消费档位参数与客观文风约束')
      }
      /* CoD 闸（真机 ed1517dc 读数）：本机通道跳密度优化；阈下沿常量与开关都要在场。 */
      if (!runner.includes('COD_FREE_MAX_WORDS = 399')) bad.push('CoD 跳轮阈常量不在（399 = 上游 >=400 触发阈下沿）')
      if (!runner.includes('if (request.skipCod)')) bad.push('skipCod 开关不在（本机通道会把 CoD 指令当正文复述）')
      if (!vm.includes('skipCod = call.setup.plan.channel == Channel.LOCAL')) bad.push('本机通道不再关 CoD（思维泄漏会回到摘要正文）')
      if (!runner.includes('else request.kind.maxWords()')) bad.push('字数上限不再按档位传')
      /* 无通道不冒充：非 Classic 必须拒绝；模型调用走统一执行器；成功后归档＋回执。 */
      if (!vm.includes('承接不了文本总结') || !vm.includes('文本总结需要真模型')) bad.push('无通道时的拒绝分支不在（不使用 AI 模型会被冒充成模型总结）')
      if (!vm.includes('不拿不使用 AI 模型冒充')) bad.push('拒绝话术不再点名"不冒充"')
      if (!vm.includes('beginModelAction(datasetId)')) bad.push('模型调用不再走统一执行器（执行前重验没了）')
      /* 章节综述二刀：综述分支必须在场（kind 分流 + 综述链 + 归档前缀），且不落回摘要链冒充。
       * 分流锁按"判断 + 综述调用"整段认：只出现一处 `kind == CHAPTER_REVIEW` 不够——catch 里也有同形判断。 */
      if (!vm.includes('if (call.setup.kind == TextReportKind.CHAPTER_REVIEW) {\n            reviewOutcome = executeReviewCall(c, app, call)')) {
        bad.push('章节综述不再分流到综述分支（会被摘要链冒充）')
      }
      if (!vm.includes('TextReviewRunner(')) bad.push('综述链不在场')
      if (!vm.includes('ReviewReportHost {')) bad.push('综述宿主接口不再由 AgentHost.report 承接')
      if (!vm.includes('"review|${call.datasetId}|')) bad.push('章节综述不再进报告历史（重开就没了）')
      if (!vm.includes('review.archiveMarkdown()')) bad.push('归档不再带性质句（archiveMarkdown 被绕开）')
      const review = stripComments(ctx.read(P + 'platform/text/TextChapterReview.kt'))
      if (count(review, 'const val NATURE_LINE') !== 1) bad.push('综述性质句不再单源')
      if (!tr.includes('TextChapterReview.NATURE_LINE')) bad.push('界面不念综述性质句')
      if (!tr.includes('ReportBody(review.markdown)')) bad.push('综述正文不再按块渲染（或换成了别处的第二份）')
      /* 归档那句必须在两个分支里各独立成行（被 if(false) 包住不算）：重开可见靠的就是这两行真的跑。 */
      if ((vm.match(/^\s*(?:c\.)?host\.rememberArchive\(entry\)$/gm) || []).length !== 2) {
        bad.push('摘要/综述两个分支的归档行不是各一处独立成行（重开就可能丢）')
      }
      if (!vm.includes('completeModelAction(call.modelAction')) bad.push('成功不再写动作回执')
      if (!vmRoot.includes('var textSummaryCanceled = false')) bad.push('文本链取消位不在（停止键会掐到表格分析那条）')
      /* UI：已核/未核分开展示。 */
      if (!tr.includes('已核 ${report.verifiedPoints.size} · 未核 ${report.uncheckedPoints.size}')) bad.push('界面不再分开已核与未核')
      /* 测试形状：runner 五条 ＋ 机检正反例 ＋ 报告结构 ＋ UI 卡片在场。 */
      const runnerTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextSummaryRunnerTest.kt'))
      const citeTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextCiteCheckTest.kt'))
      const kindTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextReportKindTest.kt'))
      const repTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextSummaryReportTest.kt'))
      const reviewTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextReviewRunnerTest.kt'))
      const screenTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/ui/screens/TextRecordScreenTest.kt'))
      const names = [
        ['TextSummaryRunnerTest', runnerTest, [
          '成功路径的要点与数字按原文机检分三态', '模型全失败交硬拒绝理由', '取消交 Cancelled 不落报告',
          '空正文直接拒绝不跑模型', '取消只认 cancelSignal 模型自抛取消归块失败',
          'skipCod 时不跑密度优化轮', '默认档仍跑密度优化轮（对照）',
        ]],
        ['TextCiteCheckTest', citeTest, [
          '逐字命中的引文是已核', '改写或跨段的引文落未核', '段号越界与空引文都落未核且理由非空', '数字锚点按段区间核',
        ]],
        ['TextReportKindTest', kindTest, ['档位 id 唯一且标签非空', '四档参数各有区分点', 'byId 不认未登记的 id']],
        ['TextSummaryReportTest', repTest, ['性质句在文首且单源', '已核未核分开计数并逐条带理由', '失败块点名且可重试提示在场', 'caption 用档位中文名而不是枚举字面', '缺数据整段不出现']],
        ['TextReviewRunnerTest', reviewTest, ['Reviewed 映射由谁生成与门禁', 'Dataset 带 text 且空正文不调用宿主', '取消与异常与空稿分档']],
        ['TextRecordScreenTest', screenTest, ['modelSummaryCardOffersKindsAndRun']],
      ]
      for (const [file, src, list] of names) {
        for (const n of list) {
          if (!src.includes('fun `' + n + '`(') && !src.includes('fun ' + n + '(')) bad.push(`${file} 用例「${n}」找不到了`)
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['三档已实现在场且无未实现档位；引文/数字逐字机检三态；性质句单源；无通道如实拒绝不冒充；成功归档＋回执；取消分位；用例形状齐']
          : bad,
      }
    },
  },
  {
    id: 'model-window-scope',
    title: 'T-MODEL-HEADER-SCOPE-2：两本账（入口计数 ⇄ 台账）与分析/追问各自的「本轮窗」，面板 OCR 明写不适用',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const counter = stripComments(ctx.read(P + 'platform/agent/RunCallCounter.kt'))
      const access = stripComments(ctx.read(P + 'presentation/access/AccessController.kt'))
      const vm = stripComments(ctx.read(P + 'AppViewModel.kt') + ctx.read(P + 'AppSideState.kt') + ctx.read(P + 'AppServices.kt') + ctx.read(P + 'AppViewModelStart.kt') + ctx.read(P + 'AppSamples.kt') + ctx.read(P + 'AnalysisRunCoordinator.kt') + ctx.read(P + 'AnalysisRunCoordinatorSupport.kt'))
      const helpers = stripComments(ctx.read(P + 'presentation/runsupport/RunSupportController.kt'))
      const studio = stripComments(ctx.read(P + 'presentation/studio/StudioController.kt'))
      const api = stripComments(ctx.read(P + 'platform/SessionApi.kt'))
      const restore = stripComments(ctx.read(P + 'platform/SessionRestore.kt'))
      const chat = stripComments(ctx.read(P + 'ui/screens/ChatScreen.kt'))
      const settings = stripComments(ctx.read(P + 'ui/screens/SettingsScreen.kt'))
      /* 入口计数：hit 必须真的累加（不是空壳）。 */
      if (!/fun hit\(\) \{\s*calls\.incrementAndGet\(\)\s*\}/.test(counter)) bad.push('RunCallCounter.hit 不再累加（两本账的入口账成空壳）')
      if (!counter.includes('class CountingLlmClient')) bad.push('计数包装不在场')
      if (!access.includes('CountingLlmClient(client)')) bad.push('clientFor 不再包计数（入口账断流）')
      /* 分析抬头：两本账对账段必须在（行首"本轮模型：N 次"锚保留给 D-145）。 */
      if (!vm.includes('两本账') || !vm.includes('进程内调用 $inProc 次')) bad.push('分析抬头不再做两本账对账')
      if (!vm.includes('RunCallCounter.reset()')) bad.push('分析入口不再复位入口计数（跨轮串账）')
      /* 追问：独立回合的窗（台账+计数），写进消息、读得回、屏上可见。 */
      if (!vm.includes('usageLine = host.usageWindowLine(followupStartedAt, "追问")')) bad.push('追问不再交「本轮窗」')
      if (!helpers.includes('usageWindowLine(startedAt: Long')) bad.push('窗行构造不在（或改名绕开了单源）')
      if (!helpers.includes('SessionMessageExtras(usage = answer.usageLine, diagnostics = answer.diagnostics)')) bad.push('追问窗行不再随消息落盘')
      if (!api.includes('if (!extras.usage.isNullOrBlank()) params.put("usage", extras.usage)')) bad.push('会话写入侧不再落 usage 键')
      if (!restore.includes('optString("usage")')) bad.push('会话读回侧不再还原 usage')
      if (!chat.includes('m.usage?.let')) bad.push('聊天页不再渲染本回合窗')
      /* 独立自证卡已随「模型通道」下架；设置页只保留服务商编辑弹窗里的连接测试。 */
      if (settings.includes('state.modelVerifyWindow') || settings.includes('自证接入')) {
        bad.push('已下架的独立自证卡或回执窗重新出现在设置页')
      }
      /* 面板 OCR：该路没有模型调用 ⇒ 明写"不适用"而不是借报告抬头充数（此处只验 OCR 面板不接 LlmClient）。 */
      const ocrUi = stripComments(ctx.read(P + 'presentation/ocr/OcrController.kt'))
      if (/LlmClient|chat\(/.test(ocrUi)) bad.push('OCR 面板接上了模型调用——窗口径需要重审（当前设计是无模型调用，不适用）')
      /* 测试形状 */
      const test = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/agent/RunCallCounterTest.kt'))
      const names = ['chat 与 streamChat 各按次数累加', '失败也算发起过', 'streamChat 默认实现不双计', 'reset 清零且取消透传']
      for (const n of names) {
        if (!test.includes('fun `' + n + '`(')) bad.push(`RunCallCounterTest 用例「${n}」找不到了`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['入口计数真累加且取消透传；分析抬头两本账对账；追问独立回合窗写入/读回/渲染三面齐；独立自证卡已下架；OCR 面板不适用']
          : bad,
      }
    },
  },
  {
    id: 'text-followup-t3',
    title: 'T3-a：文本追问材料只从段落取（带 text 的 Dataset ＋ 材料口径行 ＋ 无通道不冒充 ＋ 问答留痕）',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const runner = stripComments(ctx.read(P + 'platform/text/TextFollowupRunner.kt'))
      const vm = stripComments(ctx.read(P + 'presentation/text/TextController.kt') + ctx.read(P + 'presentation/text/TextControllerRuns.kt'))
      const tr = stripComments(ctx.read(P + 'ui/screens/TextRecordScreen.kt'))
      const root = stripComments(ctx.read(P + 'ui/AppRoot.kt'))
      const metricsWording = stripComments(ctx.read(P + 'platform/dataset/DatasetMetrics.kt'))
      const ds = stripComments(ctx.read(P + 'ui/screens/DsSections.kt'))
      if (!runner.includes('text = content')) bad.push('追问 Dataset 不再带 text（材料会落回空表格）')
      if (!runner.includes('materialLine = materialLineOf(content.segments.size, content.paragraphCount)')) bad.push('材料口径行不在（段数/段号范围/只从段落取没有出处）')
      if (!runner.includes('paragraphCount')) bad.push('材料口径行不再数段落数')
      if (!vm.includes('承接不了文本追问')) bad.push('无通道时的拒绝分支不在（不使用 AI 模型会冒充追问）')
      if (!vm.includes('TextFollowupHost {')) bad.push('追问宿主接口不再由 AgentHost.followup 承接')
      if (!vm.includes('usageWindowLine(call.startedAt, label = "文本追问")')) bad.push('文本追问不再交回合窗（两本账同尺）')
      if (!vm.includes('textFollowupTurns = it.textFollowupTurns +')) bad.push('问答不再留痕（界面上问完即忘）')
      if (!tr.includes('材料只从正文段落取')) bad.push('界面不再说清材料范围')
      if (!tr.includes('TextFollowupCard(')) bad.push('追问卡不在')
      if (!root.includes('onRunTextFollowup = viewModel::runTextFollowup')) bad.push('追问没接线')
      if (!ds.includes('onRunTextFollowup(textDataset.datasetId, question)')) bad.push('追问卡不再把当前记录编号交出去')
      const test = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextFollowupRunnerTest.kt'))
      const names = ['追问走带 text 的 Dataset 并交材料口径', '空正文不调用宿主', '取消与异常与空回答分档']
      for (const n of names) {
        if (!test.includes('fun `' + n + '`(')) bad.push(`TextFollowupRunnerTest 用例「${n}」找不到了`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['带 text 的 Dataset＋材料口径（段数/段号/只从段落取）；无通道不冒充；问答留痕带回合窗；接线与用例齐']
          : bad,
      }
    },
  },
  {
    id: 'mixed-record-t3b',
    title: 'T3-b：混合记录（表＋正文同一条记录）——判定只抢 docx 双内容、两半各按既有纪律对账、综述双轨',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const dec = stripComments(ctx.read(P + 'platform/dataset/ImportDecision.kt'))
      const sb = stripComments(ctx.read(P + 'platform/dataset/DatasetSandbox.kt'))
      const review = stripComments(ctx.read(P + 'platform/text/TextReviewRunner.kt'))
      const vm = stripComments(ctx.read(P + 'presentation/text/TextController.kt') + ctx.read(P + 'presentation/text/TextControllerRuns.kt'))
      const dsVm = stripComments(ctx.read(P + 'presentation/datasets/DatasetController.kt'))
      const screen = stripComments(ctx.read(P + 'ui/screens/DatasetsScreen.kt'))
      const metricsWording = stripComments(ctx.read(P + 'platform/dataset/DatasetMetrics.kt'))
      /* 判定：混合只抢 docx＋表格成功这一格（txt/md 改判链不动）。 */
      if (!dec.includes('data class Mixed(')) bad.push('ImportDecision 没有 Mixed 档')
      if (!dec.includes('mixedProseOrNull(table, ext, name, bytes)')) bad.push('混合判定不在判定链上')
      if (!dec.includes('ext == "docx"')) bad.push('混合不再限定 docx（txt 表格会被存成"表+全文"两份权威）')
      if (!dec.includes('fun mixed(')) bad.push('混合回执不在')
      /* 存储：显式 mixed 键 + 两半各自对账 + 编号盐覆盖两半。 */
      if (!sb.includes('fun importMixed(')) bad.push('沙箱没有 importMixed')
      if (!sb.includes('private fun decodeMixed(')) bad.push('混合解码不在（坏件会被半解析）')
      if (!sb.includes('require(chars == prose.length) { "混合记录的字数与正文不一致')) bad.push('混合记录的字数不再对账')
      if (!sb.includes('if (r.prose != null && r.rawCSV.isNotBlank()) o.put("mixed", true)')) bad.push('混合标记不再落盘（旧解码会把它当纯正文读坏）')
      if (!sb.includes('mixedSalt(record.prose, record.rawCSV)')) bad.push('指纹不覆盖两半（同正文不同表会撞编号）')
      /* 综述双轨：只有综述档吃表＋段落；摘要/追问仍只取段落。 */
      if (!review.includes('datasetFromParsed(')) bad.push('综述不再构造 rows+text 双轨')
      if (!review.includes('.copy(text = content)')) bad.push('双轨 Dataset 丢了正文半')
      if (!vm.includes('tableCsv = call.stored.rawCSV.takeIf { it.isNotBlank() }')) bad.push('综述分支不再交表格半')
      /* 导入动线与卡片。 */
      if (!dsVm.includes('is ImportDecision.Mixed ->')) bad.push('导入动线不认 Mixed')
      if (!dsVm.includes('runImportMixed(')) bad.push('混合不复用统一执行器')
      if (!screen.includes('DatasetMetricsWording.shape(dataset)') || !metricsWording.includes('表格张数未记录')) bad.push('卡片不再标明混合或旧记录回退口径')
      if (!metricsWording.includes('表格 $tableCount 张') || !metricsWording.includes('图片 $imageCount 张')) {
        bad.push('卡片不再显示表格张数与图片张数：上传后只剩行列/字数')
      }
      /* T3-b2b：docx 多表点名（与 xlsx 多工作表同口径；开关同源）。 */
      const lti = stripComments(ctx.read(P + 'platform/dataset/LocalTableImport.kt'))
      if (!lti.includes('private fun docxTableCount(')) bad.push('docx 表计数不在（多表又静默丢）')
      if (!lti.includes('if (total > 1) add("文档含 $total 张表格；结构化统计取最大的一张，其余表格文字保留在全文")')) bad.push('多表点名文案不在（或条件被摘）')
      if (!lti.includes('if (sheetNotes) {')) bad.push('多表点名不再受 sheetNotes 开关约束（与 xlsx 不同源）')
      /* T3-b2a：阅读页交表格形状行＋统一分析入口；跳转走既有聊天动线。 */
      const record = stripComments(ctx.read(P + 'platform/text/TextRecordView.kt'))
      if (!record.includes('val mixedTable: String? = null')) bad.push('阅读视图不再带表格形状格')
      if (!vm.includes('val mixed = mixedShapeOf(stored)')) bad.push('阅读页混合形状不再从 stored 现取（混合记录只剩正文半边）')
      if (!vm.includes('DatasetMetricsWording.structure(')) bad.push('阅读页不再现取表格/图片计数（混合记录只剩正文半边）')
      const screenT = stripComments(ctx.read(P + 'ui/screens/TextRecordScreen.kt'))
      if (!screenT.includes('view.mixedTable?.let')) bad.push('阅读页不再摆混合说明行')
      if (!screenT.includes('进入统一分析（$shape）')) bad.push('统一分析入口不在（或丢了形状）')
      const dsSec = stripComments(ctx.read(P + 'ui/screens/DsSections.kt'))
      if (!dsSec.includes('onOpenTableAnalysis = {')) bad.push('统一分析入口没接线')
      if (!dsSec.includes('actions.onHandToAgent(textDataset.datasetId)')) bad.push('统一分析入口不再走既有聊天动线')
      /* 测试形状 */
      const names = [
        ['DatasetSandboxMixedTest', ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/DatasetSandboxMixedTest.kt'), [
          '混合入库后两半俱在且往返一致', '同正文不同表是不同编号', '坏件按半拒收', '纯表格与纯正文记录的字节不长出 mixed 键',
        ]],
        ['ImportDecisionTest', ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/ImportDecisionTest.kt'), [
          'docx 表与正文并存时判为混合', '只有表格的 docx 保持表格路',
        ]],
        ['TextReviewRunnerTest', ctx.read('app/src/test/java/zcx/datainsight/platform/text/TextReviewRunnerTest.kt'), [
          '混合记录综述构造 rows 与 text 并存',
        ]],
        ['TextRecordScreenTest', ctx.read('app/src/test/java/zcx/datainsight/ui/screens/TextRecordScreenTest.kt'), [
          'mixedRecordShowsTableShapeAndEntry',
        ]],
        ['LocalTableImportDocxMultiTableTest', ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/LocalTableImportDocxMultiTableTest.kt'), [
          '多张表按张数点名且只导入最大那张', 'sheetNotes 关时不点名（与 xlsx 开关同源）',
        ]],
      ]
      for (const [file, src, list] of names) {
        for (const n of list) {
          if (!src.includes('fun `' + n + '`(') && !src.includes('fun ' + n + '(')) bad.push(`${file} 用例「${n}」找不到了`)
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['混合只抢 docx 双内容；两半各按既有纪律对账（mixed 键显式、指纹覆盖两半）；综述双轨、其余链只取段落；动线与卡片齐']
          : bad,
      }
    },
  },
  {
    id: 'text-chain-t1b',
    title: 'T1b 统一材料接线：与表格同库同事务、表格记录字节不变、所有形状进入同一报告聊天、阅读页仍可核对',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const sb = stripComments(ctx.read(P + 'platform/dataset/DatasetSandbox.kt'))
      const models = stripComments(ctx.read(P + 'platform/Models.kt'))
      const auth = stripComments(ctx.read(P + 'platform/dataset/DatasetAuthority.kt'))
      const metricsWording = stripComments(ctx.read(P + 'platform/dataset/DatasetMetrics.kt'))
      const vm = stripComments(ctx.read(P + 'AppViewModel.kt') + ctx.read(P + 'AppSideState.kt') + ctx.read(P + 'AppServices.kt') + ctx.read(P + 'AppViewModelStart.kt') + ctx.read(P + 'AppSamples.kt') + ctx.read(P + 'presentation/text/TextController.kt') + ctx.read(P + 'presentation/text/TextControllerRuns.kt') + ctx.read(P + 'presentation/datasets/DatasetController.kt') + ctx.read(P + 'presentation/selection/SelectionController.kt') + ctx.read(P + 'presentation/export/ExportController.kt') + ctx.read(P + 'presentation/runsupport/RunSupportController.kt'))
      const dec = stripComments(ctx.read(P + 'platform/dataset/ImportDecision.kt'))
      const word = stripComments(ctx.read(P + 'platform/dataset/ImportDecision.kt'))
      const ds = stripComments((ctx.read(P + 'ui/screens/DatasetsScreen.kt') + ctx.read(P + 'ui/screens/DsUi.kt') + ctx.read(P + 'ui/screens/DsSections.kt')))
      const tr = stripComments(ctx.read(P + 'ui/screens/TextRecordScreen.kt'))
      const root = stripComments(ctx.read(P + 'ui/AppRoot.kt'))
      /* 同库同事务：正文走 importProse → SandboxImport.commit，不另建第二套权威。 */
      if (!sb.includes('fun importProse(') || !sb.includes('metrics: DatasetMetrics = DatasetMetrics()')) bad.push('正文入库入口不在沙箱（可能另建了第二套存储）')
      if (!sb.includes('SandboxImport.commit(store, max, StoredDataset.prose(id, name, now, proseText, metrics))')) bad.push('正文入库没走与表格同一条事务路')
      if (!sb.includes('require(proseText.isNotBlank()) { "正文是空的，没有可分析的内容" }')) bad.push('空正文不再被拒（会入库成空记录）')
      /* 表格记录字节不变：prose 键只在正文记录上写。 */
      if (!sb.includes('if (r.prose != null) o.put("prose", r.prose).put("proseChars", r.entry.proseChars)')) {
        bad.push('prose 键不再是"只有正文记录才写"（表格记录的字节被扰动）')
      }
      if (!sb.includes('if (o.has("prose")) {') || !sb.includes('decodeProse(id, o)') || !sb.includes('decodeMixed(id, o)')) bad.push('解码不再按 prose 键分流（含混合档）')
      if (!sb.includes('require(chars == prose.length) { "文本记录的字数与正文不一致')) bad.push('正文记录的字数不再与正文现算对账（信元数据自报）')
      if (!sb.includes('require(prose.isNotBlank()) { "文本记录的正文是空的：不是空库就是坏件" }')) bad.push('坏件正文不再被拒')
      /* 正文记录没有"源表格格式"可言：不知道就不标（设备上真读到过正文被标成 CSV）。 */
      if (!sb.includes('if (record.prose != null && record.rawCSV.isBlank()) return@synchronized DatasetSource("", "")')) {
        bad.push('正文记录又被标上一个猜出来的源格式（设备上曾显示「正文 · CSV」）')
      }
      /* 形状仍按字数标明，但所有材料都进入同一报告聊天，不再把正文记录分流到独立主链。 */
      if (!models.includes('val proseChars: Int = 0')) bad.push('DatasetSummary 不再带字数（界面只能靠 0 行猜形状）')
      if (!auth.includes('proseChars = entry.proseChars')) bad.push('沙箱条目→界面摘要不再传字数')
      /* 记录卡必须**无条件**进报告聊天：只认"字符串还在"会让内联 if 分流照样全绿
       * （`if (dataset.proseChars > 0) … else …` 含原串；全量变异抓到的第一版无牙判据）。 */
      const cardRoutesToChat = ds.includes('ui.chatTargetState.value = dataset.datasetId')
      const handStart = ds.indexOf('onHandToAgent = {')
      const handEnd = ds.indexOf('onExport =', handStart)
      const handRoute = handStart >= 0 && handEnd > handStart ? ds.slice(handStart, handEnd) : ''
      const cardBranchesOnChars = /if\s*\(dataset\.proseChars\s*>\s*0\)\s*\{[^}]*ui\.(?:chatTargetState|textTargetState)/.test(ds)
        || handRoute.includes('ui.textTargetState')
      if (!cardRoutesToChat || cardBranchesOnChars) {
        bad.push('记录卡没有统一进入报告聊天，或又按字数把正文记录分流到独立主链')
      }
      if (!ds.includes('DatasetMetricsWording.shape(dataset)')) bad.push('卡片不再从记录本身取字数（又长回一个同名字面源）')
      if (!metricsWording.includes('文字 $proseChars 字')) bad.push('正文记录的卡片不再标明字数与形状')
      const enginePolicy = stripComments(ctx.read(P + 'platform/agent/ReportMaterialPolicy.kt'))
      const chat = stripComments(ctx.read(P + 'ui/screens/ChatScreen.kt'))
      const requestFactory = stripComments(ctx.read(P + 'AnalysisRequestFactory.kt'))
      const engineTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/agent/ReportMaterialPolicyTest.kt'))
      for (const needle of ['fun available(', 'fun effective(', 'if (hasText || localBrief) listOf(AgentEngine.CLASSIC) else declared', 'hasText || localBrief -> AgentEngine.CLASSIC', 'fun label(']) {
        if (!enginePolicy.includes(needle)) bad.push(`材料感知引擎策略缺失：${needle}`)
      }
      if (!chat.includes('ReportMaterialPolicy.available(hasText, state.reportEngines, localBrief)') ||
          !chat.includes('ReportMaterialPolicy.effective(hasText, state.selectedReportEngineId, state.reportEngines, localBrief)') ||
          !requestFactory.includes('ReportMaterialPolicy.effective(')) {
        bad.push('分析设定或请求出口没有按材料纠正引擎：正文仍会静默改道')
      }
      if (!chat.includes('DropdownSpec("报告引擎", selectedEngine, engines)')) {
        bad.push('报告引擎下拉把显示文案当 id 再翻译一次：当前值会被渲染成空白')
      }
      if (!engineTest.includes('含正文材料只提供经典综述')) bad.push('材料感知引擎选择缺少回归样本')
      /* 导入动线：表格路优先且逐字不动，正文只在表格路拒绝时接手，并带出拒绝原因。 */
      if (!dec.includes('val table = runCatching { LocalTableImport.parse(name, bytes, sheetNotes = true) }')) bad.push('文件导入不再表格路优先')
      if (!dec.includes('table.isSuccess ->')) bad.push('表格成功时不再直接走表格（既有行为被改）')
      if (!dec.includes('runCatching { LocalTextImport.parse(name, bytes) }')) bad.push('表格路拒绝后不再试正文路')
      /* 只钉"调用在场"不够：把触发条件改成恒假，调用文本还在但成了死代码（一支变异曾这样漏过去）。 */
      if (!dec.includes('val prose = if (proseFirst || table.isFailure) {')) bad.push('试正文路的触发条件被改（改判或表格拒绝都不再试正文）')
      if (!dec.includes('ImportDecision.Prose(it, why, reclassified = proseFirst)')) bad.push('正文回执不再带"按哪条判的"与是否改判')
      if (!vm.includes('ImportWording.prose(')
        || !word.includes('if (payload.reclassified) {')) bad.push('改判与"表格路真拒绝"两种来路不再各说各的话')
      /* 散文被导成「3 行 × 1 列 · CSV」是设备抓到的真缺陷 ⇒ 改判判据与理由都要在场。 */
      const route = stripComments(ctx.read(P + 'platform/dataset/ImportRoute.kt'))
      if (!route.includes('if (ext !in PROSE_EXT) return false')) bad.push('改判不再限定正文族扩展名（csv/json 会被误改判）')
      if (!route.includes('if (tableColumns > 1) return false')) bad.push('多列候选也被改判成正文（真表格会被吞）')
      if (!route.includes('return firstLine.none { it in DELIMITERS }')) bad.push('首行有分隔符也改判（txt 装 CSV 的既有行为被改坏）')
      if (!dec.includes('val proseFirst = ImportRoute.proseFirst(ext, cols, firstLine)')) bad.push('导入动线不再问改判判据')
      if (!dec.includes('if (proseFirst) ImportRoute.reason(ext, cols)')) bad.push('改判时回执不说按哪条判的')
      if (!/fun (?:AppViewModel\.)?openTextRecord\(datasetId: String\)/.test(vm)) bad.push('正文读回入口不在 ViewModel')
      if (!/fun (?:AppViewModel\.)?importProseText\(name: String, text: String\)/.test(vm)) bad.push('粘贴正文入口不在 ViewModel')
      /* 阅读页：性质写在脸上，要点带段号，原文可逐字核对。 */
      if (!tr.includes('确定性分析（未接模型）：下面的要点是从原文里挑出的句子，不是模型对内容的理解。')) bad.push('阅读页不再说清"未接模型、抽取式不是理解"')
      if (!tr.includes('"段 ${p.segmentIndex}"')) bad.push('要点不再带段号（引文回指断了）')
      if (!tr.includes('onClick = onToggle,') || !tr.includes('Text(if (raw) "阅读版" else "原文")')) bad.push('原文/阅读版开关不在')
      if (!tr.includes('contentDescription = "返回分析列表"')) bad.push('阅读页返回入口不在')
      /* 接线与入口 */
      if (!root.includes('onOpenTextRecord = viewModel::openTextRecord')) bad.push('阅读页没接线')
      if (!/onOpenTextRecord\s*=\s*\{[\s\S]*?ui\.textTargetState\.value\s*=\s*dataset\.datasetId/.test(ds)) {
        bad.push('阅读原文只加载状态但没有切入阅读页')
      }
      if (!root.includes('onImport = viewModel::importDataset') || !ds.includes('actions.onImport(name, csv)')) {
        bad.push('粘贴正文没走统一材料导入入口')
      }
      if (!ds.includes('Text("粘贴数据或文字")')) bad.push('统一粘贴入口不在')
      if (/fun ProseImportDialog\(/.test(ds)) bad.push('正文专用对话框还在：P6.2 已合并进统一面板')
      if (!/fun ImportDialog\(/.test(ds)) bad.push('统一粘贴面板不在')
      /* 样本面 */
      const t1 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/DatasetSandboxProseTest.kt'))
      const t2 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/ui/screens/TextRecordScreenTest.kt'))
      const t3 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/ImportRouteTest.kt'))
      const names = [
        '正文入库后清单与读回都带字数', '正文记录落盘再读回逐字一致', '表格记录的字节不长出正文键',
        '空正文被拒绝而不是入库成空记录', '字数与正文不一致的坏件拒绝读回', '正文与表格记录在同一库里各按各的形状读回',
        '正文记录不被标成 CSV',
        'deterministicReadingsAndPointsReachTheScreen', 'honestyBannerSaysNoModel', 'rawToggleShowsVerbatimProse',
        'loadingAndErrorEachSaysItsOwn', 'unreadableShowsError', 'backReachesCallback',
        '正文族单列且首行无分隔符才改判', '带分隔符的真表格不改判', '多列候选不改判',
        '非正文族扩展名一律不改判', '改判理由说出按哪条判的',
      ]
      const both = t1 + '\n' + t2 + '\n' + t3
      for (const n of names) {
        const hit = both.includes('fun `' + n + '`(') || both.includes('fun ' + n + '(')
        if (!hit) bad.push(`T1b 用例「${n}」找不到了`)
      }
      const anchors = [
        'assertFalse("表格记录不该有 prose 键", json.has("prose"))',
        'assertTrue(error!!.message!!.contains("字数与正文不一致"))',
        'assertEquals(prose, decoded.prose)',
        'compose.onNodeWithText("确定性分析（未接模型）", substring = true).assertIsDisplayed()',
        'compose.onNodeWithContentDescription("切换原文与阅读版").performClick()',
      ]
      for (const a of anchors) {
        if (!both.includes(a)) bad.push(`T1b 断言形状不在了：${a}`)
      }
      const count = (both.match(/@Test/g) ?? []).length
      if (count < names.length) bad.push(`T1b 用例只剩 ${count} 条，少于点名的 ${names.length} 条`)
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`正文与表格同库同事务、表格记录字节不变、字数对账、所有材料统一进报告聊天、粘贴走统一判定、阅读页仍说清未接模型；${names.length} 条用例与 ${anchors.length} 处断言形状在场`]
          : bad,
      }
    },
  },
  {
    id: 'history-row-info',
    title: 'R7 历史行信息排序：一行只留一个时间、会话行先说消息数与时间、由谁生成含分隔符不被截断',
    run: (ctx) => {
      const bad = []
      const P = 'app/src/main/java/zcx/datainsight/'
      const ar = stripComments(ctx.read(P + 'platform/ReportArchive.kt'))
      const an = stripComments(ctx.read(P + 'ui/screens/AnalysisScreen.kt'))
      const ss = stripComments(ctx.read(P + 'platform/SessionStore.kt'))
      const ds = stripComments(ctx.read(P + 'ui/screens/DsSections.kt'))
      if (!ar.includes('val executorLabel: String')) bad.push('归档条目不再交出由谁生成那一截（行里只能重复整串副标题）')
      if (!ar.includes('val looksLikeTime = tail.firstOrNull()?.isDigit() == true')) bad.push('由谁生成切法不再看末段是不是时间（由谁生成含分隔符会被截断）')
      if (!ar.includes('return if (looksLikeTime) subtitle.substring(0, idx) else subtitle')) bad.push('末段不是时间时不再整串保留')
      if (!an.includes('"${entry.savedLabel} · ${entry.executorLabel}"')) bad.push('报告历史行又把两个时间摆在一行')
      if (!an.includes('"${session.messageCount} 条消息 · ${session.updatedLabel} · ${datasetName ?: session.datasetId}"')) {
        bad.push('会话行又把技术 id 排在消息数与时间前面（maxLines=1 会把它们挤掉）')
      }
      if (!ss.includes('val visible: Boolean') || !ss.includes('get() = messageCount > 0 || reportId != null')) {
        bad.push('会话可见性没有单一判据（失败留下的空会话会占历史条数）')
      }
      if (!an.includes('sessions.filter { it.visible }') || !ds.includes('state.sessionCache.count { it.visible }')
          || ds.includes('sessionCount = state.sessionCache.size')) {
        bad.push('会话历史入口仍按缓存总数显示（点进去条数会变少）')
      }
      if (!ds.includes('state.sessionCache.filter { it.visible }.filter')) {
        bad.push('会话搜索又包含隐藏的空会话（结果数与历史页不一致）')
      }
      const t1 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/ReportRowInfoTest.kt'))
      const t2 = stripComments(ctx.read('app/src/test/java/zcx/datainsight/ui/screens/ReportHistoryReadingTest.kt'))
      const names = ['由谁生成与生成时间分开取', '没有生成时间时副标题整串就是由谁生成',
        '由谁生成自身含分隔符时不被截断', '末段不是时间时整串都是由谁生成']
      for (const n of names) {
        if (!t1.includes('fun `' + n + '`(')) bad.push(`R7 用例「${n}」找不到了`)
      }
      if (!t2.includes('fun rowShowsOneTimeNotTwo(')) bad.push('R7 渲染用例 rowShowsOneTimeNotTwo 不在')
      for (const a of [
        'compose.onNodeWithText("01:23:30", substring = true).assertDoesNotExist()',
        'assertEquals("模型 · 轻量档", e.executorLabel)',
      ]) {
        if (!(t1 + t2).includes(a)) bad.push(`R7 断言形状不在了：${a}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['报告行一个时间＋由谁生成、会话行消息数与时间在前、由谁生成切法只在末段像时间时才切；4 条纯层用例＋1 条渲染用例与 2 处断言形状在场']
          : bad,
      }
    },
  },
  {
    id: 'workflow-errors-trace',
    title: '全工作流报错与过程轨迹：结构化错误落日志/上屏、预算直给推理模型、推理默认折叠可全量展开',
    run: (ctx) => {
      const bad = []
      const we = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/WorkflowErrors.kt'))
      for (const needle of ['data class WorkflowFailure', 'fun classify(cause: Throwable?)', 'fun report(', '"workflow_error"', '"workflow_cancelled"', '"nextStep" to resolvedNext', '"correlationId" to correlationId', 'AppRuntimeLog.log(']) {
        if (!we.includes(needle)) bad.push(`WorkflowErrors 缺关键形状：${needle}`)
      }
      const workflows = [
        ['AnalysisRunCoordinator.kt', 'ANALYSIS'], ['AnalysisRunCoordinator.kt', 'FOLLOWUP'],
        ['presentation/runsupport/RunSupportController.kt', 'FOLLOWUP'], ['ReportPublisher.kt', 'REPORT_PUBLISH'],
        ['RunFlow.kt', 'ANALYSIS'], ['RunFlow.kt', 'FOLLOWUP'],
        ['presentation/datasets/DatasetController.kt', 'DATASET'], ['presentation/datasets/DatasetController.kt', 'DATASET_IMPORT'],
        ['presentation/ocr/OcrController.kt', 'OCR'], ['presentation/selection/SelectionController.kt', 'ROLE'],
        ['presentation/access/AccessController.kt', 'MODEL_ACCESS'], ['presentation/studio/StudioController.kt', 'STUDIO'],
        ['presentation/export/ExportController.kt', 'EXPORT_FILE'], ['presentation/export/ExportController.kt', 'EXPORT_SAVE'], ['presentation/export/ExportController.kt', 'DIAGNOSTICS'],
        ['presentation/actions/ActionController.kt', 'ACTION'], ['presentation/actions/ActionController.kt', 'SHARE'],
        ['presentation/archives/ArchivesController.kt', 'ARCHIVE'], ['presentation/archives/ArchivesController.kt', 'SESSION'],
        ['presentation/localmodel/LocalModelController.kt', 'LOCAL_MODEL'],
        ['presentation/text/TextControllerRuns.kt', 'TEXT_SUMMARY'], ['presentation/text/TextControllerRuns.kt', 'TEXT_FOLLOWUP'],
        ['ui/AppRoot.kt', 'SHARE_LINK'], ['ui/screens/EncryptedShareDialog.kt', 'SHARE_LINK'],
      ]
      for (const [file, wf] of workflows) {
        const src = stripComments(ctx.read('app/src/main/java/zcx/datainsight/' + file))
        if (!src.includes(`workflow = "${wf}"`)) bad.push(`${file} 缺 workflow=${wf} 结构化报错`)
      }
      if (!stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt')).includes('workflow = "ANALYSIS"')) {
        bad.push('AMOO 叙述回落的失败未落结构化错误')
      }
      const trace = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/RunTrace.kt'))
      for (const needle of ['data class CallTrace', 'fun summaryLine()', 'fun reasoningText()', '该通道未返回推理内容', 'object RunTraceStore', 'fun callStarted(', 'fun callFinished(', 'fun callReasoning(']) {
        if (!trace.includes(needle)) bad.push(`RunTrace 缺关键形状：${needle}`)
      }
      const client = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/OpenAiCompatLlmClient.kt'))
      for (const needle of ['budgetHintFor(selected)', 'learnedBudgetFor(selected)', 'REASONING_MODEL_HINTS', 'savant', 'hy4', 'RunTraceStore.callStarted(', 'RunTraceStore.callFinished(', 'RunTraceStore.callReasoning(', '"attempt" to attempt']) {
        if (!client.includes(needle)) bad.push(`模型客户端的预算/轨迹接线缺失：${needle}`)
      }
      const wire = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/OpenAiWire.kt'))
      for (const needle of ['val reasoning: String = ""', 'reasoning_content', 'message.opt("reasoning")']) {
        if (!wire.includes(needle)) bad.push(`OpenAiWire 缺推理内容解析：${needle}`)
      }
      const report = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt'))
      if (!report.includes('startsWith("推理过程：")') || !report.includes('CollapsedReportAuxiliary(report.diagnostics, summary)')) {
        bad.push('报告诊断区不再把推理概括挂在折叠标题上')
      }
      for (const needle of ['internal fun AgentProcessBubble(', 'trace.summaryLine()', '展开全部推理', '收起推理', '推理摘录（默认折叠）', '该通道未返回推理内容']) {
        if (!report.includes(needle)) bad.push(`分析过程气泡缺折叠/全量入口：${needle}`)
      }
      const chat = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      if (!chat.includes('AgentProcessBubble(progress)')) bad.push('聊天页不再挂载分析过程气泡')
      const chatTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/ui/screens/ChatScreenRunStateTest.kt'))
      if (!chatTest.includes('running_processBubble_defaultCollapsedSummary_andFullReasoningOnDemand')
        || !chatTest.includes('reportDiagnostics_defaultCollapsedSummaryLine_andExpandShowsFullReasoning')) {
        bad.push('推理默认折叠/全量展开的渲染用例不在场')
      }
      for (const p of [
        'app/src/main/java/zcx/datainsight/platform/WorkflowErrors.kt',
        'app/src/main/java/zcx/datainsight/platform/agent/RunTrace.kt',
        'app/src/test/java/zcx/datainsight/platform/WorkflowErrorsTest.kt',
        'app/src/test/java/zcx/datainsight/platform/agent/RunTraceTest.kt',
      ]) {
        if (!existsSync(join(ctx.android, p))) bad.push(`文件不在场：${p}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`${workflows.length} 个工作流入口全部有结构化错误`, '预算直给推理模型 + 尝试/阶段落日志 + 推理默认折叠可全量展开'],
      }
    },
  }
  ]
}
