/* 自动拆分自 ci-probe.mjs：app-platform 域的静态判据（28 条）。 */
export function createAppPlatformChecks(env) {
  const { PINNED_VERSIONS, existsSync, join, pathToFileURL, readdirSync, relative, stripComments } = env
  return [
  {
    id: 'versions',
    title: '版本口径钉版：AGP / Kotlin / Compose BOM 仍是 Plutrol 那套',
    run: (ctx) => {
      const toml = ctx.read('gradle/libs.versions.toml')
      const bad = []
      for (const [key, want] of Object.entries(PINNED_VERSIONS)) {
        const m = new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm').exec(toml)
        if (!m) bad.push(`${key} 未声明`)
        else if (m[1] !== want) bad.push(`${key} = ${m[1]}（应为 ${want}）`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`钉版一致：${Object.entries(PINNED_VERSIONS).map(([k, v]) => `${k} ${v}`).join(' / ')}`]
          : bad,
      }
    },
  },
  {
    /* 步 5.1（拍板 10，2026-11-24）：语义层的口径只许住一处。这一格钉的是**定义与常量**本身
     * （行均分母、占比为 0 给空、趋势阈值、交叉上限、高基数行数）；消费面各自再写一份
     * "÷ 行数 / ×100" 就绕开了这里。金标由 JVM `SemanticDefinitionsTest` 四条钉住。 */
    id: 'semantic-single-source',
    title: '语义层单一出处：行均/占比/趋势/交叉上限只住在 SemanticDefinitions（5.1 拍板 10）',
    run: (ctx) => {
      const f = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/SemanticDefinitions.kt'))
      const bad = []
      for (const [label, re] of [
        ['交叉上限 400', /const val CROSS_MAX_CELLS = 400\s*$/m],
        ['高基数 Top-20', /const val TOP_ROWS = 20/],
        ['持平阈值 0.05', /const val FLAT_THRESHOLD = 0\.05/],
        ['行均分母为 0 给空', /if \(numericRowCount <= 0\) null else total \/ numericRowCount/],
        ['占比总零给空', /if \(total == 0\.0\) null else part \/ total/],
        ['趋势以首值为分母且 5% 内持平', /kotlin\.math\.abs\(delta\) < FLAT_THRESHOLD -> Trend\.FLAT/],
      ]) if (!re.test(f)) bad.push(`SemanticDefinitions 少了「${label}」：口径开始漂`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['六条口径各一处：交叉 400 / Top-20 / 持平 0.05 / 行均空 / 占比空 / 趋势阈值'],
      }
    },
  },
  {
    /* 步 5.1 生成物闸：上下文块必须随进程内报告生成，导出前再校验，缺块不能静默成文。 */
    id: 'semantic-generation-gate',
    title: '语义上下文块：进程内报告生成前校验、导出前复验、界面与 Markdown 都消费（5.1）',
    run: (ctx) => {
      const definitions = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/SemanticDefinitions.kt'))
      const gate = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/SemanticReportGate.kt'))
      const models = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/Models.kt'))
      const reports = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessReports.kt'))
      const analysis = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt'))
      const archive = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ReportArchive.kt'))
      const ui = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const bad = []
      if (!/data class SemanticContext\(/.test(definitions) || !/fun context\(\): SemanticContext/.test(definitions)) {
        bad.push('SemanticDefinitions 没交出结构化语义上下文块')
      }
      for (const needle of [
        'rowAvgDenominator = "数值非空行数"',
        'shareDenominator = "全量合计"',
        'trendMinPoints = 2',
        'flatThreshold = FLAT_THRESHOLD',
        'crossMaxCells = CROSS_MAX_CELLS',
        'topRows = TOP_ROWS',
      ]) if (!definitions.includes(needle)) bad.push(`SemanticDefinitions.context 漂了：${needle}`)
      if (!/val semanticContext:/.test(models)) bad.push('AgentReport 没有语义上下文字段')
      if ((reports.match(/semanticContext = SemanticDefinitions\.context\(\)/g) || []).length !== 3) {
        bad.push('三条进程内报告构造路径（叙述/AMOO 叙述/模型）没有都注入语义上下文块')
      }
      if (!/fun problem\(report: AgentReport\)/.test(gate) || !/fun require\(report: AgentReport\)/.test(gate)) {
        bad.push('语义校验闸没有可复用的判定与强制出口')
      }
      if ((analysis.match(/SemanticReportGate\.problem\(report\)/g) || []).length !== 3) {
        bad.push('叙述/AMOO 叙述/模型三条报告生成路径没有都先过语义校验闸')
      }
      /* 两条导出出口（正文 markdown / 辅助信息 auxiliary）各要一处复验：只认"文件里出现过一次"
       * 会让"摘掉正文那一处"的变异照样全绿——全量变异实测抓到的第一版无牙判据。 */
      const requireCalls = (archive.match(/SemanticReportGate\.require\(report\)/g) || []).length
      if (requireCalls !== 2 || !/appendSemanticContext\(lines, report\.semanticContext\)/.test(archive)) {
        bad.push(`正文与辅助信息两条导出出口必须各自复验语义上下文块（require 实际 ${requireCalls} 处）`)
      }
      if (!/report\.semanticContext\?\.let/.test(ui)) bad.push('报告卡没有消费语义上下文块')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['两条生成路径先校验 · 导出前复验 · Markdown/UI 同块消费'],
      }
    },
  },
  {
    /* 步 5.4-B（拍板 13=A+B，2026-11-24）：网页 `<table>` 解析的三条纪律——
     * 脚本/样式整段丢弃、只取第一张顶层表、解析不了就原样（不产空表）。
     * 行为由 JVM `HtmlTableTest` 三条钉住；这里钉的是"接线没被绕过"（粘贴入口真的走它）。 */
    id: 'html-table-ingest',
    title: '网页表格入库：脚本/样式不入表、只取第一张顶层表、解析失败不产空表（5.4-B）',
    run: (ctx) => {
      const html = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/HtmlTable.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt'))
      const bad = []
      if (!/SCRIPT\.replace\(html, " "\)/.test(html)) bad.push('HtmlTable 不再整段丢弃脚本/样式：白名单之外的内容会变成单元格文本')
      /* stripComments 会把 KDoc 也剥掉 ⇒ 认**代码形状**：顶层表扫描函数在、且用深度计数跳过嵌套。 */
      if (!/fun firstTopLevelTable\(/.test(html) || !/matchingClose\(html, nextOpen/.test(html)) {
        bad.push('HtmlTable 不再只取第一张顶层表（嵌套/后续表会被拼进同一张）')
      }
      if (!vm.includes('ImportDecision.decide("$sourceName.txt", csv.toByteArray(Charsets.UTF_8))') ||
        !vm.includes('StrictDatasetCsv.encode(decision.table.columns, decision.table.rows)')) {
        bad.push('统一粘贴入口没走材料判定与表格编码：HTML 会退回空表或绕过既有解析器')
      }
      if (!/const val IMPORT_NOTE =/.test(html) || !/fileImportNotice = if \(error == null\) notice else ""/.test(vm)) {
        bad.push('网页表格导入没有把“嵌套已忽略”的说明带到现有导入回执')
      }
      const dsUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt'))
      if (!dsUi.includes('粘贴数据或文字') || !dsUi.includes('表格、正文或混合材料')) {
        bad.push('统一粘贴入口没有说明按内容自动判定表格/正文/混合材料')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['脚本/样式丢弃 · 只取首张顶层表 · 统一粘贴走材料判定 · 嵌套忽略说明进回执'],
      }
    },
  },
  {
    id: 'sdk-levels',
    title: 'SDK 三档：targetSdk 必须仍是 34',
    run: (ctx) => {
      const g = ctx.read('app/build.gradle')
      /* minSdk 26：T-AGENT-CORE-1 P0（用户拍板，str-agent core 在报告主路径用 java.time / java.nio.file）。
       * compileSdk 37.1：P3（2026-12-03）Compose 1.13 / AGP 9.4 的 AAR 元数据下限；
       * targetSdk 34：4.6 拍板 9 的钉，不随 compileSdk 抬。 */
      const want = { minSdk: '26', targetSdk: '34' }
      const bad = []
      if (!/^\s*compileSdkVersion\s+"android-37\.1"/m.test(g)) {
        bad.push('compileSdkVersion 不是 android-37.1（Compose 1.13 / AGP 9.4 的 AAR 元数据下限）')
      }
      for (const [key, val] of Object.entries(want)) {
        const m = new RegExp(`^\\s*${key}\\s+(\\d+)`, 'm').exec(g)
        if (!m) bad.push(`${key} 未声明`)
        else if (m[1] !== val) bad.push(`${key} = ${m[1]}（应为 ${val}）`)
      }
      if (bad.length === 0 && !/targetSdk 34/.test(g)) {
        bad.push('targetSdk 34 的钉住说明被删了（口径靠注释自证，注释没了口径就没了）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['compileSdk 37.1 / minSdk 26 / targetSdk 34（targetSdk 为 4.6 拍板钉）']
          : bad,
      }
    },
  },
  {
    id: 'identity',
    title: '包身份：namespace / applicationId 必须是 zcx.datainsight',
    run: (ctx) => {
      const g = ctx.read('app/build.gradle')
      const bad = []
      if (!/namespace\s+'zcx\.datainsight'/.test(g)) bad.push("namespace 不是 'zcx.datainsight'")
      if (!/applicationId\s+"zcx\.datainsight"/.test(g)) bad.push('applicationId 不是 "zcx.datainsight"')
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['包名 zcx.datainsight（覆盖安装沿用旧包）'] : bad,
      }
    },
  },
  {
    id: 'detekt',
    title: 'detekt 口径：platform/ + ui/screens 且 maxIssues 0；契约层每件以换行收口；Android Lint 随同一条门禁调用跑',
    run: (ctx) => {
      const yml = ctx.read('config/detekt/detekt.yml')
      const g = ctx.read('app/build.gradle')
      const gate = ctx.read('di-gate.cmd')
      const bad = []
      if (!/maxIssues:\s*0/.test(yml)) bad.push('detekt.yml 的 maxIssues 不是 0（判据会失守）')
      /* P3.1：TooGenericExceptionCaught 必须启用，且平台/界面扫描面内的存量逐条登记在基线里——
       * 新增宽泛 catch 不登记就红；收窄后应同步删基线条目（基线只减不增）。 */
      if (!/TooGenericExceptionCaught:\s*\n\s*active:\s*true/.test(yml)) bad.push('detekt.yml 没启用 TooGenericExceptionCaught（P3.1 的 detekt 面失守）')
      const baselinePath = join(ctx.android, 'app/detekt-baseline.xml')
      if (!existsSync(baselinePath)) bad.push('detekt-baseline.xml 不在场：宽泛 catch 的登记簿没了')
      else if (!ctx.readFile(baselinePath).includes('TooGenericExceptionCaught')) bad.push('detekt 基线里没有 TooGenericExceptionCaught 条目：这项豁免没有逐条登记')
      if (!/baseline\s*=\s*file\('detekt-baseline\.xml'\)/.test(g)) bad.push('build.gradle 没接上 detekt 基线：登记簿写了没人用')
      /* P1.3 / D16：扫描面 = platform/ + ui/screens + ui/ 根三件。只认 setFrom 块里各条目都在，
       * 不锁写法细节——但少任何一条都必须红。 */
      const detektScope = /detekt\s*\{[\s\S]*?source\.setFrom\(([\s\S]*?)\)/.exec(g)
      const scopeHas = (rel) => Boolean(detektScope && detektScope[1].includes(`'src/main/java/zcx/datainsight/${rel}'`))
      const rootUiOk = ['ui/AppRoot.kt', 'ui/Components.kt', 'ui/Theme.kt'].every(scopeHas)
      if (!detektScope || !scopeHas('platform') || !scopeHas('ui/screens') || !rootUiOk) {
        bad.push('detekt 扫描范围不是 platform/ + ui/screens + ui/ 根三件（P1.3 / D16 扩面）')
      }
      /* S10：Android Lint 与 detekt 同一条 gradle 调用（不新增 init-script 入口点）。
       * 现取读数 0 errors / 9 warnings ⇒ abortOnError 仍有意义；警告清单在 s5-maintenance 文档。 */
      if (!gate.includes('detekt :app:lintDebug --no-daemon -q')) {
        bad.push('di-gate 的 detekt 那一步不再带 :app:lintDebug（"没有 Android Lint"又藏回静态绿后面）')
      }
      if (!gate.includes('if errorlevel 1 ( echo DETEKT FAILED & exit /b 1 )')) {
        bad.push('detekt/lint 那一步失败不再拦停')
      }
      /* S7 批现取教训：S5 批写"新增件 0 债"却没真跑 detekt，实跑红 7 项，其中 5 项是缺末尾换行。
       * 这一类是纯文本属性、离线可判 ⇒ 钉在这里，不必等 gradle 那一趟才发现。
       * 其余 detekt 规则（复杂度/jump 等）仍由 di-gate 第 3 步真跑把关，本件不冒充覆盖它们。 */
      const plat = ctx.sourceFiles.filter((p) => /[\\/]platform[\\/].*\.kt$/.test(p))
      if (plat.length === 0) bad.push('platform/ 契约层一个 .kt 都没扫到：覆盖面为空不等于零债')
      /* 2026-12-03：AGP 9/R8 全模式下 ML Kit vision-common 的解码器注册表运行期取到 null
       * （InputImage.fromFilePath → zzmj.<init> → Object.getClass() NPE）。整族 keep 是包的运行时契约。 */
      const pro = ctx.read('app/proguard-rules.pro')
      if (!pro.includes('-keep class com.google.mlkit.** { *; }')
        || !pro.includes('-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }')) {
        bad.push('ML Kit keep 规则缺失：R8 全模式下 OCR 会在 InputImage.fromFilePath 处 NPE（D-140）')
      }
      let noEol = 0
      for (const p of plat) {
        const raw = ctx.readFile(p)
        if (!raw.endsWith('\n')) {
          noEol += 1
          bad.push(`${relative(ctx.android, p)} 不以换行收口（detekt NewLineAtEndOfFile 会红）`)
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`maxIssues 0 + scope = platform/ + ui/screens；契约层 ${plat.length} 件逐件以换行收口（缺末尾换行 ${noEol} 件）；Android Lint 随同一条门禁调用跑`]
          : bad,
      }
    },
  },
  {
    id: 'no-webview',
    title: '客户端里不许再有 WebView（D3-D-032 决策 3：WebView 控制台不再进 APK）',
    run: (ctx) => {
      const hits = []
      for (const f of ctx.sourceFiles) {
        // 只看**代码**，不看注释：MainActivity 里那句「不再有 WebView 壳」是注释，
        // 它恰恰说明这条判据在起作用。拿注释当命中＝判据自己打自己。
        const code = stripComments(ctx.readFile(f))
        if (/android\.webkit/.test(code) || /\bWebView\b/.test(code) || /webView/.test(code)) {
          hits.push(relative(ctx.android, f))
        }
      }
      return {
        ok: hits.length === 0,
        detail: hits.length === 0
          ? [`${ctx.sourceFiles.length} 个 Kotlin 源文件，零 WebView 引用`]
          : [`${hits.length} 个文件仍引用 WebView：${hits.join('、')}`],
      }
    },
  },
  {
    id: 'cmd-ascii',
    title: '.cmd 闸门脚本必须纯 ASCII（D5-T-036/T-037：GBK 代码页会吃掉后面的 ASCII）',
    run: (ctx) => {
      const bad = []
      for (const f of ['di-gate.cmd']) {
        const buf = ctx.readBuffer(join(ctx.android, f))
        const nonAscii = buf.filter((b) => b > 0x7f)
        if (nonAscii.length > 0) bad.push(`${f} 含 ${nonAscii.length} 个非 ASCII 字节`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['di-gate.cmd 全 ASCII'] : bad,
      }
    },
  },
  {
    id: 'artifacts',
    title: '产物与随包资产不入库',
    run: (ctx) => {
      const rootIgnore = ctx.readFile(join(ctx.repo, '.gitignore'))
      const androidIgnore = ctx.readFile(join(ctx.android, '.gitignore'))
      const bad = []
      /* 只认**生效的规则行**。整份文件 includes 的话，注释里那句"它的 sidecar
       * （<apk 名>.build-info.json）住在 artifacts/ 里"也算命中——把规则删掉而注释留着照样绿，
       * 判据就红在它要防的那件事上（这条是变异自证逼出来的，见「删掉随包 build-info 的忽略行」）。 */
      const rules = (text) => text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
      const rootRules = rules(rootIgnore)
      const androidRules = rules(androidIgnore)
      if (!rootRules.some((l) => /DataInsight-\*\.apk/.test(l))) bad.push('根 .gitignore 没忽略 DataInsight-*.apk')
      /* 批 CU：app.zip / node.zip / payload-version.txt 三样资产退役，忽略规则同批摘，
       * 这里的名单跟着缩到两件——留着已不存在的规则会让这条判据量一份空名单。 */
      for (const asset of ['DataInsight.capability.json',
        // EX-12：随包的只读构建证据也是生成物，漏了它就会把 build-info.json 提交进仓库
        'build-info.json']) {
        if (!androidRules.some((l) => l === asset || l.endsWith(`/${asset}`))) {
          bad.push(`android/.gitignore 没有忽略 ${asset} 的生效规则行`)
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['APK 产物与 2 个随包资产均在忽略名单的生效规则行内'] : bad,
      }
    },
  },
  {
    id: 'payload-hook',
    title: '随包资产必须被构建强制检查（缺资产不许出包）',
    run: (ctx) => {
      const g = ctx.read('app/build.gradle')
      const bad = []
      if (!/tasks\.register\('checkPayloadAssets'\)/.test(g)) bad.push('没有 checkPayloadAssets 任务')
      if (!/preBuild'\)\.configure\s*\{\s*dependsOn\('checkPayloadAssets'\)/.test(g)) {
        bad.push('checkPayloadAssets 没挂到 preBuild（缺资产也能出包）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['preBuild → checkPayloadAssets 已在位'] : bad,
      }
    },
  },
  {
    id: 'report-scroll',
    title: '报告正文不被内嵌滚动包住（嵌套滚动吞掉页面滑动，提示词与追问卡滑不到）',
    run: (ctx) => {
      // 只看代码不看注释：「不内嵌滚动」的说明文字里本来就会写 verticalScroll。
      const src = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      /* 切片只取**正文本体**：标题 → 调用轨迹入口。起初切到「查看交给智能体的提示词」，
       * 但这两者之间还住着「口径与依据」——那是一块 heightIn(300dp) 的**有界**滚动盒，
       * 展开后本就该在盒内滚（与提示词盒同一形态，D3-D-049 有意为之）。
       * 拿整段判 verticalScroll，等于把设计好的盒子判成缺陷（判据自己打自己）。
       * 真正要守的是 ReportBody 自己不套滚动层：手指在正文上滑要带动整页。 */
      const a = src.indexOf('"报告正文"')
      const b = src.indexOf('ReportTrace(report)')
      if (a < 0 || b < 0 || b < a) {
        // 锚点找不到时**判红**，不许空转：否则把这段界面删了也照样绿（D5-T-043 同族）。
        return { ok: false, detail: ['锚点缺失：找不到「报告正文」→「调用轨迹」这一段'] }
      }
      const seg = src.slice(a, b)
      const bad = []
      if (!seg.includes('ReportBody(')) bad.push('正文区里没有 ReportBody 调用（切片锚点漂了）')
      if (/verticalScroll/.test(seg)) {
        bad.push('报告正文被套进了内嵌滚动：手指在正文上滑只会滚正文、页面不动（模拟器实测过）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['报告正文直接长在页面 LazyColumn 里：提示词入口与追问卡随页面滚动可达']
          : bad,
      }
    },
  },
  {
    id: 'report-shape',
    title: '报告卡的形状：质量三态与图在正文之前，复制/分享同源 Markdown',
    run: (ctx) => {
      const src = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt')) + stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const body = src.indexOf('"报告正文"')
      const quality = src.indexOf('"质量维度"')
      const chart = src.indexOf('"图表"')
      const bad = []
      /* 顺序判据只能静态判（正文可能几屏长，设备侧一帧装不下三段，y 比分不了）。
       * 锚点缺失一律判红：把这一段删掉也照样绿，就是没有牙。 */
      if (body < 0) bad.push('找不到「报告正文」锚点（判据不许空转）')
      if (quality < 0 || (body >= 0 && quality > body)) bad.push('质量维度没有排在报告正文之前')
      if (chart < 0 || (body >= 0 && chart > body)) bad.push('图表没有排在报告正文之前')
      if (!src.includes('未检查 = 这轮没有证据')) bad.push('「未检查 ≠ 通过」这句话被删了（三态口径会在界面上失真）')
      if (!src.includes('ChartView(chart.series)')) bad.push('报告卡没有把图交给 ChartView（图数据没人画）')
      if (!src.includes('过程与口径') || !src.includes('supplementaryOpen')) bad.push('过程与口径没有默认折叠：最终响应会夹带非正文内容')
      const exportHits = (src.match(/ReportExport\.markdown\(report\)/g) ?? []).length
      if (exportHits < 2) bad.push(`复制与分享应共用 ReportExport.markdown（只找到 ${exportHits} 处）`)
      if (!src.includes('shareMarkdown(context, report.headline')) bad.push('分享没有把标题与 Markdown 交给系统分享面板')
      const sanitizer = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ReportResponseSanitizer.kt'))
      const analysis = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt'))
      const sanitizerTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/ReportResponseSanitizerTest.kt'))
      const deviceCheck = stripComments(ctx.read('device-check.mjs'))
      if (!deviceCheck.includes("findNodes(xml, '收起过程与口径', { exact: true }).length") || !deviceCheck.includes('for (let i = 0; i < 6; i++)')) {
        bad.push('过程与口径展开后没有等待真实展开态：设定与质量卡会在 Recompose 前被误读')
      }
      if (!sanitizer.includes('requireReportShape: Boolean = false') || !sanitizer.includes('reasoningPreamble.containsMatchIn')) {
        bad.push('报告出口没有裸推理前导识别：模型思考会再次进入正文')
      }
      if (!sanitizer.includes('embeddedReasoning.containsMatchIn(body)')) {
        bad.push('报告出口没有正文中段续写推理识别：过程性插话会再次进入正文')
      }
      if (!sanitizer.includes('fun sanitizeFollowup') || !sanitizer.includes('followupReasoning.containsMatchIn(cleaned.body)')) {
        bad.push('追问出口没有过程稿识别：模型思考会再次成为回答正文')
      }
      if (!analysis.includes('val cleaned = ReportResponseSanitizer.sanitize(run.view.body.markdown, requireReportShape = true)\n        if (!cleaned.isValid) {') ||
          !analysis.includes('model-invalid-report')) {
        bad.push('无效模型稿没有回落确定性正文并保留原稿')
      }
      if (!analysis.includes('sanitizeFollowup(modelled.content)') || !analysis.includes('factFollowup(dataset, request, evidence, modelled.content)')) {
        bad.push('模型追问过程稿没有回落事实账本并保留原稿')
      }
      if (!sanitizerTest.includes('bare reasoning without report structure is invalid and retained') ||
          !sanitizerTest.includes('embedded continuation reasoning invalidates report and is retained') ||
          !sanitizerTest.includes('followup reasoning draft is invalid and retained')) {
        bad.push('缺少裸推理、正文中段续写推理或追问过程稿的拒绝样本')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['质量/图在正文之前；未检查单独说明；复制与分享同源 Markdown']
          : bad,
      }
    },
  },
  {
    id: 'report-archive',
    title: '报告历史：自动归档、20 份只提醒不裁剪、删除走纯层，第 7 步样本各有落点',
    run: (ctx) => {
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      /* 批 UI-CHAT-1：工作台搬进「分析」页后，入口在 DatasetsScreen、弹窗仍在 AnalysisScreen。 */
      const abilities = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AnalysisScreen.kt'))
        + stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const archive = ctx.read('app/src/main/java/zcx/datainsight/platform/ReportArchive.kt')
      const bad = []
      if (!/const val WarningThreshold = 20/.test(archive)) bad.push('历史提醒阈值不是 20（20 份只提醒，不是裁剪上限）')
      if (/\.take\(|MaxEntries\s*=/.test(archive) || /remember\([^)]*max\s*=/.test(archive)) {
        bad.push('报告历史又出现硬裁剪（.take(...) / MaxEntries / remember(max=)）')
      }
      if (!/fun markdown\(report: AgentReport\)/.test(archive)) bad.push('报告导出 Markdown 的实现不在了')
      /* P2.6：发布序列搬进 ReportPublisher；归档点恰好 1 处（publisher 里的 remember(report)），
       * 且必须由 ViewModel 接到 rememberReport。仍然数次数而不是认"出现过"：
       * 长出第二处就是两条路各自归档，少了就是跑完不进历史。 */
      const publisher = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt'))
      const archives = (publisher.match(/remember\(report\)/g) || []).length
      const archiveWiring = /remember = \{ report -> (?:this|vm)\.rememberReport\(report\) \}/.test(vm)
      if (archives !== 1 || !archiveWiring) {
        bad.push(`每轮成功自动归档应恰好 1 处（ReportPublisher + rememberReport 接线），现读 ${archives} 处${archiveWiring ? '' : '、接线缺失'}：0＝跑完不进历史，2＝同一轮被归档两次`)
      }
      if (!abilities.includes('报告历史（')) bad.push('工作台没有报告历史入口（归档了也翻不到）')
      if (!abilities.includes('ReportArchive.WarningThreshold') || !abilities.includes('不自动删除')) {
        bad.push('报告历史对话框没有 20 份提醒（达到阈值仍要只提醒、不自动删）')
      }
      if (!root.includes('onDeleteHistory = viewModel::deleteArchivedReport')) bad.push('单条删除没接线')
      if (!root.includes('onClearHistory = viewModel::clearReportHistory')) bad.push('清空历史没接线')
      if (!existsSync(join(ctx.android, 'app/src/main/java/zcx/datainsight/platform/TextCodec.kt'))) {
        bad.push('TextCodec 不在了（历史/角色的存储编码层）')
      }
      /* EX-11 第 7 步：归档不能只有"接线在不在"这一层证据——用户看得见的那几段走一趟盘
       * 不许变形，而且这件事得钉在 JVM 样本上（产品语义各有离线行为测试，结构 probe 只是补充）。
       * 名单来自卡片点名的七类样本，分母就是这份名单本身（不是抄一个"该有 18 条"的静态数字 C-004）；
       * 每一类既认**测试名**也认**那条独有的断言形状**：只删断言不改测试名的变异也要红。
       * 注释里的锚点不算数，所以这几侧一律读剥注释后的源码。 */
      const pure = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ReportArchive.kt'))
      const sample = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/ReportArchiveTest.kt'))
      const families = [
        ['非空正文轨迹', '`非空正文逐行进归档'],
        ['正文与辅助信息分离', '`正文导出只含正文，辅助信息单独保留`'],
        ['提示词诊断归档可恢复', '`提示词与诊断不进入正文但归档可恢复`'],
        ['非空正文轨迹（逐字节比）', 'assertArrayEquals(body.toByteArray()'],
        ['正文缺失回落全文', '`正文缺失时回落全文'],
        ['缺数据整段不出现', '`缺数据那几段整段不出现'],
        ['质量三态进归档', '- 时效性：未检查'],
        ['图表点进归档', '- 各门店销售额：东城店 2400 / 西城店 5400 / 南城店 600'],
        ['中文换行转义不串行', '`中文全角竖线与字面反斜杠都不被当成转义'],
        ['20 份提醒阈值（纯层）', '`超过提醒阈值仍全部保留且新的在前`'],
        ['20→21 全部保留（写入侧）', '`第 21 份进来全部保留且第 1 份仍在'],
        ['20→21 全部读回（读回侧）', '`盘上多出一行全部读回'],
        ['删除只带走那一条', '`删一条只带走那一条'],
        ['复制/归档原文 · 分享脱敏', '`复制与归档是原文那一份，分享是脱敏后的那一份'],
        ['同 id 覆盖 / 新的在前', '`同 id 覆盖且新的在前'],
      ]
      for (const [what, anchor] of families) {
        if (!sample.includes(anchor)) bad.push(`第 7 步样本「${what}」在归档测试里找不到了（这条是判据的唯一落点，删了就没人问）`)
      }
      const tests = (sample.match(/@Test/g) ?? []).length
      if (tests < families.length) {
        bad.push(`归档测试只剩 ${tests} 条，少于样本名单点名的 ${families.length} 类（名单才是分母）`)
      }
      // 删除语义住在纯层：VM 里重新手写一遍 filter，JVM 样本就管不到产品实际走的那条路了
      if (!pure.includes('fun forget(')) bad.push('删除归档条目的语义不在纯层（只留在 Android 外壳里，离线样本问不到）')
      if (!vm.includes('ReportArchive.forget(')) bad.push('单条删除没走纯层 forget（界面自己 filter ⇒ 样本绿而产品没测）')
      if (vm.includes('reportHistory.filter { it.id != id }')) bad.push('VM 里又手写了一遍按 id 删（纯层那份成了摆设）')
      // 导出侧的三个形状：正文不空、缺数据不摆空标题、落盘读回同源
      if (!pure.includes('report.reportBody.ifBlank { report.report }')) bad.push('正文缺失不再回落全文（旧引擎那份会归档成空正文）')
      for (const guard of ['highlights.isEmpty()', 'quality.isEmpty()', 'charts.isEmpty()']) {
        // 整串转义（不是只转点）：括号在正则里是捕获组，漏转会让尺子自己走形——
        // 第一次跑就是这把尺子把三条真在的守卫判成"没了"。
        const re = guard.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        if (!new RegExp(`if \\(${re}\\) return`).test(pure)) {
          bad.push(`「${guard}」的整段省略没了（没数据也要摆一个空标题发出去）`)
        }
      }
      if (!pure.includes('markdown = ReportExport.markdown(report)') || !pure.includes('auxiliary = ReportExport.auxiliary(report)')) {
        bad.push('归档没有同时保存正文与折叠辅助信息（历史与分享分成两套字节或诊断丢失）')
      }
      if (!pure.includes('return report.reportBody.ifBlank { report.report }')) bad.push('复制/分享/导出又带回正文之外的内容')
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`自动归档 + 上限 20 + 历史入口 + 删除/清空接线齐备 · 第 7 步 ${families.length} 类样本各有落点 · 删除语义在纯层 · 缺数据整段不出现`]
          : bad,
      }
    },
  },
  {
    id: 'role-confirm',
    title: '列角色设定已从分析界面移除；底层兼容数据仍保留且不暴露给用户',
    run: (ctx) => {
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt'))
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      const module = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const chat = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      const run = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/RunIdentity.kt'))
      const bad = []
      if (!/fun (?:AppViewModel\.)?selectRole\(role: String, column: String\)/.test(vm)) bad.push('底层兼容 selectRole 不在')
      if (!vm.includes('roleChoices = snapshot.roleChoices')) bad.push('旧快照兼容链断了')
      if (!/for \(\(role, column\) in roleChoices\)[^\n]*out\[role\] = column/.test(run)) bad.push('旧参数兼容链断了')
      if (module.includes('RoleConfirm') || module.includes('RoleSpecs')) bad.push('列角色 UI 组件又回来了')
      if (root.includes('onSelectRole') || chat.includes('onSelectRole')) bad.push('列角色回调又接回界面')
      if (chat.includes('列角色：') || chat.includes('列角色改为')) bad.push('分析界面仍出现列角色文案')
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['分析界面无列角色设定/文案 · 底层旧数据兼容链保留'] : bad,
      }
    },
  },
  {
    id: 'role-memory-maintenance',
    title: 'A8 / P3.1：列角色记忆写入先判增/删/改/拒，决策留痕；检索只交画像里存在的列，提示行过 2.4 脱敏',
    run: (ctx) => {
      const pure = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/RoleMemoryMaintenance.kt'))
      const sel = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt'))
      const ui = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      const bad = []
      if (!/fun decide\(/.test(pure) || !/fun decideAndApply\(/.test(pure)) bad.push('记忆维护缺 decide/decideAndApply：写入又回到直接覆盖')
      if (!/val decision = decide\(memory, datasetId, role, column, columns\)/.test(pure)) bad.push('decideAndApply 不先判增/删/改：合并决策没有出处')
      if (!/fun promptLine\(/.test(pure) || !/EgressRedaction\.redact\(/.test(pure)) bad.push('检索行不再过 2.4 脱敏：将来拼提示词会把 PII 形态带出去')
      if (!/RoleMemoryMaintenance\.decideAndApply\(/.test(sel)) bad.push('selectRole 绕过维护决策：又回到直接覆盖')
      if (!/roleMemoryDecision = decision\.note/.test(sel)) bad.push('合并决策没有留痕：兼容链路断了')
      if (/记忆：/.test(ui)) bad.push('界面又把列角色记忆决策摊给用户')
      if (!existsSync(join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/RoleMemoryMaintenanceTest.kt'))) {
        bad.push('JVM 对账件不在场：RoleMemoryMaintenanceTest')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['增/删/改/拒先判再写 · 兼容决策留痕 · 检索只留画像列 · 提示行过 2.4 脱敏 · 界面不暴露'],
      }
    },
  },
  {
    id: 'sample-import',
    title: '空态样例：一键动线（P6.2 起合并为 1 颗）接线在场，样例够演示（判据只认接线，不认文案）',
    run: (ctx) => {
      const datasets = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const bad = []
      /* 文案换过一次就红过一次（D11 F15：「导入一份样例数据」→「导入样例并立即分析」，探针
       * 一直红着，而它说的是同一件事）。这一条从此**不碰文案**：只认"空态里有两条分流的入口、
       * 各自接到各自的方法上"。措辞归 ui-anchors 那张表管（表对不上 Kotlin 时红的是表那条）。
       * 断言强度没降：两条接线都要在，且不许是同一条。 */
      const empty = /state\.datasets\.isEmpty\(\) -> item \{([\s\S]*?)\n {8}\}/.exec(datasets)
      if (!empty) bad.push('数据集页没有「库里为空」的分支（新用户进来就是一张空白页）')
      else {
        if (!/Button\(\s*\n?\s*onClick = actions.onSampleAnalyze/.test(empty[1])) {
          bad.push('空态没有"一键导入并分析"那颗按钮的接线（改文案可以，把接线拆了不行）')
        }
        if (/onImportSample|只导入样例/.test(empty[1])) {
          bad.push('空态仍有第二个样例入口：P6.2 已收敛为「导入样例并立即分析」一颗')
        }
        if ((empty[1].match(/actions\.onSampleAnalyze/g) || []).length !== 1) {
          bad.push('空态一键动线应恰好 1 处接线')
        }
      }
      if (!/onSampleAnalyze = viewModel::importSampleAndAnalyze/.test(root)) bad.push('「用户开始导入分析」的接线不在了')
      if (!/onImportSample = \{[\s\S]*?importSampleAndAnalyze\(\)/.test(root)) {
        bad.push('引导页样例入口没有复用 importSampleAndAnalyze（应一次点击导入并自动分析）')
      }
      if (/importSampleDataset\b/.test(root + vm)) {
        bad.push('旧的只导入样例入口 importSampleDataset 又回来了：引导页与空态必须共用同一动线')
      }
      if (!/fun (?:AppViewModel\.)?importSampleAndAnalyze\(\)/.test(vm)) bad.push('importSampleAndAnalyze 不在了（一键那条的落点）')
      const sample = /(?:SAMPLE_CSV = |CSV = )"""([\s\S]*?)"""/.exec(vm)
      if (!sample || sample[1].trim().split(/\r?\n/).length < 6) {
        bad.push('样例数据不足 6 行（空态演示没有意义）')
      }
      if (!/host\.runImport\([\s\S]{0,120}?AppViewModel\.SAMPLE_NAME,[\s\S]{0,80}?AppViewModel\.SAMPLE_CSV/.test(vm)) bad.push('一键动线导入的不再是那份样例表')
      if (!/onboarding[\s\S]*?导入样例数据/.test(stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/OnboardingScreen.kt'))) &&
          !/导入样例数据/.test(stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/OnboardingScreen.kt')))) {
        bad.push('引导页样例入口文案不见了')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['空态一键动线恰好 1 颗 + 引导页复用同一动线 + 12 行演示数据（本条不含任何文案锚点）']
          : bad,
      }
    },
  },
  {
    id: 'first-run-ux',
    title: '首启体验（2026-12-29）：引导样例复用一键动线、主按钮导航统一、聊天首屏常驻开始、统计格式一致',
    run: (ctx) => {
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      const onboarding = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/OnboardingScreen.kt'))
      const chat = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      const agentUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const settings = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt'))
      const dsCtl = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt'))
      const overview = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/OverviewScreen.kt'))
      const dsSections = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt'))
      const metrics = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/dataset/DatasetMetrics.kt'))
      const agents = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/InProcessAgents.kt'))
      const reports = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessReports.kt'))
      const dc = stripComments(ctx.read('device-check.mjs'))
      const bad = []
      if (!/onOpenAnalyze = \{ navigateToTab\(nav, "datasets"\) \}/.test(root)) {
        bad.push('概览主按钮没有走 navigateToTab("datasets")：首启主路径与底部导航用两套栈，概览标签会回不去')
      }
      if (!/onOpenSettings = \{ navigateToTab\(nav, "settings"\) \}/.test(root)) {
        bad.push('概览的「打开设置与诊断」没有走 navigateToTab("settings")')
      }
      if (!/onImportSample = \{[\s\S]*?importSampleAndAnalyze\(\)/.test(root)) {
        bad.push('引导页样例入口没有调用 importSampleAndAnalyze（只导入不会自动出报告）')
      }
      if (!/val startDestination = remember \{ if \(state\.onboardingCompleted\) "home" else "onboarding" \}/.test(root) || !/startDestination = startDestination,/.test(root)) {
        bad.push('NavHost 起始目的地又随 onboardingCompleted 动态切换：引导完成后的目标页会被图重建重置')
      }
      if (!/popUpTo\("home"\) \{ saveState = true \}/.test(root)) {
        bad.push('一级 tab 导航没用固定 home 作为 popUpTo 锚点（起始页仍可能是 onboarding，栈状态会漂）')
      }
      const vmSource = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt'))
      if (!/onboardingCompleted = prefs\.getBoolean\(KEY_ONBOARDING, false\)/.test(vmSource)) {
        bad.push('stateFlow 初始值未同步读 onboarding.completed：固定起始目的地后冷启会把已完成引导的用户送回欢迎页')
      }
      if (/importSampleDataset\b/.test(root + dsCtl)) {
        bad.push('旧的只导入样例入口又回来了：引导页/空态必须共用同一动线')
      }
      if (onboarding.includes('6 行 4 列')) bad.push('引导页仍写死的错误样例规格「6 行 4 列」（实际 12 条 × 5 列）')
      if (!onboarding.includes('自动生成第一份分析报告')) bad.push('引导页样例说明没有说清会导入并自动生成报告')
      if (onboarding.includes('不联网。') && !onboarding.includes('配置远端模型时')) {
        bad.push('引导页仍把「不联网」写成绝对承诺（配置远端模型后会外发）')
      }
      if (!/val settingsOpenState = rememberSaveable\(dataset\.datasetId, report\?\.generatedAt\) \{ mutableStateOf\(false\) \}/.test(chat)) {
        bad.push('聊天页高级设定仍默认展开：首屏会再次被下拉淹没')
      }
      if (!/ChatModelAndRun\([\s\S]*?Text\("分析设定"/.test(chat)) {
        bad.push('聊天页模型/开始分析不在「分析设定」之前常驻：首屏看不到主操作')
      }
      if (agentUi.includes('未声明自带工具')) bad.push('智能体声明仍把「未声明自带工具」露在首屏（应改为本机执行的用户语言）')
      if (!/name = "本机分析（进程内）"/.test(agents) || !/AGENT_NAME = "本机分析（进程内）"/.test(reports)) {
        bad.push('本机执行体仍叫「AI 生成（进程内）」或两处名字不一致')
      }
      if (!/effectiveTableTotal\(datasets\)/.test(overview) || !/effectiveTableTotal\(datasets\)/.test(dsSections)) {
        bad.push('概览/分析概况未共用 effectiveTableTotal：卡片 1 张、汇总 0 张的冲突可能复发')
      }
      if (!/fun effectiveTableCount\(/.test(metrics)) bad.push('DatasetMetricsWording 缺 effectiveTableCount 纯层口径')
      if (!/tableMetrics = DatasetMetrics\(tableCount = 1\)/.test(dsCtl) || !/metrics = DatasetMetrics\(tableCount = 1\)/.test(dsCtl)) {
        bad.push('样例/粘贴表格导入没有再写实 tableCount=1')
      }
      if (!/ImportWording\.table\([\s\S]{0,80}?decision\.table\.copy\(format = displayFormat\)[\s\S]{0,80}?tableMetrics/.test(dsCtl)) {
        bad.push('导入回执仍可能用临时 .txt 伪格式而不是存储格式')
      }
      if (!/if \(usableModels == 0\) \{[\s\S]*?NoteBanner\(/.test(settings)) {
        bad.push('模型接入页空态没有给出「不接入也能出报告 + 推荐先选服务商 API」的引导')
      }
      if (!/item \{ ModelsEntryCard\(actions\) \}\s*\n\s*item \{ StorageCard\(state\) \}/.test(settings)) {
        bad.push('设置页单列未把模型与接入放在首屏第一张卡')
      }
      if (settings.includes('PBKDF2-HMAC-SHA256')) bad.push('设置页备份卡又把密码学参数直接摊在用户面前')
      if (!dc.includes("skipGroup('首启引导走查（本机已过引导，本轮未清数据）'")) {
        bad.push('D-120 在无引导页时仍直接记通过（首启假绿）')
      }
      if (!existsSync(join(ctx.android, 'emulator/first-run-check.mjs'))) {
        bad.push('首启清数据回归脚本 emulator/first-run-check.mjs 不在场')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          '导航统一走 navigateToTab · 引导页样例复用一键动线 · 聊天首屏常驻模型/开始 · 统计格式同口径 · 执行体如实 · 首启回归脚本独立',
        ],
      }
    },
  },
  {
    id: 'sample-flow',
    title: '样例一键动线（EX-03）：完成事件不回指导入，一次点击只有一轮导入/一次分析/一跳导航',
    run: (ctx) => {
      const ds = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const flow = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/SampleFlow.kt'))
      const test = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/SampleFlowTest.kt'))
      const viewModelTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/SampleImportFlowTest.kt'))
      const bad = []
      /* ① 完成事件那一块：只许问"这一跳该不该发生"，绝不再指向"开始导入"。
       * D11 F03 的形状就是这个 effect 调了 onSampleAnalyze（= viewModel::importSampleAndAnalyze），
       * 于是"导入成功 ⇒ 置位 ⇒ 又发起一次导入"。锚点取调用点形状，不取文案（卡片禁止用改文案凑绿）。 */
      const effect = /LaunchedEffect\(state\.sampleImportSucceeded\) \{([\s\S]*?)\n {4}\}/.exec(ds)
      if (!effect) bad.push('数据集页没有「导入完成」的 LaunchedEffect（跳页没人做了，一键动线断在半路）')
      else {
        if (/onSampleAnalyze\s*\(/.test(effect[1])) {
          bad.push('完成事件又指回「开始导入」回调 ⇒ 一次点击会二次导入、二次开跑（D11 F03 回来了）')
        }
        if (!/onSampleImported\s*\(\)/.test(effect[1])) bad.push('完成事件没有独立消费者：既不跳页也不清标记，同一次交接会被反复触发')
      }
      /* ② 两个回调必须在 AppRoot 分手：一个给按钮，一个给跳页。 */
      if (!/onSampleAnalyze = viewModel::importSampleAndAnalyze/.test(root)) bad.push('「用户开始导入分析」的接线不在了')
      const nav = /onSampleImported = \{([\s\S]*?)\n {20}\}/.exec(root)
      if (!nav) bad.push('AppRoot 没有独立的「完成 → 导航」处理（EX-03 第 3 步要求它在路由这一侧）')
      else {
        /* 批 UI-CHAT-1（2026-11-16）：报告的落点从"概览"变成"分析页的聊天窗口"，
         * 于是"完成 → 跳页"改成"完成 → 就地打开这条记录的聊天"。
         * 判据的意图一字未动：完成之后用户**必须看得见自己点出来的报告**
         * （停在列表上，报告就藏在聊天窗口里没人打开）。 */
        if (!/chatTarget(State\.value)? = state\.selectedDatasetId/.test(ds)) {
          bad.push('完成处理后没把用户带进这条记录的聊天：报告落在聊天窗口里，停在列表就看不见')
        }
        if (/importSampleAndAnalyze/.test(nav[1])) bad.push('完成导航处理里又去发起导入')
        if (!/consumeSampleImport\(\)/.test(nav[1])) bad.push('导航前没问协调器"这一跳该不该给"（跳几次退回谁都能调一次）')
      }
      /* ③ ViewModel 必须照协调器的裁决办事：放行才导入，Ignore 一条状态都不改。 */
      if (!/SampleFlowCoordinator \{ stateFlow\.value\.agents \}/.test(vm)) {
        bad.push('ViewModel 不再把「当前档案清单」交给协调器 ⇒ 挑档案不看现场清单，锁与代号退回界面手感')
      }
      const tap = /fun (?:AppViewModel\.)?importSampleAndAnalyze\(\) \{([\s\S]*?)\n\}/.exec(vm)
      if (!tap) bad.push('找不到 importSampleAndAnalyze 的函数体')
      else {
        // 点击必须先**问**协调器要不要放行；自己造一个 StartImport 等于把锁变成摆设（变异自证打的就是这条）。
        if (!/=\s*sampleFlow\.userTapped\(\)/.test(tap[1])) bad.push('点击不再向协调器要放行（阶段锁形同虚设：谁点都直接发起一轮导入）')
        if (!/is SampleStep\.StartImport -> runSampleImport\(step\.generation\)/.test(tap[1])) {
          bad.push('点击不再"只有协调器放行才发起导入"（顺手再导一次没被堵住）')
        }
        if (/sampleImporting\) return/.test(tap[1])) bad.push('防重入退回"看 UI 标志"：那是给眼睛看的，不是锁（快速双击/重组拦不住）')
      }
      const consume = /fun (?:AppViewModel\.)?consumeSampleImport\(\): Boolean \{([\s\S]*?)\n\}/.exec(vm)
      if (!consume) bad.push('consumeSampleImport 不再返回"该不该跳页"（一次交接只给一次这条无人执行）')
      else if (!/step is SampleStep\.NavigateOnce/.test(consume[1])) bad.push('跳页不再由一次性交接的裁决决定')
      /* ④ 判据层必须还是那把零 Android 的尺子，且挑档案只看声明、不认名字。 */
      if (/^\s*import (?:android|androidx)\./m.test(flow)) bad.push('SampleFlow 引入 Android 类 ⇒ 这一层又只能在真机上跑一次')
      if (!flow.includes('it.canReport')) bad.push('挑档案不再看"声明里有没有报告能力"')
      if (!/fun userTapped|fun importReturned|fun handoffConsumed/.test(flow)) bad.push('阶段锁/轮代号/一次性交接三条判据不在同一层（三处各写一半就没人对总数负责）')
      if (/data_analyst/.test(flow) || /data_analyst/.test(vm)) bad.push('档案 id 被写死：EX-03 第 4 步要求按目录声明选，不按名字猜')
      /* ⑤ 测试面必须**数次数**：一次点击到底是 1 次还是 2 次，只有计数能回答。 */
      for (const c of ['imports', 'analyses', 'navigations']) {
        if (!test.includes(c)) bad.push(`样例测试里少了「${c}」计数（不看次数就看不出重复导入/重复开跑/重复跳页）`)
      }
      if (!/completeWithOldWiring/.test(test)) bad.push('缺陷形状（完成事件回指导入）没留在测试里：以后有人改回去不会红')
      /* ⑦ D-109：导入回执必须先取沙箱完整清单快照，再写入状态并开分析。
       * datasets 是筛选视图，不能拿它当全量清单；异步刷新也可能被并发搜索顶掉或失败。 */
      const sampleRun = /fun (?:AppViewModel\.)?runSampleImport\(generation: Int\) \{([\s\S]*?)\n\}/.exec(vm)
      if (!sampleRun) bad.push('找不到 runSampleImport 的函数体：样例导入顺序没人核')
      else {
        const listAt = sampleRun[1].indexOf('val listing = sandbox.list()')
        const mergeAt = sampleRun[1].indexOf('datasets = imported.second')
        const runAt = sampleRun[1].indexOf('runAgentAnalysis()')
        if (listAt < 0) bad.push('样例导入没取沙箱完整清单：筛选态会丢查询未命中的原数据集')
        else if (mergeAt < 0) bad.push('样例导入没把完整清单快照写入状态：异步刷新失败时列表会缺项')
        else if (runAt < 0 || runAt < mergeAt) bad.push('样例导入在完整清单入状态前就开分析：D-109 的竞态顺序回来了')
      }
      if (!viewModelTest.includes('vm.importSampleAndAnalyze()') ||
          !viewModelTest.includes('assertNull("一键样例不该在清单刷新前开跑')) {
        bad.push('真实 AppViewModel 样例回归不在场：只测 Coordinator 会漏掉清单刷新与开分析的调用顺序')
      }
      /* ⑥ 失败横幅必须**可见且可认**：文案与回归脚本同源，否则一次明确的"没走完"会被
       * 等成 90s 超时，红得说不出原因（D5-T-098 同族：证据通道自己哑掉）。
       * EX-11 第 2 步把这件事拆成两半：文案对不对，归 ui-anchors 表逐条对 Kotlin（红的是那条，
       * 说明写"改表这一行"）；这里只验**接线**——回归脚本必须从表里取锚点，不许自己抄一份。 */
      const banner = /message = "(样例[^"']*)：\$\{state\.sampleImportError\}"/.exec(ds)
      if (!banner) bad.push('样例动线的错误横幅不在了：失败必须可见（留在原页也要把原因说出来）')
      else {
        const dc = ctx.read('device-check.mjs')
        if (!/failureAnchors\(\)/.test(dc)) {
          bad.push('回归脚本的提前退出锚点不再取自 ui-anchors 表：自己抄的那一份会随文案漂，漂了不会红，只会把失败等成超时')
        }
        if (!ctx.read('ui-anchors.mjs').includes('sample-fail-banner')) bad.push('ui-anchors 表里没有「样例动线失败横幅」这一项：横幅从此没人盯')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['完成事件只跳页 + 两个回调在路由侧分手 + 锁与代号住在零 Android 层 + 三类动作各有计数']
          : bad,
      }
    },
  },
  {
    id: 'ui-anchors',
    title: '界面文案锚点表（EX-11 第 2 步）：脚本要认的每条文案都还咬得住当前 Kotlin',
    run: async (ctx) => {
      const A = await import(pathToFileURL(join(ctx.android, 'ui-anchors.mjs')).href)
      const bad = A.missingAnchors((rel) => ctx.read(rel))
      const dc = ctx.read('device-check.mjs')
      const table = ctx.read('ui-anchors.mjs')
      /* 进了表却没人用的锚点是死条目：产品改名时它照样红，但红完没人需要改它——
       * 表就成了摆设，下次有人图快又去脚本里抄一份。 */
      for (const a of A.UI_ANCHORS) {
        if (!dc.includes(`'${a.key}'`) && !new RegExp(`anchorText\\('${a.key}'\\)`).test(table)) {
          bad.push(`锚点「${a.key}」在表里，但 device-check 与表自己都没用它`)
        }
      }
      /* 屏幕上找按钮的地方不许再直接写产品文案：写了就绕过表，漂移只会表现为"找不到"。 */
      const handCopied = /findNodes\([^)]*'(本机还没有数据集|导入样例并立即分析)'/.exec(dc)
      if (handCopied) bad.push(`回归脚本里又出现手抄的界面文案：${handCopied[0].slice(0, 40)}——请改走 anchorText()`)
      /* 表自己也得能用：recognizer 生成不出正则就是哑的。 */
      try {
        if (!A.failureAnchors().length) bad.push('failureAnchors() 返回空表：提前退出从此不认识任何失败')
        A.anchorRegex('report-call-steps')
      } catch (e) {
        bad.push(`锚点表自查询失败：${e.message}`)
      }
      /* 批 AP：剥注释那一步自己也得被验一遍。它坏的方向是**把真代码当注释吞掉**，
       * 而表现是"产品改了措辞、台账没跟上"——红落在台账，锅其实在尺子。
       * 三条样例各钉一种坏法（样例里的 MIME 通配用拼接写，免得这段判据自己踩那对结束符：
       * 批 AP 写注释时正是原样抄了一次，`node --check` 当场红在它自己的注释上）。 */
      if (typeof A.kotlinCodeOnly !== 'function') {
        bad.push('ui-anchors 不再导出 kotlinCodeOnly：剥注释退回朴素正则，字符串里的斜杠星号会把真代码整段吞掉')
      } else {
        const STAR = '*'; const SLASH = '/';
        const mime = `${STAR}${SLASH}${STAR}`;
        const s1 = `val pick = arrayOf("${mime}")\nval btn = Text("从图片识别表格")\n`;
        if (!A.kotlinCodeOnly(s1).includes('从图片识别表格')) {
          bad.push('剥注释把"MIME 通配之后"的代码吞掉了：那条锚点会被误报成"产品改了措辞"（批 AP 实抓的那一形）')
        }
        const s2 = '/* 外层 /* 内层 */ 这句还在注释里 */\nval keep = "留着"\n';
        const c2 = A.kotlinCodeOnly(s2);
        if (c2.includes('还在注释里') || !c2.includes('留着')) {
          bad.push(`剥注释不认 Kotlin 的嵌套块注释（留下=${c2.includes('留着')}，误留注释正文=${c2.includes('还在注释里')}）：内层收尾被当成外层收尾`)
        }
        const s3 = 'val u = "https://x.test/api" // 行尾注释 https://y.test\n'
        const c3 = A.kotlinCodeOnly(s3);
        if (!c3.includes('https://x.test') || c3.includes('y.test')) {
          bad.push('剥注释对字符串与行注释的处理不对：串里的斜杠斜杠该留（它是 URL），行注释里的该走')
        }
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`${A.UI_ANCHORS.length} 条界面锚点逐条命中 Kotlin 代码串，且都被脚本经表取用`]
          : bad,
      }
    },
  },
  {
    id: 'compact-landscape',
    title: 'S2 横屏格：屏高<480dp 时历史+搜索一行、导入+正文一行（横屏首屏要见到记录）',
    run: (ctx) => {
      const ds = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const test = ctx.read('app/src/test/java/zcx/datainsight/ui/screens/DatasetsScreenCompactTest.kt')
      const bad = []
      const has = (s, n) => s.includes(n)
      for (const [ok, why] of [
        [has(ds, 'val compactHeight = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.height.toDp() < 480.dp }'), '横屏闸没了：矮屏又回到"0 条记录可见"'],
        [has(ds, 'HistoryEntryButtons('), '历史入口没有收成可复用件（两种摆放会各写一份）'],
        [has(ds, 'modifier = Modifier.weight(1.4f),') && has(ds, 'modifier = Modifier.weight(1.6f),'), '横屏那一行里历史入口与搜索不再分宽'],
        [has(ds, 'ImportTableButton('), '表格导入没有收成可复用件'],
        [has(ds, 'PasteEntryButton('), '粘贴入口没有收成可复用件'],
        [has(ds, 'Modifier.weight(1.2f)'), '横屏行里正文入口没有按权重让位（会挤掉表格导入）'],
        [has(test, 'qualifiers = "w891dp-h420dp-land"'), '横屏渲染证据不在：这一格只剩静态文字'],
        [has(test, 'compactLandscape_firstRecordVisibleWithoutScrolling'), '首屏记录可见那一条没了'],
      ]) if (!ok) bad.push(why)
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['横屏闸在位；两组入口各一件；渲染证据含"首屏记录可见"'] : bad,
      }
    },
  },
  {
    id: 'record-focus-chrome',
    title: 'S2/R6：记录页占屏时外层顶栏让位——AppRoot 条件 / 列表页对齐与收回 / VM 镜像入口各一条锁',
    run: async (ctx) => {
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      const ds = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const bad = []
      const count = (s, n) => s.split(n).length - 1
      for (const [src, need, why] of [
        [root, 'AppTopBar(meta, isSecondary, isOnboarding, route == "datasets" && state.recordPageOpen, onBack = { nav.popBackStack() })', '外层顶栏不再按"当前在记录页"让位：双顶栏那一层（约 116dp）又回来了'],
        [root, 'if (isOnboarding || recordFocus) return', 'AppTopBar 少了"引导页/记录页不摆"那一句：让位条件形同虚设'],
        [root, 'onRecordPageChange = viewModel::setRecordPageOpen', '列表页不再把"占不占屏"交给外层：条件永假，让位永远不发生'],
        [ds, 'LaunchedEffect(chatTargetState.value, textTargetState.value) {', '列表页不再在每次重组时对齐占屏状态：进程重建 / 切页后顶栏会停在上一次的态'],
        [ds, 'onRecordPageChange(chatTargetState.value != null || textTargetState.value != null)', '对齐口径不再覆盖正文记录页（只认聊天 ⇒ 正文页仍双顶栏）'],
        [ds, 'DisposableEffect(Unit) { onDispose { actions.onRecordPageChange(false) } }', '离场不收回：切到别的 tab 后外层顶栏永远不回来'],
        [vm, 'setRecordPageOpen(open: Boolean) {', 'ViewModel 里的镜像入口没了：对齐链断在第二层'],
      ]) {
        if (count(src, need) !== 1) bad.push(`S2/R6 缺格（现读 ${count(src, need)} 处，应 1）：${need.slice(0, 44)} —— ${why}`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0 ? ['三处接线各一条锁：外层让位条件 / 列表页对齐与收回 / VM 镜像入口'] : bad,
      }
    },
  },
  {
    id: 'readonly-manifest',
    title: '只读本机能力清单（批 BN 第五刀；CT-1-f 换源）：这一张在、说自己只读、体内一个动作件都没有、条数只来自 core 声明',
    run: async (ctx) => {
      const settings = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt'))
      const bad = []
      /* 批 CT-1-e：这张卡有了两路来路（引擎 /search 现拉 / core 自声明），抬头与空态那几句搬进纯层
       * `InProcessCatalog`，界面只念。所以锚点从"字面抬头"改成"界面念纯层 + 纯层两句抬头都在"——
       * 只钉字面会把"换了真源"误判成"卡片没了"，只钉调用又会让某一路的抬头悄悄消失。 */
      const TITLE = 'title = InProcessCatalog.title('
      const at = settings.indexOf(TITLE)
      if (at < 0) return { ok: false, detail: ['设置页那张只读能力清单不再念纯层话术（InProcessCatalog.title）：可观测性收进设置页这条口径（D3-D-057 口径 2b）没人落地，或两路抬头又要各写一遍'] }
      const wording = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessCatalog.kt'))
      for (const head of ['本机能力清单（只读）', '能力目录（只读）']) {
        if (!wording.includes(head)) bad.push(`纯层话术表里少了「${head}」：那一路的抬头没人供`)
      }
      /* 进程内那一路只许念 core 真声明的三格：中文名 / 落位 / 风险级是引擎 publicShape 加的，
       * core 没有 ⇒ 纯层里出现这三个词就是"本机替它声明了"（D5-T-327 那一族）。 */
      for (const invented of ['displayName', 'riskLevel', 'surface']) {
        if (wording.includes(invented)) bad.push(`InProcessCatalog 里出现「${invented}」：core 不声明这一格，本机不许替它编`)
      }
      /* 抠整张卡：从 `SectionCard(` 起按 ASCII 括号配对取到它收尾。
       * 为什么按括号而不是"到下一个 title"：卡片体里可以再有 Text / 循环，按标题切会把邻居切进来；
       * 已知局限照实说——若将来有人往字符串里写半角括号，这段抠取会当场红（而不是悄悄少判一维），
       * 因为 `onClick` 的检查依赖这一次切分。中文文案用的是全角括号，本仓界面串里一直是这样。 */
      const open = settings.lastIndexOf('SectionCard(', at) + 'SectionCard('.length - 1
      let depth = 0, close = -1, q = null
      for (let i = open; i < settings.length; i++) {
        const c = settings[i]
        if (q) {
          if (c === '\\') { i++; continue }
          if (c === q) q = null
          continue
        }
        if (c === '"' || c === "'") { q = c; continue }
        if (c === '(') depth++
        else if (c === ')') { depth--; if (depth === 0) { close = i; break } }
      }
      if (close < 0) return { ok: false, detail: ['卡片体没抠出来（SectionCard 的括号没配上）：这一格整条在空转，不下结论'] }
      /* Compose 的尾随 lambda 不在那对括号里：`SectionCard(…) { 卡片体 }` ⇒ 只取到 `)` 就停，
       * 检查的其实只是参数表，"体内不许有动作件"会永远为空判（恒真尺子那一族）。
       * 所以往后找到 `{` 就把那一对花括号整段并进来；没有尾随 lambda 的卡（纯参数表）就照原样。 */
      let bodyEnd = close
      const nextBrace = settings.slice(close + 1, close + 40).indexOf('{')
      if (nextBrace >= 0 && /^\s*\{/.test(settings.slice(close + 1, close + 1 + nextBrace + 1))) {
        const bo = close + 1 + nextBrace
        let bd = 0, bq = null, bc = -1
        for (let i = bo; i < settings.length; i++) {
          const c = settings[i]
          if (bq) { if (c === '\\') { i++; continue }; if (c === bq) bq = null; continue }
          if (c === '"' || c === "'") { bq = c; continue }
          if (c === '{') bd++
          else if (c === '}') { bd--; if (bd === 0) { bc = i; break } }
        }
        if (bc < 0) return { ok: false, detail: ['卡片体的尾随 lambda 没闭合（花括号没配上）：这一格在空转，不下结论'] }
        bodyEnd = bc
      }
      const card = settings.slice(open, bodyEnd + 1)
      /* ① 只读要说两句：标题上挂（只读），体内还要有一句"这一张不执行什么"。 */
      if (!card.includes('InProcessCatalog.READ_ONLY_NOTE')) bad.push('卡里那句"只读：这一张不执行…"不再念纯层：标题写着只读而正文没说清不做什么，用户只能猜')
      if (!wording.includes('只读：这一张不执行')) bad.push('纯层里那句"只读：这一张不执行…"不见了：两路共用的只读声明没人供')
      /* 两路各念各的真源：进程内那一路必须渲染 declaredCapabilities，不许拿引擎的空目录顶位。 */
      /* 绑定在卡外（`val declared = …`），渲染在卡内 ⇒ 两头各钉一次：只钉卡内会把"换了个局部名"读成缺陷，
       * 只钉卡外又会让卡片体悄悄改回渲染引擎目录。 */
      if (!settings.includes('val declared = state.declaredCapabilities')) bad.push('设置页没把 core 声明的那一份取出来（state.declaredCapabilities）：进程内那一路又会显示引擎的空目录')
      if (!/declared\.isEmpty\(\)/.test(card) || !/declared\.map/.test(card)) bad.push('卡片体不渲染 core 声明的那一份（declared 的空态与逐条都没用上）：取出来了却没上屏')
      /* 批 CT-1-f：引擎那一档来路已无生产者，卡里不再分支；"按来路分档"改钉**空态那句话仍由来路给**
       * （emptyNote(origin) 而不是写死一句）——把"core 声明为空"说成"还没读到"仍然是这条要防的假因。 */
      if (!card.includes('InProcessCatalog.emptyNote(origin)')) bad.push('卡里空态不再按来路分档：写死一句就是把"core 声明为空"说成"还没读到"')
      /* ② 体内不许长出动作件。这里判的是**这一张卡**，不是整页——设置页别处该有的按钮不受影响。 */
      const affordances = ['onClick', 'Button(', 'IconButton', 'onRun', 'onVerifyModelAccess', 'onReload']
      const found = affordances.filter((a) => card.includes(a))
      if (found.length) bad.push(`只读卡里出现了动作件：${found.join(' / ')}——"只读"两个字由这一条守着，不是由注释守着`)
      /* ③ 条数只能来自真源：批 CT-1-f 之后真源是 core 的声明（declared），
       * 而且必须经纯层 collapsedHint 现算——写死一个数字就是又一处"界面自己攒计数器"。 */
      if (!/InProcessCatalog\.collapsedHint\(origin, declared\)/.test(card)) bad.push('清单条数不再由纯层按 core 声明现算（collapsedHint(origin, declared)）：core 换了声明而界面还说同一个数')
      if (/共 \d+ 条/.test(card)) bad.push('collapsedHint 里的条数被写成字面量：那是 D5-T-327 那一族（把某个时刻的真读数当现值写死）')
      /* ④ 锚点与台账两头都要接上：这张卡的两句文案走 ui-anchors 表，屏上那一格走 D-154。
       *    （表里有条目而没人用，ui-anchors 那一格会红；这里只确认这张卡真的被两侧认领。） */
      const A = await import(pathToFileURL(join(ctx.android, 'ui-anchors.mjs')).href)
      const anchor = A.UI_ANCHORS.find((a) => a.key === 'readonly-ability-manifest')
      if (!anchor) bad.push('锚点表里没有 readonly-ability-manifest：设备那一格会退回手抄文案')
      else {
        const dc = ctx.read('device-check.mjs')
        if (!dc.includes("anchorChunks('readonly-ability-manifest')")) bad.push('设备走查不再从表里取这两段文案：改措辞时红要落在表上，不该让采集在设备上永远匹配不上')
      }
      const REG = await import(pathToFileURL(join(ctx.android, 'judgment-registry.mjs')).href)
      const cell = REG.JUDGMENTS.find((j) => j.id === 'D-154')
      if (!cell) bad.push('D-154 不在台账里：这一格没登记就进了汇总（"台账外的人领工资"那条规矩）')
      else if (cell.retired) bad.push('D-154 被标成作废，而这张卡还在源码里：作废与取证互斥那条同样管新格子')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad
          : ['卡在某张卡上（不是整页）抠出体内文本 · 只读声明念纯层 + 零动作件 + 条数取自真源 · 两路抬头都在纯层且不编中文名/落位/风险级 · 锚点表与台账 D-154 两头认领'],
      }
    },
  },
  {
    id: 'judgment-ids',
    title: '判据台账（EX-11 第 1 步）：稳定 ID 覆盖每个调用点，分母来自期望集、漏跑带不走分母',
    run: async (ctx) => {
      const R = await import(pathToFileURL(join(ctx.android, 'judgment-registry.mjs')).href)
      const dc = stripComments(ctx.read('device-check.mjs'))
      const bad = []
      /* ① 台账 ↔ 代码 的双向对账（台账自己算的那一遍，加上不信它的独立复核）。 */
      const extracted = R.extractJudgmentTitles(dc)
      for (const b of R.validateLedger(extracted)) bad.push(b)
      const distinct = [...new Set(extracted.recordTitles)]
      /* 批 BN 第三、四刀起台账有三种身份：期望被跑到 / 前置守卫 / 已作废（留号不引用）。
       * 老的那句「distinct === 登记」把三种混成一锅，作废一格就会红成"数目对不上"——
       * 现在按身份对账：**调用点数 + 作废数 = 登记数**，且三者之和必须正好等于台账长度。
       * 这一步是为了让"作废"只能是显式写出来的原因，不能靠漏写调用点蒙进来。 */
      const retiredCount = R.retiredIds().length
      const gateCount = R.gateIds().length
      if (distinct.length + retiredCount !== R.JUDGMENTS.length) {
        bad.push(`device-check 里 ${distinct.length} 个不同的 record 标题 + 台账作废 ${retiredCount} 条 ≠ 登记 ${R.JUDGMENTS.length} 条：数目对不上`)
      }
      if (R.expectedIds().length + gateCount + retiredCount !== R.JUDGMENTS.length) {
        bad.push(`期望集 ${R.expectedIds().length} + 守卫 ${gateCount} + 作废 ${retiredCount} ≠ 登记 ${R.JUDGMENTS.length}：有一种身份的人既没被数进分母也没被点名`)
      }
      if (!distinct.every((t) => R.JUDGMENTS.some((j) => j.title === t || j.histTitle === t))) {
        bad.push('有调用点的标题不在台账的标题集里（不依赖 validateLedger 的算法复核一遍）')
      }
      /* ② 历史名单必须全部追回 ID——"原有语义没有被删"这句话只有配上这条才可信。 */
      for (const round of R.HISTORICAL_ROUNDS) {
        const lost = round.titles.filter((t) => !R.entryForTitle(t))
        if (lost.length) bad.push(`历史轮有 ${lost.length} 条追不到 ID：${lost.slice(0, 5).join(' / ')}`)
        if (round.denominator !== round.titles.length) bad.push('历史轮的声明分母与存下来的名单长度不一致')
      }
      /* ③ 分母的行为：只跑一条时，分母仍是期望集，其余全记"未跑"，绝不判 clean。
       *    这是 2026-10-27 那轮 `60 / 68` 的正面解药——原来的汇总用 results.length 当分母。 */
      const first = R.entryById(R.expectedIds()[0])
      const onlyOne = R.reconcile({ ran: [{ title: first.title, ok: true }], skippedDeclared: [] })
      if (onlyOne.denominator !== R.expectedIds().length) bad.push('分母跟着实跑条数走：漏跑会把分母一起带走')
      if (onlyOne.notRun.length !== R.expectedIds().length - 1) bad.push('只跑一条时，剩下的没被记成未跑')
      if (onlyOne.clean) bad.push('只跑一条就判这一轮干净')
      if (onlyOne.undeclaredNotRun.length !== onlyOne.notRun.length) bad.push('没人宣布过的未跑没有单独点名')
      /* ④ skipped ≠ pass：宣布跳过也不进通过数。 */
      const skippedAll = R.reconcile({
        ran: [],
        skippedDeclared: R.expectedIds().map((id) => R.entryById(id).title),
      })
      if (skippedAll.passed !== 0 || skippedAll.clean) bad.push('全部"宣布跳过"竟等于全绿（skipped 被当成了 pass）')
      /* ⑤ 台账外的标题不许领绿（"新增判据不必登记"这条路要堵死）。 */
      const stray = R.reconcile({ ran: [{ title: '这条没登记过', ok: true }], skippedDeclared: [] })
      if (!stray.unknown.length || stray.clean) bad.push('台账外的判据标题被当成通过收下了')
      /* ⑥ 宣布跳过却真跑了 = 守卫条件与代码块对不上，必须自相矛盾地红。 */
      const lying = R.reconcile({ ran: [{ title: first.title, ok: true }], skippedDeclared: [first.title] })
      if (!lying.declaredButRan.length) bad.push('「宣布跳过却真跑了」没被抓住')
      /* ⑦ 收场只许有一套口径：提前退出也走台账（finishEarly），不许再有第二处手拼的分母。 */
      if (!/function finishEarly/.test(dc)) bad.push('提前退出不走台账（找不到 finishEarly），分母又被 results.length 接管')
      const earlyCalls = [...dc.matchAll(/finishEarly\(/g)].length
      if (earlyCalls < 4) bad.push(`finishEarly 只剩 ${earlyCalls} 处调用（原本 5 处提前收场都要走台账）`)
      if (/通过 \$\{results\.filter|通过 0 \/ \$\{results\.length\}|\/ \$\{results\.length\} 通过/.test(dc)) {
        bad.push('还有一处自己拼「N / results.length」的汇总：绕过台账的分母')
      }
      if (!/entryForTitle\(name\)/.test(dc)) bad.push('record() 不再把标题解析成稳定 ID')
      if (!/skipGroup\('APK 新鲜度核对/.test(dc)) {
        bad.push('APK 不在本仓树内时只 console.log 一句 [skip]：这条判据既不进结果也不进跳过账，分母悄悄少一')
      }
      /* ⑧ 作废（留号不引用）这条新路自己要有牙——它一旦能"只写个标记就把一格从分母里拿走"，
       *    就正好是台账立起来要治的那味药的相反面：**红格子被改名成不存在**。所以三条各钉一形：
       *    a) 作废必须落款（原因非空字符串，`true` 与空串都不算）；
       *    b) 作废与取证互斥（还在 record 的判据不许被作废洗掉）；
       *    c) 移出分母这件事必须真由 `retired` 驱动，而不是靠期望集漏算。 */
      for (const j of R.JUDGMENTS.filter((x) => x.retired)) {
        if (!R.retiredReason(j)) bad.push(`${j.id}「${j.title}」被标成作废却没写原因（作废要落款：哪一批、为什么、底层留没留）`)
        if (distinct.includes(j.title) || distinct.includes(j.histTitle)) {
          bad.push(`${j.id}「${j.title}」声明作废，device-check 却还在取证：要么它没作废，要么这一格的取证没删干净`)
        }
      }
      /* 固定输入：拿台账里真作废的那一格，把它的标题**塞回**调用点名单喂给 validateLedger——
       * 这一喂必须点名（证 b) 那支牙真咬得住，而不是只在我们自己改的这两格上恰好为真）。 */
      const aRetired = R.JUDGMENTS.find((j) => j.retired)
      if (!aRetired) bad.push('台账里一条作废都没有：⑧ 的牙无法自证（本批改完应当至少有 D-091 / D-122 两格）')
      else {
        const lyingRetire = R.validateLedger({ recordTitles: [aRetired.title], skipGroupTitles: [] })
        if (!lyingRetire.some((x) => x.includes(aRetired.id))) {
          bad.push(`把已作废的 ${aRetired.id} 标题塞回调用点名单，validateLedger 却没点名它 ⇒ 「作废与取证互斥」那支牙是空的`)
        }
      }
      /* 纯层三态自证：原因这一格只有"写没写"两种落点，`true` / 空串 / 空格串都得归成"没落款"。 */
      const reasonSamples = [[{ retired: '' }, null], [{ retired: true }, null], [{ retired: '  ' }, null], [{ retired: '批 BN：屏上没了' }, '批 BN：屏上没了']]
      for (const [entry, want] of reasonSamples) {
        const got = R.retiredReason(entry)
        if (got !== want) bad.push(`retiredReason(${JSON.stringify(entry)}) 读成 ${JSON.stringify(got)}，要求 ${JSON.stringify(want)}：作废的"落款"判断不成立`)
      }
      /* ⑧d 期望名单只有一个出口。谁要问"哪些格子要么跑了、要么得宣布没跑"，必须问期望集，
       *    不许再各自拿"非守卫"当"该被跑到"——那样作废的两格回到分母，下一轮真机就为两句
       *    已经不存在的话要求进账（本批窄口第一跑就是这一幕：frame-geometry 凭空两欠账，
       *    报的还是**别人家的**两格）。这里扫一次自己的源码：出口那一处调用必须在。
       *    两个细节都是现响过一次才改的：① 要查的串拆成两段拼（整串写出来时命中数变 2，
       *    前置体检当场判落空）；② **报错文案里不许再出现那个串**——第一版把 `REG.` 与
       *    方法名连写在括号里，于是这条锁在自己的错误消息里找到了它要找的东西，恒真、
       *    打不动（变异「名单退回非守卫即期望」当场被证明没有牙，FACET 170/171）。 */
      const probeSrc = ['ci-probe.mjs', ...readdirSync(join(ctx.android, 'probes')).filter((n) => /^probe-checks-.*\.mjs$/.test(n)).sort().map((n) => `probes/${n}`)].map((p) => ctx.read(p)).join('\n')
      if (!probeSrc.includes('REG.expected' + 'Ids()')) {
        bad.push('三态进账的期望名单不再取自期望集出口（设置页那一格里 REG 上那个取名单的调用不见了）：作废格子又被算回"要么跑了要么宣布跳过"的名单')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? [`${R.JUDGMENTS.length} 条登记 / 期望集 ${R.expectedIds().length} 条 / 守卫 ${gateCount} 条 / 作废 ${retiredCount} 条（${R.JUDGMENTS.length} = ${R.expectedIds().length} + ${gateCount} + ${retiredCount}）/ 历史 ${R.HISTORICAL_ROUNDS[0].denominator} 条全部追回 / 改名迁移 ${R.RENAMES.length} 条，分母与实跑条数无关`]
          : bad,
      }
    },
  },
  {
    id: 'eol-anchors',
    title: '源码锚点单入口 + 行尾归一化（EX-11 第 9 步：CI 检出的是整树 CRLF，这道闸门自己也得扛住）',
    run: async (ctx) => {
      const bad = []
      const self = ctx.read('ci-probe.mjs')
      /* ① 落点（只锁实现位置）：源码读取只能从 makeCtx 的三个入口进出，其中 read/readFile
       *    必须经 normalizeEol，readBuffer 必须保持原文（cmd-ascii 要的就是字节）。
       *    本仓 core.autocrlf=true 又没有 .gitattributes ⇒ 新克隆整树 CRLF；跨行锚点在 LF
       *    工作树上绿、在 CRLF 工作树上静默落空，这道闸门在 CI 上就只是在测自己（M3-C-022）。 */
      const mk = /function makeCtx\(root\) \{([\s\S]*?)\n\}/.exec(self)
      if (!mk) bad.push('找不到 makeCtx 的定义体：读取入口的口径没处可核（单入口被搬走了？）')
      else {
        const body = mk[1]
        const entries = [
          ['read', /^ {4}read: \(rel\) => normalizeEol\(readFileSync/m],
          ['readFile', /^ {4}readFile: \(p\) => normalizeEol\(readFileSync/m],
          ['readBuffer', /^ {4}readBuffer: \(p\) => readFileSync\(p\),$/m],
        ]
        for (const [name, re] of entries) {
          if (!re.test(body)) bad.push(`makeCtx 的 ${name} 入口形状对不上（read/readFile 要过 normalizeEol，readBuffer 要留原文）`)
        }
      }
      /* ② 牙齿（行为判据，验的是**被检出的那份**而不是本进程已经加载的那一份）：从被测树里
       *    动态 import eol.mjs，喂一段真 CRLF 进去。写成 /\rn/ 的笔误、被改成原样返回、
       *    或把裸 \r 也吃掉，都在这条上红（变异体盯的就是这里）。 */
      const E = await import(pathToFileURL(join(ctx.android, 'eol.mjs')).href)
      if (typeof E.normalizeEol !== 'function') bad.push('eol.mjs 没导出 normalizeEol：归一化没有出处了')
      else {
        if (E.normalizeEol('a\r\nb\r\n') !== 'a\nb\n') bad.push('normalizeEol 没把 CRLF 换成 LF：单入口名存实亡')
        if (E.normalizeEol('a\rb') !== 'a\rb') bad.push('normalizeEol 把裸回车也吃了：字符串字面量里的 \\r 不是行尾')
        if (E.normalizeEol('a\nb') !== 'a\nb') bad.push('normalizeEol 对 LF 文本不幂等：归一化会自己造出行尾差异')
      }
      /* ③ 反证：拿一条**真跨行**锚点，同一份文本必须先"在 CRLF 下落空"、再"在归一化后命中"。
       *    少了"必须落空"这一半，这条判据就是在测空气（与 auth-check [6] 同口径）。 */
      const rel = 'app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt'
      const anchor = 'fun consumeSampleImport(): Boolean {\n'
      const viaEntry = ctx.read(rel)
      const asCrlf = viaEntry.replace(/\n/g, '\r\n')
      if (!asCrlf.includes('\r\n')) bad.push('模拟 CRLF 没产出 \\r\\n：③ 的"落空"是在测空气')
      if (asCrlf.includes(anchor)) bad.push('这条锚点其实不跨行：拿它证明归一化有效是自证无效')
      if (!viaEntry.includes(anchor)) {
        bad.push('归一化后的 ctx.read 产出里找不到「consumeSampleImport 函数头 + 换行」：要么入口没归一化，要么产品改名了')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['三处读取入口形状锁定；eol.mjs 实测 CRLF→LF、不动裸回车、对 LF 幂等；同一条跨行锚点 CRLF 落空、归一化命中']
          : bad,
      }
    },
  },
  {
    id: 'run-identity',
    title: '异步结果的轮次身份（EX-04）：画像/分析/追问的回写先过账本，迟到的一份改不动新轮',
    run: (ctx) => {
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const ri = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/RunIdentity.kt'))
      const card = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt')) + stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const screen = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      const test = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/RunIdentityTest.kt'))
      const bad = []
      /** 取 ViewModel 里某个函数的体（成员一律 4 空格缩进，收尾也回到 4 空格）。
       *  可见性修饰符**不算语义**：批 CD 把 `selectAgent` 收成 `private`（界面上那一步下架，只有协调器还调它），
       *  只认裸 `fun` 的写法会让这条锁红在无关的重写上——同族先例是 `frame-geometry` 的 `bodyOf`
       *  要同时认 `function name(){}` 与 `const name = async () => {}`（**D5-T-279** 那一课）。 */
      const body = (name) => {
        const sig = new RegExp(`(?:^|\\n)(?: {4})?(?:(?:private|internal|protected|override) )?(?:suspend )?fun (?:AppViewModel\\.)?${name}\\(`)
        const re = new RegExp(sig.source, 'g')
        let m
        while ((m = re.exec(vm)) !== null) {
          const open = vm.indexOf('{', m.index + m[0].length)
          if (open < 0) return null
          /* 表达式体转发件（`fun x(...) = controller.x(...)`）没有自己的块：
           * 把 { 一路找到下一个函数会让这一格读到别人的体。往后找真正的块体。 */
          if (vm.slice(m.index + m[0].length, open).includes('\n')) continue
          let depth = 0
          for (let i = open; i < vm.length; i++) {
            const c = vm[i]
            if (c === '{') depth++
            else if (c === '}') { depth--; if (depth === 0) return vm.slice(open + 1, i) }
          }
          return null
        }
        return null
      }
      /* ① 三类入口都必须是"先要代号 → 再调用 → 回写先过账本"。
       * 锚点取调用点形状，不取文案（卡片禁止用改字样凑绿）。 */
      const roles = body('loadRoleColumns')
      if (!roles) bad.push('找不到 loadRoleColumns 的函数体')
      else {
        if (!/runIdentity\.admit\(RequestKind\.Roles/.test(roles)) bad.push('列画像不再向账本要代号：同一份数据能并发拉两次')
        if (!/runIdentity\.settle\(tag\) !is Settled\.Apply/.test(roles)) bad.push('画像回写不再判轮次（迟到的那份直接落界面）')
        if (/selectedDatasetId\s*!=\s*datasetId/.test(roles)) {
          bad.push('画像守卫退回"只比数据集编号"：A → B → A 会重新对上号，旧画像被当成当前轮（D11 F06 ①回来了）')
        }
        if (!/runIdentity\.abandon\(tag\)/.test(roles)) bad.push('取消没把代号交回账本：这一枚会被算成一次普通结果，界面等一句没人发起的错误')
      }
      let analyze = body('runAgentAnalysis')
      /* P2.6：函数体搬进 RunFlow 的扩展（override 只剩一行转发）；两者取到哪个都算。 */
      if (!analyze) analyze = body('runAgentAnalysisFlow')
      if (!analyze) bad.push('找不到 runAgentAnalysis 的函数体')
      else {
        if (!/runIdentity\.admit\(RequestKind\.Analysis/.test(analyze)) bad.push('分析入口不原子占用代号 ⇒ 重复点击只靠按钮置灰（D11 F06 ②）')
        if (!/RunIdentityCoordinator\.analysisGate\(/.test(analyze)) bad.push('画像还在途时不再问闸：嘴上说按你选的角色跑，实际发出去的是空角色')
        if (!/roleMemory\[datasetId\]/.test(analyze)) bad.push('交给闸的第二格退回常量 ⇒ "有角色记忆才拦"这一半永远不会红')
        /* 批 CT-1-f：Node 那一路真删了，"判轮次 → 落地 → 归档"搬进 runInProcessAnalysis（判轮次）
         * 与 publishInProcessReport（落地 + 归档）。强度不变、取数位置跟着搬；**顺序**改钉跨函数的
         * 调用序（settle 必须在 publish 之前），归档仍在落地处那一批里。 */
        const ipAnalyze = body('runInProcessAnalysis')
        const publish = body('publish')
        if (!ipAnalyze) bad.push('找不到 runInProcessAnalysis 的函数体：唯一那条出报告的路没了')
        if (!publish) bad.push('找不到 ReportPublisher.publish 的函数体：报告落地处没了')
        const settleAt = ipAnalyze ? ipAnalyze.indexOf('runIdentity.settle(context.tag) !is Settled.Apply') : -1
        const publishAt = ipAnalyze ? ipAnalyze.indexOf('reportPublisher.publish(outcome.report') : -1
        const archiveAt = publish ? publish.indexOf('remember(report)') : -1
        const archiveWiring = /remember = \{ report -> (?:this|vm)\.rememberReport\(report\) \}/.test(vm)
        if (settleAt < 0) bad.push('分析回写不再判轮次：旧那份会关掉新轮的"正在分析"、覆盖新轮的报告')
        if (publishAt < 0) bad.push('判轮次之后不再落地报告：这一轮的结果进不了界面')
        else if (settleAt >= 0 && settleAt > publishAt) bad.push('报告落地排在判轮次之前 ⇒ 上一轮的产物覆盖当前轮')
        if (archiveAt < 0 || !archiveWiring) bad.push('成功不再自动归档（P1-1 的"本轮一条"没了）')
        /* 钉的是**关系**不是变量名（D5-T-202）：批 G 为了带上 sessionId 把快照复制成
         * ctxWithSession 再调用——语义一字未变（仍是发起那一刻的不可变快照），旧锚点却
         * 因为写死了 `context.` 而落空。两个实参必须来自**同一个**快照对象；换成读界面
         * 状态（如 snapshot.xxx）就会落空。 */
        /* 批 I：分析走流式（T-FLOW-1），调用点从 exec 换成 stream——判据钉的仍是
         * "两个实参来自同一个快照"，不钉传输口径。 */
        /* 快照那一格改钉 RunContext 的构造处（批 CT-1-f 之后没有 client.exec/stream 这一跳）：
         * 两格都必须读 snapshot，改成现读界面状态就落空——钉的仍是"发起那一刻的不可变快照"。 */
        if (!/brief = AnalysisOptions\.resolve\(reportSpecs\(snapshot\), snapshot\.analysisChoices\)/.test(analyze)) bad.push('参数不再取自发起那一刻的快照（界面之后改什么都会改写这一轮）')
        if (!/goal = snapshot\.agentGoal\.trim\(\)/.test(analyze)) bad.push('目标不再取自发起那一刻的快照：跑一半改目标会改写这一轮')
        if (!ipAnalyze || !/catch \(e: CancellationException\) \{(?:(?!catch \(e: Exception\))[\s\S]){0,900}throw e/.test(ipAnalyze)) bad.push('协程取消被吞成一种普通结果（EX-04 第 7 步）')
      }
      const ask = body('askFollowup')
      /* 批 CT-1-f：追问的引擎臂真删了，"按报告找档案 / 沿用那一轮设定"这几格搬进 runInProcessFollowup。 */
      const prepFu = /(?:private |internal )?suspend fun prepareFollowup\([\s\S]*?\n\}/.exec(vm)?.[0] ?? ''
      const inProc = (body('runInProcessFollowup') || '') + prepFu + (body('runFollowupCall') || '')
      if (!ask) bad.push('找不到 askFollowup 的函数体')
      else {
        if (/it\.id == snapshot\.selectedAgentId/.test(ask)) bad.push('追问又去取"此刻下拉框里的档案"：换了选择会拿新设定去问旧结果（D11 F06 ③）')
        /* 钉两行序列而不是单行：`agentId = report.agentId` 在 FollowupContext 与 AgentAnswer 各一处，
         * 只认单行会被另一处顶位（本轮窄口变异当场照出：改了前者判据不红）。 */
        if (!inProc || !/tag = admit\.tag,\s*\n\s*agentId = report\.agentId,/.test(inProc)) bad.push('追问没有按"产生这份报告的那个档案"找能力')
        if (!inProc || !/brief = report\.brief/.test(inProc)) bad.push('追问没沿用这份报告当时的设定（重跑时会按新设定重算，那不是用户问的那一轮）')
        /* EX-07 第 6 步：三轴之外还要带走"那一轮算的是哪件事"——目标与确认过的列角色。
         * 少带的那一半在纸面上看不出来：追问卡照样写"沿用设定"，重跑却按自动挑选的列算。 */
        if (!inProc || !/goal = report\.goal/.test(inProc)) bad.push('追问没带这份报告的目标：重跑会换成"未指定目标"，问的已经不是那一件事')
        if (!inProc || !/roles = if \(report\.rolesSource == "user"\) report\.roles else emptyMap\(\)/.test(inProc)) {
          bad.push('追问没按"只有用户确认过才带走"这一口径带列角色：把自动挑选的列原样重发，重跑那轮的 rolesSource 会记成 user（产假确认）')
        }
        if (!/RunIdentityCoordinator\.followupRefusal\(/.test(ask)) bad.push('追问不再核对"这份报告是不是当前这轮选择的产物"')
        /* 批 CT-1-d：接上之后，锁的方向跟着翻。
         * ① 新函数必须在场且真的构造请求、模型与报告同源、回写仍过轮次账本；
         * ② 分流调用点必须在 askFollowup 里（有函数没人调 = 等于没接，provenance-consumed 同一族）；
         * ③ 旧符号 `inProcessFollowupGap` 在主源码与测试里都必须**消失**——
         *    留着就是一处"已经接上了"与"还没接上"并存的第二真值（C-001 延伸：被替换的旧代码全库移除）。 */
        if (!inProc) {
          bad.push('找不到 runInProcessFollowup 的函数体：进程内那路的追问接线整条不在了')
        } else {
          if (!/InProcessFollowupRequest\(/.test(inProc)) bad.push('追问函数不再构造 InProcessFollowupRequest：接线断了，追问会静默不落地')
          if (!/model = access\.model/.test(inProc)) bad.push('追问的模型不再与报告那一路同源：两处输入不同源时"选了 API Key、实际出确定性叙述"无格可红')
          if (!/loadAnalysisDataset\(/.test(inProc)) bad.push('追问原料不再走统一材料读口：表格或正文会有半边遗失，或又回到引擎临时副本')
          if (!/runIdentity\.settle\(context\.tag\) !is Settled\.Apply/.test(inProc)) bad.push('追问回写不过轮次账本：迟到的旧追问会贴到新一轮报告下面')
          if (!/executor = report\.engine|engine = report\.engine/.test(inProc)) bad.push('追问回答不再随那份报告带出由谁生成：界面会把它说成另一条路（Models.kt 的既有口径）')
        }
        if (!/runInProcessFollowup\(report, text, snapshot\)/.test(ask)) bad.push('追问入口没把进程内那份报告分流出去：又会走到"清单里没有这枚标识"那个假因上')
        /* 确定性档的追问（2026-11-12 设备取证立案）：core 的 askFollowup 无条件调模型端口，
         * 而不使用 AI 模型档给的是大声失败的占位端口 ⇒ 没配模型时追问必然失败，横幅还把成因说成
         * 「配置面还没接上」（那四格 CW-2 早就交付了）。引擎那一路的替身是从已算出的结果取材作答，
         * 所以退役引擎之前这一档必须补齐。四条各配一支变异：分流、同源输入、纯层不碰模型、陈旧文案。 */
        if (!/chosen = access\.chosen/.test(inProc) || !/readiness = readiness/.test(inProc)) {
          bad.push('追问没把通道与就绪度交给编排层：分流输入与报告那一路不同源，「选了通道却走确定性」无格可红')
        }
        if (!/agentName = report\.agentName/.test(inProc)) bad.push('追问抬头的智能体名不再取那份报告：会写成当前下拉框里选的那个')
        const ipa = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt'))
        const fuBody = [
          /fun followup\(request: InProcessFollowupRequest\): InProcessFollowup \{[\s\S]*?\n    \}/.exec(ipa)?.[0] ?? '',
          /private fun factFollowup\([\s\S]*?\n    \}/.exec(ipa)?.[0] ?? '',
        ].join('\n')
        if (!fuBody.trim()) {
          bad.push('读不到 InProcessAnalysis.followup 的函数体：这一格的前提没了，不折成通过')
        } else {
          const f = fuBody
          if (!/if \(plan !is ChannelPlan\.Classic\)/.test(f)) bad.push('追问不再按 plan 分流：确定性档又被交给 core 的模型口，没配模型时必然失败')
          if (!/FactFollowup\.answer\(ledger, request\.question, request\.agentName\)/.test(f)) bad.push('确定性档不再从事实账本取材作答')
          if (!/FactLedgerBuilder\.build\(dataset, ColumnRoles\(\)\)/.test(f)) bad.push('确定性追问的账本不再与报告那一路同一套挑列口径：两边数字会分叉')
          if (!/host\.followup\(\s*AgentFollowupRequest\(/.test(f)) bad.push('模型档不再交 core 的追问口：分流把该走模型的那一支也顶替了')
        }
        const ff = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/FactFollowup.kt'))
        if (/LlmClient|streamChat|\.chat\(/.test(ff)) bad.push('FactFollowup 碰了模型端口：确定性档的答复必须是账本取材，叫模型就是把「没走模型」那句写成假话')
        if (!/这一问没有调用模型/.test(ff)) bad.push('FactFollowup 不再把出处写进答案：读者无从知道这一问走没走模型')
        /* 出处那一行的**位置**也是判据（2026-11-13 设备读数 D-160 抓的那一形）：答复正文在界面上按
         * `PreviewPieces = 20` 段折叠，归因写在最后 ⇒ 用户不点「展开全文」就读不到自己看到的结论是谁算的，
         * 与"结论里指认供给侧那半必须由观测算出来"是同一条纪律（**C-045**）。 */
        const provAt = ff.indexOf('这一问没有调用模型')
        const bodyAt = ff.indexOf('问题里没点名的部分')
        if (provAt < 0 || bodyAt < 0) {
          bad.push('读不到出处那句或取材那段：上面这格的前提没了，不折成通过')
        } else if (provAt > bodyAt) {
          bad.push('出处那句又排回取材之后：折叠只给前 20 段，屏上与界面走查都读不到归因（D-160 那一形复发）')
        }
        const unproMsg = /const val MESSAGE = "([^"]*)"/.exec(stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/UnprovisionedLlmClient.kt')))
        if (!unproMsg) bad.push('读不到占位端口的失败文案：这一格的前提没了')
        else if (/配置面还没接上|缺 Key 输入面|任务 #27/.test(unproMsg[1])) {
          bad.push(`占位端口的文案还在说「配置面没接上」（现读：${unproMsg[1]}）：Key 输入面与四个就绪度生产者 CW-2 就交付了，这句话会把用户引去修一个早已修好的东西`)
        }
        const runBody = body('runInProcessAnalysis') || ''
        if (!/host\.createSession\(datasetId, datasetName, context\.goal\)/.test(vm)
          || !/prepareAnalysis\(host, datasetId, summary\.name, snapshot, context\)/.test(runBody)
          || !/localServices\.createSession\(AnalysisPaths\.IN_PROCESS_AGENT_ID/.test(vm)) {
          bad.push('进程内那一路又不建会话了：六件里的 create 没人调用，会话写侧的设备读数永远空着')
        }
        /* 写侧第三点（2026-11-12 设备读数抓到的缺口）：setSessionReport 此前全仓零调用点，
         * 会话里 reportId 恒 null ⇒「六件」里那一件其实没人用。钉住它，且 reportId 必须取
         * 进历史的那一条归档的 id（同一枚，不另算一次毫秒）。 */
        const rec = body('record') || ''
        const attachWiring = /attachReport = \{ sessionId, reportId -> (?:vm\.)?localServices\.setSessionReport\(sessionId, reportId\) \}/.test(vm)
        if (!/attachReport\(sessionId, reportId\)/.test(rec) || !attachWiring) {
          bad.push('进程内那一路不把报告挂到会话上：setSessionReport 又成了零调用点，会话里 reportId 恒 null')
        }
        const pub = body('publish') || ''
        /* 2026-11-14 去重批同改：recordInProcessSession 去掉 goal 参（create 已写首条 user 行），
         * 签名变为 (sessionId, report, reportId)。判据意图不变：reportId 只算一次并传给会话。
         * P2.6：发布序列搬进 ReportPublisher，归档/会话都经注入的委托调用。 */
        const publishWiring = /remember = \{ report -> (?:this|vm)\.rememberReport\(report\) \}/.test(vm)
          && /recordSession = \{ sessionId, report, reportId ->/.test(vm)
        if (!/val reportId = try \{\s*remember\(report\)/.test(pub)
          || !/recordSession\(sessionId, report, reportId\)/.test(pub)
          || !publishWiring) {
          bad.push('归档条目算了两次（历史一条、会话另一条）：毫秒不同就会指向两条不同的归档')
        }
        for (const [where, src] of [['AppViewModel', vm], ['RunIdentity', ri], ['RunIdentityTest', test]]) {
          if (/\binProcessFollowupGap\b/.test(src)) bad.push(`追问缺口的旧符号还留在 ${where}：这条路已经接上，留着就是第二处真值（C-001）`)
        }
        if (!inProc || !/runIdentity\.settle\(context\.tag\) !is Settled\.Apply/.test(inProc)) bad.push('旧追问晚于新报告返回时会把回答贴到错的那一轮')
      }
      /* ② 每一次"会让已发出的结果失效"的变更都要递增轮次（EX-04 第 3 步）。 */
      for (const [name, call] of [
        ['selectDataset', 'onDatasetChanged()'],
        ['selectRole', 'onSelectionChanged()'],
        ['selectAgent', 'onSelectionChanged()'],
        ['selectAnalysisOption', 'onSelectionChanged()'],
      ]) {
        const b = body(name)
        if (!b) bad.push(`找不到 ${name} 的函数体`)
        else if (!b.includes(call)) bad.push(`${name} 不再递增轮次：改完设置，在途那一份还会被当成当前轮落地`)
      }
      if (!/runIdentity\.datasetChanged\(\)/.test(vm)) bad.push('换数据集不递增数据集轮 ⇒ A → B → A 的旧画像判不死')
      if (!/runIdentity\.selectionChanged\(\)/.test(vm)) bad.push('换选择不再生成新一轮（在途的报告与追问没有作废这一下）')
      const goalEdit = body('setAgentGoal')
      if (!goalEdit) bad.push('找不到 setAgentGoal 的函数体')
      else if (/onSelectionChanged\(\)|agentReport = null/.test(goalEdit)) {
        bad.push('编辑目标被改成"作废旧报告"：这是 EX-04 第 6 步的另一个选项，要换就得连语义与提示一起换（当前口径 = 保留 + 标明）')
      }
      /* ③ 判据层仍是那把零 Android 的尺子，且三条守卫都在（少一条就有一类迟到能落地）。 */
      if (/^\s*import (?:android|androidx)\./m.test(ri)) bad.push('RunIdentity 引入 Android 类 ⇒ 这些排序分支又只能在真机上赌一次')
      if (!/if \(tag\.generation != boundRound\(tag\.kind\)\)/.test(ri)) bad.push('settle 不再比轮次，只比序号：A → B → A 的旧回写会落地')
      if (!/if \(current\.runId != tag\.runId\)/.test(ri)) bad.push('settle 不再比序号：被取消或被取代的那一枚迟到时会再落一次')
      if (!/if \(kind == RequestKind\.Roles\) datasetRound else selectionRound/.test(ri)) {
        bad.push('画像与分析的归属轮次被合并：换智能体会砍掉在途画像，或者换数据砍不死旧画像')
      }
      if (!/open\.remove\(RequestKind\.Followup\)/.test(ri)) bad.push('新一轮分析不再作废在途追问（旧回答会贴到新报告下面）')
      if (!/fun goalDiverged\(/.test(ri)) bad.push('"报告用的目标已经过期"这条判定不在纯层（界面只能自己猜）')
      /* ④ "标明旧目标"这条要一路通到界面（跨文件隐式约定，同 EX-03 的横幅口径：一端漂了另一端不会红）。 */
      if (!/val reportUsesOldGoal/.test(vm + ctx.read('app/src/main/java/zcx/datainsight/AppUiState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppUiStateCopy.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppUiStates.kt'))) bad.push('AppUiState 不再交出"这份报告用的还是旧目标"')
      if (!/RunItemExtras\(state\.reportUsesOldGoal/.test(screen)) bad.push('智能体页没把这个标记交给报告卡')
      if (!/if \(usesOldGoal\)/.test(card)) bad.push('报告卡不再显示旧目标提示：追问按报告问、界面按新目标看，两边对不上号')
      /* ⑤ 测试面必须真的在数"迟到的一份改动了几个字段"，而且不许为此引协程测试依赖。 */
      for (const c of ['analysisCalls', 'followupCalls', 'roleCalls', 'archive']) {
        if (!test.includes(c)) bad.push(`轮次测试里少了「${c}」计数（不看次数就看不出重复发起与错轮归档）`)
      }
      if (!/A\s*到\s*B\s*到\s*A/.test(test)) bad.push('A → B → A 这条"只比编号挡不住"的情形没留在测试里')
      if (!/discard#/.test(test)) bad.push('测试没断言"被丢弃的回写"：旧结果到底改没改状态得数得出来')
      if (/kotlinx\.coroutines\.test|^\s*import (?:android|androidx)\./m.test(test)) {
        bad.push('排序测试引来了协程/Android 依赖：协调器本来就是同步的，加依赖说明判据搬家没搬干净')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['三类回写都先过账本 + 归档排在判轮次之后 + 追问绑报告 + 目标过期一路标到界面 + 测试数得出被丢弃的次数']
          : bad,
      }
    },
  },
  {
    id: 'platform-purity',
    title: '批 G 平台件收回纯层（D5-T-202）：会话/流式/行内/加密分享的判据可在 JVM 跑，且与引擎同口径',
    run: (ctx) => {
      const KT = 'app/src/main/java/zcx/datainsight'
      const P = `${KT}/platform`
      const T = 'app/src/test/java/zcx/datainsight/platform'
      const strip = (rel) => stripComments(ctx.read(rel))
      const bad = []
      const check = (cond, msg) => { if (!cond) bad.push(msg) }
      /* 纯层的硬判据：只要 import 了 Android 类，这一层就只能在真机上赌一次。 */
      const androidImport = /^\s*import\s+(?:android|androidx)\./m

      /* ① 判据层文件 + 一份 UI 渲染必须都在场；纯层文件不许引 Android 类。
       *    批 G 的原始缺陷正是"逻辑住在 Compose/Android 类型旁边" ⇒ 无法 JVM 对账。
       *    批 CT-1-f：流式那件扩展随运行面退役，从名单里摘掉（会话五件已拆到 SessionApi.kt，
       *    它接进名单 ⇒ 名单不是只缩不补）。 */
      const pureFiles = ['ShareCrypto.kt', 'InlineMarkdown.kt', 'SseParser.kt', 'SessionStore.kt', 'SessionApi.kt', 'SessionRestore.kt', 'StreamAccumulator.kt']
      for (const name of pureFiles) {
        const src = strip(`${P}/${name}`)
        if (!src.trim()) bad.push(`${name} 是空的或读不到（判据层没有出处）`)
        else if (androidImport.test(src)) bad.push(`${name} 引入了 Android 类：这一层又只能在真机上赌一次`)
      }
      const uiRenderer = strip(`${KT}/ui/MarkdownRichText.kt`)
      if (!/^package zcx\.datainsight\.ui$/m.test(uiRenderer)) bad.push('行内渲染不在 ui 包（绘制层又跑回 platform/ 了）')
      if (!/InlineMarkdown\.parse\(text\)/.test(uiRenderer)) bad.push('UI 渲染不再读 InlineMarkdown.parse：解析与绘制又有两份口径')
      /* 批 G 的 bug：占位符提走代码段后填不回去，`**结论：`run_x` 掉了**` 会把 \u0000CODE0\u0000 画到屏幕上。 */
      if (/\u0000|CODE\d+/.test(uiRenderer) || /\u0000/.test(strip(`${P}/InlineMarkdown.kt`))) {
        bad.push('行内解析/渲染里还有占位符把戏：粗体里的行内代码会原样画出来（批 G 的 bug 原地复活）')
      }

      /* ② 行内解析只留一份：ReportLines 的纯文本必须委托给它，本地正则不能再长回来。 */
      const reportLines = strip(`${P}/ReportLines.kt`)
      if (!/private fun inline\(text: String\): String = InlineMarkdown\.plainText\(text\)/.test(reportLines)) {
        bad.push('ReportLines 的 inline() 不再委托 InlineMarkdown：同一套标记开始有两份正则')
      }
      for (const pat of ['BoldPattern', 'ItalicPattern', 'CodePattern', 'LinkPattern', 'SpacerPattern']) {
        if (reportLines.includes(pat)) bad.push(`ReportLines 里又长出本地 ${pat}：行内口径分叉（D5-T-202 之前的样子）`)
      }
      const inline = strip(`${P}/InlineMarkdown.kt`)
      if (!/val nestedAllowed = \(hit\.kind == InlineKind\.Bold \|\| hit\.kind == InlineKind\.Italic\) && depth < MaxDepth/.test(inline) ||
          !/scan\(hit\.inner, nested, depth \+ 1\)/.test(inline)) {
        bad.push('粗/斜内部不再递归扫描：粗体里的行内代码会退化成字面文本')
      }
      if (!/start > 0 && text\[start - 1\] == '\*'/.test(inline)) {
        bad.push('斜体匹配不再避开粗体标记：`**重点**` 会被拆成两段斜体')
      }

      /* ③ 加密分享与 JS 同参数、同链接形状。手写 Base64URL 的理由是**与引擎侧逐字节同形**（固定密文向量那条测试守着）；
       *    当初另一条理由"minSdk 24 没有 java.util.Base64"随 minSdk 26（T-AGENT-CORE-1）失效——锁留着，钉的是"不许悄悄换实现绕开对齐"。 */
      const sc = strip(`${P}/ShareCrypto.kt`)
      check(!/java\.util\.Base64/.test(sc), 'ShareCrypto 换成了 java.util.Base64：链接形状不再由本仓那份与引擎逐字节对齐的实现产出')
      check(/private const val ITERATIONS = 100_000/.test(sc), 'PBKDF2 迭代次数与引擎侧 100_000 不一致')
      check(/private const val SALT_LEN = 16/.test(sc), '盐长度与引擎侧 16 字节不一致')
      check(/private const val IV_LEN = 12/.test(sc), 'IV 长度与引擎侧 12 字节不一致')
      check(/private const val TAG_LEN = 128/.test(sc), 'GCM 认证标签长度与引擎侧 128 bit 不一致')
      check(/private const val SCHEME = "datainsight"/.test(sc) && /private const val HOST = "share"/.test(sc),
        '分享链接 scheme/host 与引擎侧 datainsight://share 不一致')
      check(/PBKDF2WithHmacSHA256/.test(sc) && /AES\/GCM\/NoPadding/.test(sc), '算法名与引擎侧对不上（互操作会当场失败）')
      const base64 = /private object Base64Url[\s\S]*?private object LinkCodec/.exec(sc)
      check(!!base64 && /ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"/.test(base64[0]),
        'Base64URL 字符表不是 JS 的那一套（+→-、/→_、去填充）')
      check(/UNRESERVED = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_\.!~\*'\(\)"/.test(sc),
        '标题转义字符集与 encodeURIComponent 不一致（跨端链接会把标题解坏）')

      /* ④ 会话缓存回读必须保住条数，且键名只有一处出处。 */
      const ss = strip(`${P}/SessionStore.kt`)
      check(/const val PrefsKey = "session\.cache"/.test(ss), 'SessionStore 不再公开落盘键（AppViewModel 只能自己再抄一份）')
      const count = /private fun messageCountOf\(obj: JSONObject\): Int =[\s\S]{0,220}/.exec(ss)
      check(!!count && /obj\.has\("messageCount"\)/.test(count[0]) && /optJSONArray\("messages"\)\?\.length\(\) \?: 0/.test(count[0]),
        'messageCount 只认一种来源：缓存回读后条数归零，或引擎完整会话数不出来')
      const vm = strip(`${KT}/AppViewModel.kt`) + strip(`${KT}/AppSideState.kt`) + strip(`${KT}/AppServices.kt`) + strip(`${KT}/AppViewModelStart.kt`) + strip(`${KT}/AppSamples.kt`) + strip(`${KT}/AnalysisRunCoordinator.kt`) + strip(`${KT}/AnalysisRunCoordinatorSupport.kt`)
      check(/const val KEY_SESSION_CACHE = SessionStore\.PrefsKey/.test(vm),
        'AppViewModel 没把落盘键指回 SessionStore.PrefsKey：键名写两处，改一处就有一半读不到缓存')
      check(!/"session\.cache"/.test(vm), 'AppViewModel 自己又抄了一遍 "session.cache" 字面量（键名有两处权威）')

      /* ⑤ 那组"三组扩展只借宿主的三件东西 + 流式走 SseParser"随批 CT-1-f 整组退役：
       * 它钉的是回环 HTTP 流式执行（流段与宿主端点），两件都已真删。
       * 取代者＝无——进程内那一路不经 HTTP，没有"借宿主 baseUrl/签名/readBody"这件事。
       * 会话五件的本机接线由 session-store-parity 钉（取数位置已搬到 SessionApi.kt）。 */

      /* ⑤-1b 批 BN 第一刀：插件配置整条竖已竖切到底，端点与实现都不许回来。 */
      check(!/\/plugin-config/.test(ctx.readFile(join(ctx.repo, 'stepx/server.js'))),
        'stepx/server.js 又出现 /plugin-config：批 BN 第一刀说这条竖切干净了，端点却回来了')
      check(!existsSync(join(ctx.repo, 'stepx/lib/plugin-config.js')),
        'stepx/lib/plugin-config.js 又回到盘上：竖切到底（D3-D-057 口径 2b）不许留无人调用的实现')

      /* ⑤-2 批 I（D5-T-206）：流式正文的拼接只有一份账——原文可拼、修复只对累计文本、断流必须留痕。 */
      const acc = strip(`${P}/StreamAccumulator.kt`)
      check(/val text: String[\s\S]{0,80}get\(\) = preview \?: raw\.toString\(\)/.test(acc),
        '流式渲染不再 preview 优先：修复只对累计原文做，界面却拿片段直接画')
      check((acc.match(/damagedFlag = true/g) || []).length === 2,
        '跳号/重叠冲突不再留损伤标记：缺字的流会被画成完整报告（只剩一种断法留痕）')
      /* 批 CT-1-f：带 offset/preview 的引擎 SSE 那一路真删了，正文增量改由 core 的 bodyListener
       * 交给纯层 ChapterStream（进程内回调是有序的，不需要跳号重组）。判据意图不变——
       * "拼接只有一份账、住在纯层"——取数位置跟着搬。StreamAccumulator 那两格形状锁留着：
       * 它仍在盘上且有 JVM 样本，摘它归 T-ENGINE-PURE-ORPHAN-1（另一个原子批）。 */
      check(/val stream = ChapterStream\(\)/.test(vm),
        '分析正文的流式片段没交给纯层累计器：拼接又回到 ViewModel 的手写字符串')
      check(/stream\.accept\(delta\)/.test(vm),
        '流式回调不再把增量交给纯层累计器：正文拼接与损伤判定又回到手写字符串')

      /* ⑥ 门禁与测试面：批 G 的引擎模块要有可跑判据，且必须真的接进 gates.js。 */
      const gates = stripComments(ctx.readFile(join(ctx.repo, 'stepx/test/gates.js')))
      for (const line of [
        "run('平台件判据 infra-check.js', 'infra-check.js')",
        "run('加密分享 share-crypto-check.js', 'share-crypto-check.js')",
        "run('流式帧契约 stream-check.js', 'stream-check.js')",
        "run('模型接入自证 model-verify-check.js', 'model-verify-check.js')",
      ]) {
        if (!gates.includes(line)) bad.push(`gates.js 没接入 ${line.split("'")[3]}：这条判据写了也没人跑`)
      }
      for (const rel of [
        'stepx/test/infra-check.js', 'stepx/test/share-crypto-check.js', 'stepx/test/stream-check.js',
        'stepx/test/model-verify-check.js', 'stepx/lib/model-roles.js', 'stepx/lib/model-verify.js',
        'stepx/lib/session-store.js',
        'stepx/lib/streaming-markdown.js', 'stepx/lib/share-crypto.js',
      ]) {
        if (!existsSync(join(ctx.repo, rel))) bad.push(`${rel} 不在场：批 G 的引擎侧判据/实现没有出处`)
      }
      const infra = stripComments(ctx.readFile(join(ctx.repo, 'stepx/test/infra-check.js')))
      for (const anchor of ["require('../lib/session-store')", "require('../lib/streaming-markdown')", 'riskLevelOf', 'confirmGate']) {
        if (!infra.includes(anchor)) bad.push(`infra-check.js 少了「${anchor}」：平台件判据没覆盖到这一段`)
      }

      /* ⑦ 五个 JVM 单测必须在场、且不许引 Android/协程；关键断言各留一条。 */
      const tests = {
        'SseParserTest.kt': [/parser\.flush\(\)/, /event:/],
        'InlineMarkdownTest.kt': [/粗体里的行内代码仍是代码而不是占位符/, /insight_get_column_profile/],
        'SessionStoreTest.kt': [/messageCount/, /PrefsKey|encode\(|decode\(/],
        'ShareCryptoTest.kt': [/weTTsu7pG40FaFSbR2P_t7yhhSiS7CbBpJyo_aeQihNfYFq7JfCJ/],
        'StreamAccumulatorTest.kt': [/跳号必须留损伤标记/, /preview 优先于原文/],
      }
      for (const [name, anchors] of Object.entries(tests)) {
        const src = strip(`${T}/${name}`)
        if (!src.trim()) { bad.push(`${name} 不在场：这一段判据又退回只能上真机赌`); continue }
        if (androidImport.test(src)) bad.push(`${name} 引了 Android 类：它不是 JVM 单测了`)
        for (const re of anchors) if (!re.test(src)) bad.push(`${name} 少了关键断言 ${re}：判据退化成"文件存在"`)
      }

      return {
        ok: bad.length === 0,
        detail: bad.length === 0
          ? ['批 G 六件纯层文件零 Android 依赖；行内解析单一权威（无占位符）；加密分享参数/链接/字符集与 JS 同字；会话键与条数单出处；流式走 SseParser；流式拼接单账（preview 优先 + 断流留痕）；门禁与五个 JVM 单测在场']
          : bad,
      }
    },
  },
  {
    id: 'budget-ownership',
    title: '预算归 agent：应用侧没有工作预算常量（连接活性 / 启动等待按名单放行）',
    run: async (ctx) => {
      const bad = []
      /* ⑧ 的两类要**各自点名**：名单里是合法的活性/进程生命周期常量；
       * 名单外任何"时长"常量都是违规——不按"是不是一个数"判，按名单判。 */
      const allowed = new Set([
        'connectTimeoutMs', // 建连活性
        'HealthProbeReadTimeoutMs', // 探活（连接活性）
        'healthTimeoutMs', // 启动等待
        'healthPollMs',
        'watchdogIntervalMs',
        'restartDelayMs',
        'gracefulStopMs',
        'forcedStopMs',
      ])
      /* 只按**文件名 + 名字**放行的例外：本地平台能力（不经 agent）的等待上限。
       * 写成"这个名字到处都合法"会把守卫放松——它只在这一处是平台等待，
       * 换到运输层里就变成应用侧替 agent 决定工作预算。 */
      const allowedInFile = new Map([
        ['platform/OcrRecognize.kt', new Set(['TimeoutSeconds'])],
        /* 批 CK：这一处限的是**等人点确认**，不是等 agent 干活。D3-D-065 ① 拍板「弹窗+通知谁先点算谁、
         * 40s 超时即拒」，权威是用户那条决策而不是 agent 的心跳；它不缩短任何分析工作的预算。
         * 名字 `TIMEOUT_MS` 太通用 ⇒ 只按文件名+名字放行，换到别的件里就仍是违规（有变异钉住）。 */
        ['platform/agent/AgentActionGate.kt', new Set(['TIMEOUT_MS'])],
        /* 批 CT-1-b：Studio 站点协议的单次请求超时（登录表单 / 会话验证那一跳），权威在协议本身
         * （引擎 studio-login.js 同值 15s）。它限的是"这一步网络往返能不能在站点上走完"，
         * 不是 agent 干活的预算：这条链不跑分析、没有心跳面。只按文件名+名字放行。 */
        ['platform/studio/StudioProtocol.kt', new Set(['DEFAULT_TIMEOUT_MS'])],
        /* D3-D-063 ⑤（2026-12-05）：AMOO 屏上等待（打开页 / 侧栏 / 新对话 / 发送确认 / 答案上限）。
         * 这是**界面活性等待**，权威是厂商界面与 amoo-channel-notes §2 的实测常量（与 Plutrol 同值）；
         * agent 的预算管的是模型回合与心跳，不是「等 AMOO 把这一屏画出来」。只按文件名+名字放行。 */
        ['cap/amoo/AndroidAmooScreenPort.kt', new Set([
          'READY_TIMEOUT_MS', 'DRAWER_TIMEOUT_MS', 'FRESH_TIMEOUT_MS', 'PROMPT_TIMEOUT_MS', 'ANSWER_TIMEOUT_MS',
        ])],
        /* 2026-12-13：本机生成看门狗（2B 挂起加固）。它限的是"native 调用永不返回"的活性，
         * 不是 agent 的工作预算（D3-D-058）：5 分钟远高于任何单次生成，超时只把无限挂起变成
         * 诚实失败（取消+停用+可恢复）；权威是 records/local-llm-hang-2b-2026-12-13.md。
         * 只按文件名+名字放行，换到别的件里仍是违规。 */
        ['platform/agent/ResidentLocalLlm.kt', new Set(['DEFAULT_LOCAL_GENERATION_TIMEOUT_MS', 'generationTimeoutMs'])],
        /* 2026-12-17：远端 HTTP 单次调用硬上限（records/resume-and-jitter-hardening-2026-12-17.md）。
         * 它限的是"连接挂起永不返回"的运输层活性，不是 agent 的工作预算：15 分钟远高于任何单次调用，
         * 到点只把无限挂起变成诚实失败（上层保留断点后重试/续跑）；读超时仍为 0。
         * 只按文件名+名字放行，换到别的件里仍是违规。 */
        ['platform/agent/OpenAiCompatLlmClient.kt', new Set(['DEFAULT_CALL_TIMEOUT_MS', 'callTimeoutMs'])],
      ])
      const decl = /(?:const\s+val|private\s+val|val|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*[A-Za-z0-9_<>?]+)?\s*=\s*([0-9_]+)/g
      const param = /([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:Int|Long)\s*=\s*([0-9_]+)/g
      for (const file of ctx.sourceFiles) {
        const text = stripComments(ctx.readFile(file))
        const rel = file.slice(ctx.root.length + 1)
        for (const re of [decl, param]) {
          re.lastIndex = 0
          let m
          while ((m = re.exec(text)) !== null) {
            const name = m[1]
            if (!/timeout|deadline|wait/i.test(name)) continue
            if (allowed.has(name)) continue
            const suffix = rel.split(String.fromCharCode(92)).join('/').split('zcx/datainsight/').pop()
            if (allowedInFile.get(suffix)?.has(name)) continue
            if (Number(m[2].replace(/_/g, '')) === 0) continue // 0＝永不超时，正是本决策要的形状
            bad.push(`${rel}：${name} = ${m[2]} 是应用侧的工作预算——它的权威在 agent（D3-D-058）；` +
              `要么删掉，要么改成 0 并交给心跳/停止；活性类常量要进 facet 的名单并说明理由`)
          }
        }
      }
      /* 批 CT-1-f：钉回环 HTTP 客户端那半（读超时默认 0 / 流式 readTimeout=0 / hello+heartbeat 消费）
       * 随那两件运输层真删而退役——取代者＝无：进程内那一路没有 HTTP 连接，
       * "永不超时"这件事由 core 自己的取消信号与本机 activeClients 分槽登记承担（下面 stopAgentRun 那两格仍钉）。
       * 上面那份全树扫描（应用侧不许有工作预算常量）一字未动，它才是这条决策的主体。 */
      if (!/fun (?:AppViewModel\.)?stopAgentRun\s*\(/.test(stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt')))) {
        bad.push('没有 stopAgentRun：取消路径不存在，"永不超时"就没有出口（D3-D-058 完成判据④）')
      }
      const stopUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      if (!/Text\("停止"\)/.test(stopUi) || !/onStop/.test(stopUi)) bad.push('界面没有可见的停止入口（聊天「停止」＋onStop）：取消路径只做了一半')
      /* 另一侧：声明必须来自 agent 清单、宿主照发，客户端才有得读。 */
      const manifestPath = join(ctx.root, 'stepx/host/manifests/str-agent.json')
      const server = ctx.readFile(join(ctx.root, 'stepx/server.js'))
      const manifest = existsSync(manifestPath) ? ctx.readFile(manifestPath) : ''
      if (!/heartbeat_interval_ms/.test(manifest) || !/liveness_grace_ms/.test(manifest)) {
        bad.push('agent 清单没有声明 heartbeat_interval_ms / liveness_grace_ms：客户端要读的那个数没有权威出处')
      }
      if (!/liveness:\s*registry\.liveness\(\)/.test(server)) bad.push('/health 不再交出 liveness：声明面与观测面断了一处')
      if (!/startHeartbeat\(/.test(server)) bad.push('流式通道不再发心跳：agent 不交状态时客户端没法判活')

      /* ⑤⑥：四格监控（状态/进度/已耗时/预算）只读 agent 自报，应用侧不新增预算常量。 */
      const inProc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessReports.kt'))
      const hostSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt'))
      const cardParts = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt'))
      if (!/loop = loopOf\(run\.agentTrace/.test(inProc)) bad.push('进程内报告不读 agent 轨迹：状态/进度/预算/耗时四格又空')
      if (!/agentTrace = result\.agentTrace/.test(hostSrc) || !/elapsedMs = elapsedMs/.test(hostSrc)) bad.push('AgentHost 不再交轨迹/耗时：四格失去读数')
      if (!/预算 未自报/.test(cardParts)) bad.push('报告卡把未自报的预算编成数字：agent 没自报上限时不许写 0 步')

      return {
        ok: bad.length === 0,
        detail: bad.length
          ? bad
          : ['应用侧工作预算常量：0 处（仅运输层单次调用硬上限 15 分钟，读超时默认 0 靠取消/心跳）',
            `活性/启动等待名单：${allowed.size} 个名字各自点名（建连 / 探活 / 启动 / 看门狗 / 重启间隔 / 停机两档）`,
            `文件限定例外：${allowedInFile.size} 处 / ${[...allowedInFile.values()].reduce((n, s) => n + s.size, 0)} 个名字（本地平台等待、用户确认期限——只在那一个文件里合法，换文件仍红）`,
            '取消与断供各有出口：stopAgentRun ＋聊天「停止」（进程内那一路由取消位与本机停止槽位承担）',
            '声明权威在 agent 清单，PC 侧契约夹具的 /health 与 startHeartbeat 两处照发（设备内运行面已退役）',
            '四格监控：agent 轨迹步数/停因 + 本机耗时；预算上限未自报时不编（报告卡念「未自报」）'],
      }
    },
  }
  ]
}
