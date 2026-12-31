/* 自动拆分自 ci-probe.mjs：evidence-ops 域的静态判据（13 条）。 */
export function createEvidenceOpsChecks(env) {
  const { createHash, createRequire, existsSync, join, pathToFileURL, readFileSync, readdirSync, spawnSync, stripComments } = env
  return [
  {
    id: 'dataset-menu-parity',
    title: '批 CL：数据集卡「更多动作」的驱动期望与界面实际同源——界面砍了一项而驱动还等三项，不许再被 skip-group 掩盖成半红基线',
    run: (ctx) => {
      const dc = stripComments(ctx.read('device-check.mjs'))
      const ui = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const bad = []
      /* 立案形状：批 BP 第三刀删了「用单条能力」，而 device-check 的 MENU_ACTIONS 仍等三项。
       * 那一格此后每轮走 [skip-group]「前台不是本应用」⇒ 红被采集失效掩盖着，直到批 CL 现读才发现。
       * 所以这把尺子问的是**两侧项数与字面量同源**，不是"驱动自己长得对不对"。 */
      const m = /const MENU_ACTIONS = \[([^\]]*)\]/.exec(dc)
      if (!m) bad.push('device-check 里读不到 MENU_ACTIONS（菜单期望的唯一出处搬家了，这把尺子要跟着搬）')
      const expected = m ? m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean) : []
      const menus = (ui.match(/CardActionsMenu\(/g) || []).length
      // fail-closed：多于一处菜单时不许猜哪一处是这本账的对象，当场判红要求改取法。
      if (menus !== 1) bad.push(`DatasetsScreen.kt 里有 ${menus} 处 CardActionsMenu，这把尺子只认一处；多了要改取法而不是让它静默数错`)
      const conditionalRead = ui.includes('"阅读原文"') && /if \(dataset\.proseChars > 0\) CardAction\(/.test(ui)
      const actual = (ui.match(/CardAction\(/g) || []).length - (conditionalRead ? 1 : 0)
      if (menus === 1 && expected.length !== actual) {
        bad.push(`驱动期望 ${expected.length} 项（${expected.join(' / ') || '空'}）而界面菜单实际 ${actual} 项：两侧不同源`)
      }
      if (conditionalRead && !ui.includes('if (dataset.proseChars > 0)')) {
        bad.push('「阅读原文」不再是正文材料专属条件动作：纯表格会出现不可用入口')
      }
      const at = ui.indexOf('CardActionsMenu(')
      const region = at < 0 ? '' : ui.slice(at)
      for (const label of expected) {
        if (menus === 1 && !region.includes(`"${label}"`)) bad.push(`驱动期望菜单里有「${label}」，界面菜单区读不到这个字面量`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [`菜单两侧同源：驱动期望 ${expected.length} 项 = 界面 CardAction ${actual} 项（${expected.join(' / ')}）；CardActionsMenu 一处${conditionalRead ? '；阅读原文为正文专属条件动作' : ''}`],
      }
    },
  },
  {
    id: 'dataset-authority',
    title: '批 CT-0a：数据权威只有一处——清单/导入/删除/样例/导出取行吃沙箱，引擎只拿"报告时按需导入的临时副本"，编号翻译只发生在引擎边界与落地处',
    run: (ctx) => {
      /* 立案形状（CS-a 十四条现读账）：拔 Node 运行面之前七条数据动作必须逐条有归宿，
       * 否则 CT-1 当天"数据集"这项保留功能当场归零。归宿件（DatasetSandbox / NodeDatasetMigration）
       * 早就建好且有 JVM 测试，差的是**没人调用**——所以这一格钉的是调用点，不是"类存在"。
       * 双写是这里最坏的形状：两处权威就是 D5-T-230 / D5-T-237 记过两次的那一族。 */
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppContainer.kt'))
      const ui = stripComments((ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt') + ctx.read('app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt')))
      const bad = []
      const count = (s, needle) => s.split(needle).length - 1
      const actionWiring = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/actions/ActionController.kt'))
      // ① 引擎数据方法的残留清点：批 CT-1-f 之后**七条全部归零**——最后两条
      //    （insight_import_table 的临时副本、insight_get_column_profile 的列画像）也在本批换成本机供给：
      //    报告原料直接读沙箱，列画像由 core 的 summarize 现算（ColumnProfiles）。
      //    这里仍然逐条数次数而不是认"没有引擎"：长回任何一条就是第二权威入口。
      for (const [method, want] of [
        ['insight_list_datasets', 0], ['insight_delete_dataset', 0], ['insight_list_rows', 0],
        ['insight_import_table', 0], ['insight_export_table', 0], ['insight_get_column_profile', 0],
      ]) {
        const got = count(vm, `"${method}"`)
        if (got !== want) bad.push(`ViewModel 里 "${method}" 现读 ${got} 处（应 ${want}）：多了就是第二权威入口，少了就是这条动作没了归宿`)
      }
      // ② 沙箱构造点唯一、目录与引擎分家、迁移只跑一处、导入三个入口都进沙箱
      if (count(vm, 'DatasetSandbox(File(') !== 1) bad.push('沙箱构造点不唯一：两处构造就是两份权威')
      /* 2026-11-23：根改为 `filesDir.canonicalPath`（`/data/user/0` 与 `/data/data` 互为别名，
       * 而 SandboxPaths 的逃逸守卫拒符号链前缀——全新安装实机现场）。断言本义不变：
       * 根仍由 filesDir(±canonical) + SANDBOX_DIR 构造；别处拼路径仍然算绕过。 */
      if (!/DatasetSandbox\(File\((?:getApplication<Application>\(\)|application)\.filesDir(?:\.canonicalPath)?, (?:AppViewModel\.)?SANDBOX_DIR\)\)/.test(vm)) {
        bad.push('沙箱不再落在 SANDBOX_DIR：目录常量被绕过，"与引擎分家"就成了注释')
      }
      if (/const val SANDBOX_DIR = "data"/.test(vm)) bad.push('SANDBOX_DIR 指到引擎的 data 目录：同根就是双写')
      if (count(vm, 'NodeDatasetMigration.migrate(') !== 1) bad.push('迁移调用点不唯一（或没了）：搬一次与搬多次是两回事')
      if (count(vm, 'host.runImport(') !== 5 || count(vm, 'host.runImportMixed(') !== 2 ||
        count(actionWiring, 'executeImport(') !== 1 || count(actionWiring, 'executeImportMixed(') !== 1 ||
        count(vm + actionWiring, 'sandbox.import(') !== 1 ||
        count(vm + actionWiring, 'sandbox.importProse(') !== 1 || count(vm + actionWiring, 'sandbox.importMixed(') !== 1) {
        bad.push(`导入入口未经统一执行器或沙箱写入点不唯一：runImport=${count(vm, 'host.runImport(')} / runImportMixed=${count(vm, 'host.runImportMixed(')} / table=${count(vm + actionWiring, 'sandbox.import(')} / prose=${count(vm + actionWiring, 'sandbox.importProse(')} / mixed=${count(vm + actionWiring, 'sandbox.importMixed(')}`)
      }
      // ③ 编号翻译：批 CT-1-f 之后**这一层不存在了**——沙箱 id 就是唯一编号，报告与答复都直接用它。
      //    判据意图不变（"追问归属不许对不上号"），改钉反向：不许再长出第二套编号与翻译点。
      if (/\b(?:engineDatasetId|engineCopyId|engineRowId)\b/.test(vm)) bad.push('引擎临时副本编号又长回来了：运行面已退役，两套编号就是两处权威（D5-T-230 / T-237 那一族）')
      if (count(vm, '+ ("datasetId" to ') !== 0) bad.push('又出现发往别处的编号翻译：本机这一路不需要翻译层')
      if (!/datasetId = report\.datasetId,\s*\n\s*datasetName = report\.datasetName,/.test(vm)) bad.push('追问答复没沿用报告那份编号与表名：追问会被误拒成"不是当前这轮选择的产物"')
      // ④ 通用 exec 通道退休：它没有别的调用者，留着就是绕过沙箱的后门
      if (/fun (?:AppViewModel\.)?runAbility\(/.test(vm)) bad.push('runAbility 又回来了：通用 exec 通道是第二权威的入口')
      // ⑤ 列画像的原料就是沙箱那份数据本身（批 CT-1-f：core 的 summarize 现算，不再要临时副本）
      if (!/val dataset = host\.loadRoleDataset\(tag\.datasetId\)/.test(vm) || !/sandbox\.load\(datasetId\)/.test(vm)) bad.push('列画像不再读沙箱那份数据：原料换了出处，数字就会与报告分叉')
      if (!/ColumnProfiles\.of\(summarize\(dataset\)\)/.test(vm)) bad.push('列画像不再由本机现算（ColumnProfiles + core summarize）：这一格又回去依赖引擎了')
      // ⑥ 迁移失败要说话：状态字段与界面显示路径都在
      if (!/datasetMigrationNote/.test(vm) || !/val migrationNote = state\.datasetMigrationNote/.test(ui) || !/NoteBanner\(migrationNote\)/.test(ui)) {
        bad.push('迁移失败的说明没有显示路径：把"没搬成"演成"本机没有数据"是归因污染')
      }
      /* ⑨ 读不出的记录要有出路（D7 `T-SANDBOX-ORPHAN-DEADEND-1` 的①+②形）：这类记录不进清单，
       * 于是数据集页写「本机还没有数据集」，而导入那句只说"拒绝自动淘汰"——用户撞上的现象是
       * "库从此导不进去，应用一个字不说为什么"。既有设计"有损坏件时不接受新件、原件一件不动"本批不动
       * （`DatasetSandboxTransactionTest` 两处钉着，反它要另立一批并写代价），
       * 这里钉的是**文案与实际拦截面逐字对齐**与**界面上那条出路**。 */
      if (!/dataProblems/.test(vm)) bad.push('ViewModel 不再交回读不出的记录清单：沙箱把这类记录折进 problems，界面上就成了"本机没有数据"')
      /* P2.5：loadDatasets 改走 domain use case；锚点从 `summaries.first.second` 迁到领域清单的 problems 映射，
       * 意图不变（读不出的记录必须交进状态）。 */
      if (!/dataProblems = summaries\.problems\.map \{ DatasetProblem\(it\.file, it\.reason\) \}/.test(vm)) {
        bad.push('loadDatasets 不再把 problems 交进状态：清单读了却没人看，等于没读')
      }
      if (!/fun (?:AppViewModel\.)?deleteProblemRecord\(/.test(vm)) bad.push('出路那颗动作没有实现：「请先处理」在没有处理入口的界面上是一句空话')
      if (!/if \(state\.dataProblems\.isNotEmpty\(\)\)/.test(ui) || !/onDeleteProblem\(/.test(ui)) {
        bad.push('数据集页不摊开读不出的记录或没有「清掉这一件」：把"永久导不进去"演成"本机没有数据"')
      }
      if (!/DestructiveWording\.clearProblemRecord\(/.test(ui)) bad.push('确认句写在界面里而不是纯层表：别处会再写一套（DestructiveWording 的既有口径）')
      if (!/fun clearProblemRecord\(/.test(stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/DestructiveWording.kt')))) {
        bad.push('DestructiveWording 里没有清掉那一件的措辞：读不出的东西不许在确认句里被假装读得到')
      }
      // ⑦ 临时副本点名排除：批 CT-1-f 之后**不再产生临时副本**，登记点随 engineCopyOf 一起退役。
      //    沙箱侧那条"迁移跳过点名过的件"留着（历史副本可能还在盘上），下面那格仍钉。
      if (/markEngineTemp/.test(vm)) bad.push('又在登记引擎临时副本：运行面已退役，这一格没有生产者，留着就是假账')
      const sb = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/dataset/DatasetSandbox.kt'))
      if (!/if \(id in tempIds\)/.test(sb)) bad.push('迁移不再跳过点名过的临时副本：删光沙箱再重启，空态会被引擎旧副本顶掉')
      /* ②形：那句"有损坏件时导入被拒"的文案必须点名**导入**（`sb` 在上面才声明，所以这一对检查跟在这里）。 */
      if (/拒绝自动淘汰；请先处理/.test(sb)) bad.push('导入被拒那句又回到"拒绝自动淘汰"：实际拦的是导入，文案必须说导入（②形）')
      if (!/这一轮导入被拒绝/.test(sb)) bad.push('那句文案不再点名"导入被拒绝"：用户按字面会去找淘汰，而不是去找清掉这一件的入口')
      /* ⑧ 冷启动的清单与目录不许挂在引擎健康那一支上（2026-11-12 设备现场）：这台专用模拟器的 node
       * 运行时缺 `libz.so.1`，看门狗第 8~12 轮全数退出 ⇒ 引擎永不"就绪" ⇒ `pollEngine` 里那句
       * `if (health != null)` 从没成立，数据集页写着「本机还没有数据集」而盘上有三份记录，
       * 要等用户点一次导入才读得出来。⑥ 说的是"把没搬成演成本机没有数据"，这一格是它的镜像：
       * **把引擎没起演成本机没有数据**。权威在本机就不该被引擎的可用性闸住（批 CT-0a 同一条理由），
       * 而 CT-1-f 拔掉运行面之后，这一格就是从"偶发现场"变成"永久形状"的那道闸。 */
      const initBlock = /\n    init \{[^\n]*\}/.exec(vm)
      const startBody = /internal fun AppViewModel\.startViewModel\(\) \{([\s\S]*?)\n\}/.exec(vm)?.[1] ?? ''
      const initSrc = initBlock ? (initBlock[0] + '\n' + startBody) : ''
      if (!initBlock) {
        bad.push('读不到 AppViewModel 的 init 块：这一格的前提没了，不折成通过')
      } else {
        if (!/loadDatasets\(/.test(initSrc)) {
          bad.push('init 里没有 loadDatasets：数据集清单只在引擎健康那一支加载 ⇒ 引擎起不来时盘上有数据而界面说「本机还没有数据集」')
        }
        if (!/loadCatalog\(\)/.test(initSrc)) bad.push('init 里没有 loadCatalog：能力目录同样被引擎的可用性闸住')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['数据权威单点：引擎数据方法残留清点符合 · 沙箱/迁移/导入调用点唯一 · 编号翻译两处发两处收 · 通用 exec 通道已退休', '冷启动不等引擎：清单与目录在 init 里各加载一次（引擎没起也不能把盘上的数据演成空库）'],
      }
    },
  },
  {
    id: 'local-file-import',
    title: '批 CT-0b：文件导入的判定树整棵搬进本机——顺序、名册、拒答、口径数字与引擎两侧各比一遍，基准与夹具同一批，导入路径不再问引擎，对账逐格不比摘要',
    run: (ctx) => {
      /* 立案形状：CT-0a 之后"从文件导入"是最后一处仍让引擎产数据的入口，而引擎那棵判定树
       * (`stepx/lib/table-formats.js:parseTableFile`) 比"按扩展名分派"宽得多：魔数先于扩展名、
       * zip 按包内部件认格式、扩展名不可信时让内容认一次、不认识的一律给"支持哪些"那句。
       * 少任何一档都不会报错——它只会换一种错法：改名成 .csv 的 PDF 被当文本硬解、GBK 的 CSV
       * 解出一串替换字符然后"分析成功"、10002 行的 Excel 静默多带两行进数据集。
       * 所以这一格不做"看起来还在"的存在性检查，而是拿引擎当**活的对照**：名册与三个数字
       * 从引擎模块现读，再与 Kotlin 侧逐条比。引擎退役（CT-1）时这一格要跟着搬口径，不是删掉。 */
      const dir = 'app/src/main/java/zcx/datainsight/platform/dataset/'
      const imp = stripComments(ctx.read(dir + 'LocalTableImport.kt'))
      const names = stripComments(ctx.read(dir + 'LocalImportFormats.kt'))
      const sup = stripComments(ctx.read(dir + 'LocalTextSupport.kt'))
      const txt = stripComments(ctx.read(dir + 'LocalTextTables.kt'))
      const cap = stripComments(ctx.read(dir + 'ImportRowCap.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const test = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/LocalImportParityTest.kt'))
      const req = createRequire(join(ctx.repo, 'stepx', 'test', 'ci-probe-anchor.js'))
      const TF = req(join(ctx.repo, 'stepx/lib/table-formats.js'))
      const bad = []
      const count = (s, needle) => s.split(needle).length - 1
      const where = (needle) => [imp, names, sup, txt, cap].some((s) => s.includes(needle))
      let baseCount = 0, fixCount = 0, errorCount = 0, divCount = 0
      // ① 判定树的档与**顺序**：三条前置检查排在分派之前，魔数排在扩展名之前
      for (const [shape, why] of [
        ['require(bytes.isNotEmpty())', '空文件不再先拒'],
        ['require(bytes.size.toLong() <= MAX_FILE_BYTES)', '体积上限不再是抛出的直接条件（常量还在但没人判）'],
        ['startsWith(bytes, PDF_MAGIC)', 'PDF 魔数不再先于扩展名判：改名成 .csv 的 PDF 会被当文本硬解'],
        ['startsWith(bytes, OLE_MAGIC)', 'OLE 魔数不再先于扩展名判：旧 xls / WPS .et 会被当文本硬解'],
        ['if (LocalImportFormats.looksLikeZip(bytes)) return zipTable(bytes, ext, sheetNotes)', 'zip 不再按包内部件认格式：改名的 xlsx 掉进文本分派'],
        ['if (ext == "fods") {', 'fods 那一档不在了'],
        ['ext in LocalImportFormats.JSON_EXT', 'JSON 扩展名档不在了'],
        ['ext in LocalImportFormats.HTML_EXT', 'HTML 扩展名档不在了'],
        ['ext in LocalImportFormats.MD_EXT', 'Markdown 扩展名档不在了'],
        ['else -> byContent(ext, decoded)', '未知扩展名不再交给内容识别与兜底：直接抛或当 CSV 糊'],
        ['minOf(4096, body.length)).contains(Char(0))', 'NUL 检查不在了：二进制冒充文本会被当分隔文本'],
        ['文件里没有可解析的内容（空文件或只有空白字符）', '纯空白那档的拒答换了话'],
        ['require(legacy) { LocalImportFormats.hintFor(ext) }', '不认识扩展名不再给"支持哪些"，而是拿分隔文本硬解'],
      ]) {
        if (!where(shape)) bad.push(`判定树缺档：${shape} —— ${why}`)
      }
      const ORDER = [
        'require(bytes.isNotEmpty())', 'require(bytes.size.toLong() <= MAX_FILE_BYTES)',
        'startsWith(bytes, PDF_MAGIC)', 'startsWith(bytes, OLE_MAGIC)',
        'if (LocalImportFormats.looksLikeZip(bytes))', 'if (ext == "fods")',
        'ext in LocalImportFormats.JSON_EXT', 'else -> byContent(ext, decoded)',
      ]
      const at = ORDER.map((s) => imp.indexOf(s))
      if (at.some((i) => i < 0)) bad.push('判定树顺序锚点读不到：这一格的前提没了，不折成通过')
      else if (at.some((v, i) => i > 0 && v <= at[i - 1])) bad.push('判定树的顺序变了：魔数必须在扩展名之前、zip 必须在按扩展名分派之前')
      // ② zip 内部件那一族：五种部件各一条，认不出来的给引擎那句原话。
      //    钉子必须带 `-> 那一支动作`：只数 `"…" in found` 的话，把条件里的变量换个名（found→foundX）
      //    这种"条件还在、认的对象已经不是这一份"的形状会照样绿——而那正是本档要避免的缺陷。
      for (const [entry, why] of [
        ['"xl/workbook.xml" in found -> {', 'xlsx 不再按包内部件认'],
        /* T3-b2b：docx 分支从单行变块（多表点名）——锚随形状更新，仍钉"按部件认 + 交 vendor 解析"。 */
        ['"word/document.xml" in found -> {\n                val notes = buildList {\n                    if (sheetNotes) {', 'docx 不再按包内部件认'],
        ['fromTable(parseDocxTables(stream(), ZipBudget.DEFAULT_MAX_BYTES), "docx", notes)', 'docx 不再交 vendor 解析（或丢了多表点名入口）'],
        ['"content.xml" in found && "META-INF/manifest.xml" in found -> fromTable(parseOdsFirst(stream()), "ods")', 'ods 不再要求两件齐（引擎就是两件齐才认）'],
        ['"ppt/presentation.xml" in found -> error(LocalImportFormats.hintFor("pptx"))', 'pptx 那档拒答没了：幻灯片会被当表格解'],
        ['"Index/Document.iwa" in found || ext == "numbers" -> error(LocalImportFormats.hintFor("numbers"))', 'Numbers 那档拒答没了'],
        ['这个 zip 包不是可识别的表格文件（既不是 xlsx / ods，也不是 docx）', '认不出来的 zip 不再给引擎那句'],
      ]) {
        if (count(imp, entry) !== 1) bad.push(`zip 分派缺档（现读 ${count(imp, entry)} 处，应 1）：${entry.slice(0, 52)} —— ${why}`)
      }
      // ③ 三处复用各有出处：vendor 四件（这批让它们第一次有生产调用点）、core 的 Csv、落盘的 StrictDatasetCsv
      for (const [callee, why] of [
        ['parseXlsxBook(stream())', 'xlsx 不用暂抄件'],
        ['parseOdsFirst(stream())', 'ods 不用暂抄件'],
        ['parseFlatOds(', 'fods 不用暂抄件'],
        ['parseDocxTables(stream()', 'docx 不用暂抄件'],
        ['runCatching { Csv.parseDelimited(body) }', 'CSV/TSV 不再复用 core 的移植件：分隔符判定自己写一份就会分叉'],
      ]) {
        if (count(imp, callee) !== 1) bad.push(`复用出处不符：${callee} 现读 ${count(imp, callee)} 处（应 1）—— ${why}`)
      }
      // ③b S4-A：空表跳过（差异账 `empty-first.xlsx` 那条的关闭）——挑表口径只有一处，
      //     跳过说明是事实（引擎对同一份字节也这么说），不许被多表提示的开关一起收起来。
      const xp = stripComments(ctx.read('app/src/main/java/zcx/datainsight/vendor/stragent/XlsxParser.kt'))
      for (const [src, need, why] of [
        [xp, 'sheets.indexOfFirst { it.table.columns.isNotEmpty() && it.table.rows.isNotEmpty() }', '挑表口径不再是"表头 + ≥1 行数据"：首表只有表头的文件会被当有数据'],
        [xp, 'fun XlsxBook.pickedOrThrow()', '取表入口不在了：调用方会各写一份"没有数据"的话术'],
        [xp, '的数据部件缺失，这个文件可能已损坏', '缺工作表部件不再报人话：坏文件会悄悄退成"没有工作表"'],
        [xp, 'val width = cleaned.maxOf { it.size }', '列宽不再按最宽行取：ragged 的尾列会被表头宽裁掉（T-IMPORT-UNCOVERED-1 ②）'],
        [imp, 'if (book.selected > 0) add("工作表「${book.sheets.first().name}」是空的，改读「${picked.name}」")', '跳过空表那句说明没了，或措辞不再按引擎那句说'],
        [imp, 'if (sheetNotes && book.sheets.size > 1) {', '多表提示的开关条件变了：单表会长提示，或该说的不说'],
      ]) {
        if (count(src, need) !== 1) bad.push(`S4-A 空表跳过缺格（现读 ${count(src, need)} 处，应 1）：${need.slice(0, 46)} —— ${why}`)
      }
      if (count(vm, 'StrictDatasetCsv.encode(table.columns, table.rows)') !== 1) bad.push('本机解析的表没经 StrictDatasetCsv 编码：绕过它就是幂等与编码口径的第二出处')
      if (count(imp, 'LocalTextSupport.finalizeTable(') !== 1) bad.push('分隔文本不再过引擎那个 finalize：补宽/去重/丢空行就会有第二套口径')
      // ④ 名册与三个数字：拿引擎模块现读，两侧各数一遍
      const tfSrc = ctx.readFile(join(ctx.repo, 'stepx/lib/table-formats.js'))
      const ktSet = (src, name) => {
        const m = new RegExp(`val ${name} = setOf\\(([^)]*)\\)`).exec(src)
        return m ? m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean) : null
      }
      // 那四张扩展名表引擎没有 export（只导出了 parseTableFile 等）：从**它自己的源码**现读，
      // 而不是在这里抄一份"我以为的引擎"——抄来的那一份改了引擎也不会红。
      const engineSet = (name) => {
        const m = new RegExp(`const ${name} = new Set\\(\\[([^\\]]*)\\]\\)`).exec(tfSrc)
        return m ? m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean) : null
      }
      for (const [kt, engineName] of [['TEXT_EXT', 'TEXT_EXTENSIONS'], ['JSON_EXT', 'JSON_EXTENSIONS'], ['HTML_EXT', 'HTML_EXTENSIONS'], ['MD_EXT', 'MD_EXTENSIONS']]) {
        const mine = ktSet(names, kt)
        const fromEngine = engineSet(engineName)
        if (!mine) { bad.push(`${kt} 在本机读不到：名册少了档，扩展名会静默掉进兜底`); continue }
        if (!fromEngine) { bad.push(`${engineName} 在引擎源码里读不到：两侧比的前提没了，不折成通过`); continue }
        if (mine.slice().sort().join(',') !== fromEngine.slice().sort().join(',')) {
          bad.push(`${kt} 本机 [${mine.join(',')}] ≠ 引擎 [${fromEngine.join(',')}]：一侧放宽就是悄悄换口径`)
        }
      }
      const legacyEngine = (() => {
        const m = /\[('slk'[^\]]*)\]/.exec(tfSrc)
        return m ? m[1].split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean) : null
      })()
      const legacyMine = ktSet(names, 'LEGACY_DELIMITED')
      if (!legacyMine) bad.push('LEGACY_DELIMITED 读不到：slk/prn/dbf/dif 那一档没人管')
      else if (!legacyEngine) bad.push('引擎那串历史扩展名读不到：两侧比的前提没了，不折成通过')
      else if (legacyMine.join(',') !== legacyEngine.join(',')) {
        bad.push(`历史扩展名那一档本机 [${legacyMine.join(',')}] ≠ 引擎 [${legacyEngine.join(',')}]`)
      }
      const ktInput = (/val INPUT_EXT = listOf\(([\s\S]*?)\)/.exec(names) ?? [])[1]
      const ktList = ktInput ? ktInput.split(',').map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean) : []
      const engineList = (TF.INPUT_FORMATS || []).map((f) => f.ext)
      const localExts = new Set(ktList.flatMap((row) => row.split(' / ')))
      const missingLegacy = engineList.filter((row) => row.split(' / ').some((ext) => !localExts.has(ext)))
      if (missingLegacy.length) bad.push(`支持清单漏掉既有输入档：${missingLegacy.join('、')}——那句"支持哪些"会给用户一个错的下一步`)
      const ktDeferred = [...names.matchAll(/Triple\("([^"]+)", "([^"]+)", "([^"]+)"\)/g)].map((m) => m.slice(1, 4).join('|'))
      const engineDeferred = (TF.DEFERRED_INPUTS || [])
        .filter((d) => d.ext.split(' / ').every((ext) => !localExts.has(ext)))
        .map((d) => `${d.ext}|${d.reason}|${d.action}`)
      if (ktDeferred.join('\n') !== engineDeferred.join('\n')) {
        bad.push(`延后名单与引擎不逐字一致（本机 ${ktDeferred.length} 条／引擎仍延后 ${engineDeferred.length} 条）：拒答话术就是用户的下一步`)
      }
      const material = stripComments(ctx.read(dir + 'LocalMaterialImport.kt'))
      const decision = stripComments(ctx.read(dir + 'ImportDecision.kt'))
      for (const [needle, why] of [
        ['"pdf" -> pdf(bytes)', 'PDF 没接统一材料解析'],
        ['"doc" -> doc(bytes)', '旧版 DOC 没接统一材料解析'],
        ['"ppt" -> ppt(bytes)', '旧版 PPT 没接统一材料解析'],
        ['"pptx" -> pptx(bytes)', 'PPTX 没接统一材料解析'],
        ['"xlsx", "xlsm" -> xlsx(bytes)', 'XLSX/XLSM 没接统一材料解析'],
        ['LocalMaterialImport.parse(name, bytes)', '材料格式没走统一解析入口'],
      ]) if (!material.includes(needle) && !decision.includes(needle)) bad.push(why)
      const materialTest = stripComments(ctx.read('app/src/test/java/zcx/datainsight/platform/dataset/LocalMaterialImportTest.kt'))
      const materialTestLower = materialTest.toLowerCase()
      for (const anchor of ['pdf', 'doc', 'pptx', 'xlsx', '混合']) {
        if (!materialTestLower.includes(anchor.toLowerCase())) bad.push(`多格式材料测试缺少 ${anchor} 样本`)
      }
      /* 文档全内容链：DOCX 不能只把最大表之外的段落当全文；混合材料也不能在 Agent 分流处
       * 把 Dataset.text 静默丢掉。三处接线 + 图片 OCR + QA 探针各有一把静态锁。 */
      const proseImport = stripComments(ctx.read(dir + 'LocalTextImport.kt'))
      const docxText = stripComments(ctx.read(dir + 'DocxTextExtractor.kt'))
      const docxImages = stripComments(ctx.read(dir + 'DocxImages.kt'))
      const docxOcr = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ocr/DocxImageOcr.kt'))
      const datasetController = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt'))
      const reportPolicy = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ReportMaterialPolicy.kt'))
      const agentHost = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt'))
      const qaManifest = ctx.read('app/src/qa/AndroidManifest.xml')
      if (!docxText.includes('cellParagraphs.add(value)') || !docxText.includes('if (inParagraph && inText) paragraph.append(ch, start, length)')
        || !docxText.includes('rows.add(row.joinToString(" | "))')) {
        bad.push('DOCX 全文抽取又跳过表格内段落：用户方案会退回只分析最大表之外的正文')
      }
      if (!proseImport.includes('已提取全部正文与表格文字（含页眉/页脚/脚注，表格逐行保留）')) {
        bad.push('DOCX 全文回执不再说明表格文字已保留：内容覆盖边界没有出口')
      }
      if (!docxImages.includes('fun referenced(') || !docxImages.includes('r:(?:embed|id)=')) {
        bad.push('DOCX 引用图片提取不在场：内嵌图会静默消失')
      }
      if (!docxOcr.includes('OcrRecognize.recognize(') || !docxOcr.includes('skippedByCap')) {
        bad.push('DOCX 图片 OCR 或失败/上限计数不在场：读不出的图会被假装成完整材料')
      }
      if (!datasetController.includes('DocxImageOcr.append(app, bytes, text)')) {
        bad.push('DOCX 图片 OCR 没接进用户导入路径：探针有实现但产品吃不到')
      }
      if (!reportPolicy.includes('dataset.text == null') || !reportPolicy.includes('AgentEngine.CLASSIC')) {
        bad.push('文本/混合材料路由不在场：Agent 引擎会继续只读表格 brief')
      }
      if (!agentHost.includes('ReportMaterialPolicy.route(') || !agentHost.includes('ReportMaterialPolicy.REASON')) {
        bad.push('AgentHost 没接全文路由或没有可见回落原因：设置选了 Agent 但正文被静默丢掉')
      }
      if (!qaManifest.includes('.DocumentAnalysisProbeActivity')) {
        bad.push('QA 文档分析探针没注册：真实 DOCX 全文链没有可复跑入口')
      }
      for (const [name, kt, want, why] of [
        ['MAX_FILE_BYTES', (/const val MAX_FILE_BYTES = (\d+)L \* 1024 \* 1024/.exec(imp) ?? [])[1], TF.MAX_FILE_BYTES / 1048576, '导入体积上限'],
        ['MAX_COLUMNS', (/const val MAX_COLUMNS = (\d+)/.exec(sup) ?? [])[1], TF.MAX_COLUMNS, '列数上限'],
        ['MAX_ROWS', (/const val MAX_ROWS = ([\d_]+)/.exec(cap) ?? [])[1]?.replace(/_/g, ''), TF.MAX_ROWS, '行数上限'],
      ]) {
        if (String(kt) !== String(want)) bad.push(`${why}：本机 ${kt ?? '读不到'} ≠ 引擎 ${want}（改它要先重冻基准，不是改这里一个数）`)
      }
      // ⑤ 那几个会改变那张表的语义：包裹字段名单、补宽列名、布尔文本、简单值数组、行上限告警措辞
      const wrap = (/private val WRAP_KEYS = listOf\(([^)]*)\)/.exec(txt) ?? [])[1]
      const wrapKeys = wrap ? wrap.split(',').map((s) => s.trim().replace(/^"|"$/g, '')) : []
      const WANT_WRAP = ['rows', 'data', 'records', 'items', 'list', 'result']
      if (wrapKeys.join(',') !== WANT_WRAP.join(',')) bad.push(`包裹字段名单现读 ${wrapKeys.join(',') || '(空)'} ≠ 引擎那六字 ${WANT_WRAP.join(',')}`)
      if (!txt.includes('从包裹字段 $key 里取数组')) bad.push('包裹命中不再记 note：用户看不出这张表是从哪个字段里取的')
      if (count(sup, '"列$it"') !== 1 || count(sup, '"列${index + 1}"') !== 1) bad.push('补宽列或空列名的缺省不再是"列N"：列名换了，用户看到的表头就换了')
      if (!sup.includes('if (value) "TRUE" else "FALSE"')) bad.push('对象数组的布尔不再给 TRUE/FALSE（引擎那套），同一份 json 换面前后会出现两种单元格')
      if (!sup.includes('"[object Object]"')) bad.push('二维数组里的嵌套对象不再给 [object Object]：那是引擎 String() 的结果，不是我们写错')
      if (!txt.includes('已按单列「值」导入')) bad.push('顶层简单值数组那一档没了：引擎按单列「值」导入，本机报错就是少一档')
      if (!txt.includes('-{3,}')) bad.push('Markdown 分隔行不再要求三段横线（引擎认 -{3,}，core 那份认 -{2,}）')
      if (txt.includes('-{2,}')) bad.push('Markdown 分隔行出现 -{2,}：那是上游 core 的口径')
      if (!txt.includes('colspan') || !txt.includes('rowspan') || !txt.includes('表格含纵向合并单元格')) bad.push('合并单元格不再处理：colspan 展开与 rowspan 告警是引擎的两条行为')
      if (count(cap, '源表共 $total 行，按上限只导入前 $kept 行') !== 1) bad.push('行上限告警的措辞不再只住一处：两处各写一遍迟早漂开')
      if (!imp.includes('文件按 ${decoded.encoding} 解码（不是 UTF-8）')) bad.push('非 UTF-8 那条解码告警没了：utf16le / gb18030 两份基准各钉着它')
      // ⑤b 两条"看着更像修好了"的形状：列序回到 keys()、或 finalize 顺手截一刀
      if (!txt.includes('LocalJsonSource.objectKeys(') || txt.includes('.keys()?.forEach')) {
        bad.push('对象数组的列序又交给 org.json 的 keys()：那是 HashMap 顺序，与文件无关——同一份 json 会得到两种列序')
      }
      if (!sup.includes('ImportRowCap.noteOf(') || sup.includes('ImportRowCap.cap(')) {
        bad.push('finalize 那一刀换成 cap：json / html / markdown 会被截，而引擎那三档只在解析器内部截（现量 10002 个对象的 json 原样给回）')
      }
      if (!imp.includes('ImportRowCap.cap(')) bad.push('二进制那一族不再补行上限那一刀：vendor 暂抄件自己不截，10002 行的 Excel 会静默全进')
      // ⑥ 基准与夹具两侧各数一遍 + 出处登记
      const baselinePath = join(ctx.android, 'app/src/test/resources/import-baseline/baseline.json')
      if (!existsSync(baselinePath)) {
        bad.push('引擎冻结基准不在场：这一批的验收口径没了出处，只剩"我以为它该长什么样"')
      } else {
        const meta = JSON.parse(ctx.readFile(baselinePath))
        const files = meta.files || {}
        const list = Object.keys(files).sort()
        const fixtureDir = join(ctx.android, 'app/src/test/resources/import-fixture')
        const disk = existsSync(fixtureDir) ? readdirSync(fixtureDir).sort() : []
        baseCount = list.length; fixCount = disk.length
        if (list.join(',') !== disk.join(',')) {
          const onlyBase = list.filter((x) => !disk.includes(x))
          const onlyDisk = disk.filter((x) => !list.includes(x))
          bad.push(`基准 ${list.length} 份与夹具 ${disk.length} 份不是同一批：只在基准[${onlyBase.join(',') || '—'}] 只在夹具[${onlyDisk.join(',') || '—'}]`)
        }
        if (list.length < 30) bad.push(`基准只 ${list.length} 份（下限 30：常见八档 + 分歧形状 + 五条拒答 + 两份 CQ 真件）`)
        const noShape = list.filter((x) => !files[x].columns && !files[x].error)
        if (noShape.length) bad.push(`这些基准条目既无 columns 也无 error，逐格比不到它们：${noShape.join(',')}`)
        if (!String(meta.generator || '').includes('table-formats.js')) bad.push(`基准的 generator 没登记生成它的引擎实现（现读 ${JSON.stringify(meta.generator)}）`)
        const errors = list.filter((x) => files[x].error)
        errorCount = errors.length
        if (errors.length < 5) bad.push(`基准里只有 ${errors.length} 条拒答（应 ≥5：空内容、PDF、旧 xls、.dat、.xyz）——拒答话术没有凭据`)
      }
      // ⑦ 导入路径不再问引擎：函数体读得到才往下判，读不到不折成"没坏"
      const start = vm.search(/fun (?:AppViewModel\.)?importFile\(uri: Uri, chinese: Boolean = true\) \{/)
      const stop = start < 0 ? -1 : vm.indexOf('\n}', start)
      if (start < 0 || stop < 0) bad.push('读不到 importFile 的函数体：这一格的前提没了，不折成通过')
      else {
        const body = vm.slice(start, stop)
        if (/client\.[a-zA-Z]*\(/.test(body) || /\bexec\(/.test(body)) bad.push('导入路径里又出现引擎调用：换面后引擎不该再是任何一份表的出处')
        if (count(vm, '"insight_import_file"') !== 0) bad.push('ViewModel 又出现 "insight_import_file" 字面量')
        const decisionSrc = stripComments(ctx.read(dir + 'ImportDecision.kt'))
        /* T1c：判定件里多一条"用户显式按表格重导"的强制解析（ImportDecision.force），合计应恰好 2 处。 */
        if (count(decisionSrc, 'LocalTableImport.parse(') !== 2) bad.push(`本机解析在判定件现读 ${count(decisionSrc, 'LocalTableImport.parse(')} 处（应 2：自动判定 + 用户指定形状各 1）`)
        if (count(vm, 'LocalTableImport.parse(') !== 0) bad.push(`ViewModel 又直接调本机解析 ${count(vm, 'LocalTableImport.parse(')} 处（判定链应只住在 ImportDecision）`)
      }
      // ⑧ 对账真的逐格：正面钉"按行的格比较"，退化成比摘要就红
      if (count(test, 'for (r in wantRows.indices)') !== 1) bad.push('逐格对账不再按行遍历：退化成整表比一句，错位说不出是哪一格')
      if (count(test, 'want != have') !== 1) bad.push('单元格文本没有逐格比：行数一样也可能每格都错')
      if (!test.includes('getString("encoding")') && !test.includes('"encoding"')) bad.push('解码名不再进对账：GBK 的 CSV 解成乱码这件事就没人量')
      if (!test.includes('onDisk - inBaseline') || !test.includes('inBaseline - onDisk')) bad.push('覆盖面只查一侧：新增夹具忘了重冻、或基准留着已删的夹具，一侧查不出来')
      if (/\.hashCode\(\)/.test(test) || /sha\(JSON/.test(test)) bad.push('对账改成比摘要：一处错位就说不清是哪一格（逐格坐标是这把尺子的用处）')
      // ⑨ 已知差异账：成员与逐格基准两侧互斥、每条有层有归属、本机侧读数登记过且不等于引擎读数
      const divPath = join(ctx.android, 'app/src/test/resources/import-baseline/divergences.json')
      const divFixDir = join(ctx.android, 'app/src/test/resources/import-divergence')
      if (!existsSync(divPath) || !existsSync(divFixDir)) {
        bad.push('已知差异账不在场：两侧对不上的那几份又变回"没测"——下一班要么把它当已验，要么把期望放宽成假绿')
      } else if (!existsSync(baselinePath)) {
        bad.push('基准不在场时差异账的互斥取不到前提：这一档不折成通过')
      } else {
        const divAll = JSON.parse(ctx.readFile(divPath))
        const div = divAll.files || {}
        const names = Object.keys(div).sort()
        const baseNames = Object.keys(JSON.parse(ctx.readFile(baselinePath)).files || {})
        const fixNames = readdirSync(divFixDir).sort()
        divCount = names.length
        const leak = names.filter((x) => baseNames.includes(x))
        if (leak.length) bad.push(`${leak.join(',')} 同时进了逐格基准与差异账：同一份夹具不可能既"必须相等"又"已知不等"`)
        if (names.join(',') !== fixNames.join(',')) {
          bad.push(`差异账 ${names.length} 条与 import-divergence 目录 ${fixNames.length} 份不是同一批：` +
            `只在账里[${names.filter((x) => !fixNames.includes(x)).join(',') || '—'}] ` +
            `只在盘上[${fixNames.filter((x) => !names.includes(x)).join(',') || '—'}]`)
        }
        if (names.length < 3) bad.push(`差异账只 ${names.length} 条（现读应有 JSON 严格性三条；empty-first 已在 S4-A、ragged.xlsx 已在本批关闭并挪进逐格基准）`)
        if (!baseNames.includes('ragged.xlsx')) bad.push('ragged.xlsx 不在逐格基准：尾部全空列又没人对账（本批关闭的差异必须留下基准）')
        const canon = (o) => (o && o.error !== undefined)
          ? `error=${o.error}`
          : `format=${o.format ?? ''} cols=[${(o.columns || []).join('|')}]` +
            ` rows=[${(o.rows || []).map((r) => r.join('|')).join(';')}] notes=[${(o.notes || []).join('|')}]`
        for (const n of names) {
          const e = div[n]
          if (!String(e.differenceLayer || '').trim()) bad.push(`${n} 没写差异住在哪一层：下一班会在本机解析层里找，而它不在那儿`)
          if (!String(e.closesIn || '').trim()) bad.push(`${n} 没写"关掉它归谁"：已知差异没有归属就会变成永久豁免`)
          if (e.localReading == null) bad.push(`${n} 的本机侧读数还是空的：未知不等于已核对`)
          else if (canon(e.localReading) === canon(e.engine)) bad.push(`${n} 本机读数已与引擎读数相同 ⇒ 这条不再是差异，要从差异账挪进逐格基准`)
          let live
          try {
            const r = TF.parseTableFile(readFileSync(join(divFixDir, n)), n)
            live = { format: r.format ?? null, columns: r.columns, rows: r.rows, notes: r.notes ?? [] }
          } catch (err) {
            live = { error: err.message }
          }
          if (canon(live) !== canon(e.engine)) bad.push(`${n} 的引擎侧读数与引擎模块现在跑出来的不一致（账的出处漂了）：账里 ${canon(e.engine)} 现在 ${canon(live)}`)
        }
        if (!String(divAll.generator || '').includes('table-formats.js')) bad.push('差异账没登记生成引擎读数的实现：与逐格基准同一个出处要求')
        /* 账上的 localReading 全是 **JVM 侧**（Maven org.json）量的，而产品跑的是 Android 框架自带的那份
         * 实现——真机腿已经抓到两条不重合的答案。所以这本账必须有设备侧那一半，且写明挂在哪个包上。 */
        const leg = divAll.deviceLeg
        if (!leg) bad.push('差异账没有设备腿：五条本机读数只在 JVM 上量过，"本地全绿、设备上一条不成立"这一族就没人被挡')
        else {
          if (!/^YOUR_DEVICE/.test(String(leg.device || ''))) bad.push(`设备腿没写明是哪台机子（现读 ${JSON.stringify(leg.device)}）`)
          if (!/^[0-9a-f]{64}$/.test(String(leg.apkSha256 || ''))) bad.push('设备腿没登记被测包的 sha256 ⇒ 这批读数不知道挂在哪个构建上')
          /* driver 这一格在批 CT-0a-D 换过一次口径。原来只认"字段里提到某把探针的名字"，
           * 而登记的名字（`ct0b2-device-div5`）住在 `android/build/`——那里在 .gitignore 里，
           * 既不进库也不进变异树 ⇒ 名字永远对得上，复跑却永远不可能。名字对不等于路径在。
           * 现在钉的是"这份驱动器在盘上读得到"，历史取数用的会话脚本另记 `takenWith`，只算出处。 */
          const drv = String(leg.driver || '')
          if (!drv) bad.push('设备腿没登记取数的那把探针 ⇒ 读数不可复现')
          else if (!existsSync(join(ctx.repo, drv))) bad.push(`设备腿的复跑驱动器 ${drv} 在盘上读不到 ⇒ 这批设备读数下一班只能重造，不能复跑（复跑路径必须是入库件）`)
          else if (!String(leg.takenWith || '').trim()) bad.push('复跑驱动器在场，但本批实际取数用的是哪把探针没记下来 ⇒ 出处和复跑两件事被并成一格，事后分不出这批读数挂在谁上')
          const noDevice = names.filter((n) => !div[n].deviceReading || !String(div[n].deviceReading.said || '').trim())
          if (noDevice.length) bad.push(`这几条只有 JVM 读数、没有设备侧界面原话：${noDevice.join(',')}`)
        }
      }
      // ⑩ 数字文本走引擎那套排版（ECMAScript Number::toString 三段规则），不是 Kotlin 的 Double.toString
      const numTestPath = join(ctx.android, 'app/src/test/java/zcx/datainsight/platform/dataset/LocalNumberTextTest.kt')
      if (!existsSync(numTestPath)) {
        bad.push('LocalNumberTextTest 不在场：数字文本的形式没人量——而它错了不会有任何别的格子红（行列数、类型推断全都照样对得上）')
      } else {
        const nt = stripComments(ctx.readFile(numTestPath))
        if (!sup.includes('= NumberTextForm.jsNumberText(value.toDouble())')) bad.push('numberText 不再过 NumberTextForm：解析层自己排版，形式各写一份，两份的形式不一样')
        for (const w of ['1e21 to "1e+21"', '1e-7 to "1e-7"', '1e20 to "100000000000000000000"', '-0.0 to "0"', '1.23e-4 to "0.000123"'])
          if (!nt.includes(w)) bad.push(`数字文本的期望里少了 ${w}：这几条正是照 Kotlin 习惯最容易写错的形状`)
        if (count(nt, '@Test') !== 2) bad.push(`LocalNumberTextTest 现读 ${count(nt, '@Test')} 个 @Test（应 2：形式逐字比 + NaN/两个无穷）`)
        /* 排版与"求最短数字"分居两件（detekt 的 TooManyFunctions 阈值就卡在那个 object 上）。
         * 分居不是分手：接线要静态钉住，否则 jsNumberText 哪天悄悄改回 Double.toString 的位数，
         * 这一档只剩 JVM 那一条会红。 */
        const ntfPath = join(ctx.android, 'app/src/main/java/zcx/datainsight/platform/dataset/NumberTextForm.kt')
        if (!existsSync(ntfPath)) bad.push('NumberTextForm 不在场：最短可回读数字那一件没了，jsNumberText 只能拿 Double.toString 的位数糊')
        else {
          const ntf = stripComments(ctx.readFile(ntfPath))
          if (!ntf.includes('fun jsNumberText(')) bad.push('jsNumberText 不在这件里：数字文本没有实现体了，只剩调用点在原地念一句')
          if (!ntf.includes('val (digits, n) = shortestDigits(abs)')) bad.push('jsNumberText 不再用最短可回读数字：三段条件的输入仍是 Double.toString 给的那串位数')
          if (!ntf.includes('candidate.toDouble() == abs')) bad.push('最短位长的判据不是"回读成同一个 double"：那就不叫最短可回读，只是随手取一档精度')
        }
      }
      // ⑪ 夹具字节的可复现性：规则面恒判；"仓库里那份字节"只在读得到本仓 HEAD 的树上实测
      /* 这一档第一版被我写坏过一次，值得留在这里：它拿 `existsSync(<repo>/.git)` 当"这是本仓工作树"的凭据。
       * crlf-probe 的整树镜像里 .git 在场、HEAD 却读不到 ⇒ 36 份夹具全被判成"没入库"，
       * 正向 69/69 绿着过的镜像树被这把尺子单独判红（收口链第 2 轮就断在这一格，`ct0b-close-crlf-2.txt`）。
       * 那是"只会在合法树上撒谎"的尺子；换成**先探一枚已知入库件**：探不到就整臂跳过，并在 detail 里点名跳过。
       * 另外"工作区字节 vs 登记"那一臂本来也不属于这里——镜像树的存在就是为了让行尾换一遍还全绿，
       * 而它量的是这台机器的检出状态，那一侧由 `LocalImportParityTest` 逐格管。 */
      const blobOf = (rel) => {
        const r = spawnSync('git', ['-C', ctx.repo, 'cat-file', 'blob', 'HEAD:' + rel], { maxBuffer: 64 * 1024 * 1024 })
        return r.status === 0 ? Buffer.from(r.stdout) : null
      }
      const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
      /* 规则面也分两棵树一件事：仿真/变异树里有 `.gitattributes`（整树复制，只排除构建产物），
       * 而 crlf-probe 的镜像树**根本没带这个文件**——在那儿报"规则缺席"就是把装配缺件念成判据真红
       * （收口链第 3 轮 `ct0b-close-crlf-3.txt` 报的 `ENOENT …\crlf-probe-ci\.gitattributes` 正是这一格）。 */
      const attrsPath = join(ctx.repo, '.gitattributes')
      const attrsHere = existsSync(attrsPath)
      let ruleOk = false
      if (attrsHere) {
        const attrs = ctx.readFile(attrsPath)
        const RULES = ['import-fixture/** -text', 'import-divergence/** -text', 'import-baseline/** -text']
        const noRule = RULES.filter((r) => !attrs.includes(r))
        ruleOk = noRule.length === 0
        if (noRule.length) bad.push(`.gitattributes 少了这几条按二进制处理的规则：${noRule.join(' / ')} ⇒ 行尾过滤器会改写到账里逐字节比的那批夹具`)
      }
      const gitReady = blobOf('android/app/src/test/resources/import-baseline/baseline.json') !== null
      let byteOk = 0
      if (gitReady) {
        for (const [ledger, sub] of [[baselinePath, 'import-fixture'], [existsSync(divPath) ? divPath : null, 'import-divergence']]) {
          if (!ledger) continue
          const all = JSON.parse(ctx.readFile(ledger)).files || {}
          for (const [name, meta] of Object.entries(all)) {
            const rel = `android/app/src/test/resources/${sub}/${name}`
            if (!meta.fixtureSha256) { bad.push(`${rel} 账里没登记夹具 sha：逐字节对账没有出处`); continue }
            const blob = blobOf(rel)
            if (blob === null) bad.push(`${rel} 在 HEAD 里读不到：这一份没入库，别人 clone 到的不是这批字节`)
            else if (sha256(blob) !== meta.fixtureSha256) bad.push(`${rel} 入库字节与登记不一致（入库 ${sha256(blob).slice(0, 10)}…/${blob.length}B，登记 ${meta.fixtureSha256.slice(0, 10)}…）——行尾过滤器改写过夹具，该目录要在 .gitattributes 里按二进制处理并 git add --renormalize`)
            else byteOk += 1
          }
        }
        if (byteOk < 36) bad.push(`入库字节 == 登记 sha 的夹具只 ${byteOk} 份（应 36：基准 33 + 差异账 3）`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : ['判定树 13 档 + 顺序在场 · zip 五部件各一条 · vendor/core/StrictDatasetCsv 各有出处且各一处 · 四张扩展名表与三个数字拿引擎模块现读两侧比 · 包裹六字与 TRUE/[object Object]/单列「值」/{3,} 未漂 · 逐格基准 ' + baseCount + ' 份与夹具 ' + fixCount + ' 份同一批（拒答现读 ' + errorCount + ' 条、generator 登记到引擎实现）· 已知差异账 ' + divCount + ' 条与基准两侧互斥且各有层与归属、本机读数不空 · 数字文本走 jsNumberText 且五条期望在场 · 夹具字节复现性两臂各点名（规则面 ' + (attrsHere ? (ruleOk ? '三条 -text 全在场' : '缺规则') : '本轮跳过：这棵树没带 .gitattributes') + '；入库臂 ' + (gitReady ? `实量 ${byteOk} 份全对` : '本轮跳过：读不到本仓 HEAD') + ') · importFile 体内无引擎调用 · 逐格对账与解码名都在比'],
      }
    },
  },
  {
    id: 'export-engine-flag-honesty',
    title: '批 CQ：导出格式矩阵的 engine 位不许说谎——七种实现已在客户端，谁翻回 true 就必须先让引擎重新成为产出口',
    run: (ctx) => {
      /* 立案形状：CQ 把七种格式的**实现**搬进 `platform/export/`，`ExportFormat.engine` 从此恒为 false。
       * 这一位一旦有人翻回 true，界面会以为"引擎会生成"，而导出路径里已经没有任何一次引擎调用
       * ——文件不会生成，报错却可能被读成"引擎坏了"（归因污染的同一族）。三条一起钉：位、产出口、分支。 */
      const fmt = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ExportFormat.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const exports = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/export/ReportExports.kt'))
      const bad = []
      const rows = [...fmt.matchAll(/^\s{4}[A-Z]+\("([a-z]+)",[^)]*?,\s*(true|false),\s*(true|false),/gm)]
        .map((m) => ({ id: m[1], engine: m[2] === 'true', needsDataset: m[3] === 'true' }))
      if (rows.length !== 8) bad.push(`格式矩阵解析出 ${rows.length} 行（应为 8：md/html/pdf/docx/xlsx/csv/tsv/json）——表形状改了，这把尺子要跟着搬而不是空跑`)
      const engineOn = rows.filter((r) => r.engine).map((r) => r.id)
      if (engineOn.length) bad.push(`这些格式仍声明 engine=true：${engineOn.join(' ')}——今天没有任何一处会去引擎取文件（CQ 起实现全在本机），翻回 true 就是把"引擎坏了"演给用户看`)
      /* P2.5：渲染调用移入 RenderReportExportUseCase；两处都要在——用例里真的调本机实现，
       * 导出路径真的调用用例（只留声明/只留实现的死路都不算）。 */
      const renderUseCase = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/domain/usecase/export/RenderReportExportUseCase.kt'))
      if (!/ReportExports\.of\(formatId, document, dataset\)/.test(renderUseCase)
        || !/renderReportExportUseCase\.render\(formatId, document, dataset\)/.test(vm)) {
        bad.push('导出路径不再调本机实现（RenderReportExportUseCase → ReportExports.of）：七种实现成了没人走的死路')
      }
      if (/insight_export_file/.test(vm)) bad.push('导出路径里又出现 insight_export_file：两套实现并存，对账过的那一份不再是被用的那一份')
      const branches = ['md', 'html', 'docx', 'xlsx', 'csv', 'tsv', 'json'].filter((id) => !new RegExp(`"${id}" ->`).test(exports))
      if (branches.length) bad.push(`本机实现缺分支：${branches.join(' ')}（缺的那一种会掉到"不支持的导出格式"）`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `格式矩阵 8 行、engine=true ${engineOn.length} 条 · 导出路径走本机实现且无引擎调用 · 七种分支齐（${rows.filter((r) => r.id !== 'pdf').length} 种里 pdf 走 PdfDocument）`,
        ],
      }
    },
  },
  {
    id: 'sanitized-export',
    title: 'MA-3.2：导出/分享先脱敏——渲染层只接 SanitizedReportDocument，回执带命中读数，分享前有预览',
    run: (ctx) => {
      const sanitizer = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/export/ReportSanitizer.kt'))
      const exportsKt = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/export/ReportExports.kt'))
      const pdf = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ReportPdfWriter.kt'))
      const exportVm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt'))
      const actions = stripComments(ctx.read('app/src/main/java/zcx/datainsight/presentation/actions/ActionController.kt'))
      const result = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ExportFileResult.kt'))
      const dialogs = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/ExportDialogs.kt'))
      const root = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/AppRoot.kt'))
      const test = ctx.read('app/src/test/java/zcx/datainsight/platform/export/ReportSanitizerTest.kt')
      const actionTest = ctx.read('app/src/test/java/zcx/datainsight/presentation/actions/ActionControllerModelActionTest.kt')
      const agentModule = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const analysisScreen = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AnalysisScreen.kt'))
      const textRecordScreen = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/TextRecordScreen.kt'))
      const encryptedDialog = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/EncryptedShareDialog.kt'))
      const bad = []
      /* ① 纯层：两把尺子（凭据 + PII）都不能被换成"自己新写一份"，边界句也不能被删。 */
      if (!sanitizer.includes('data class SanitizedReportDocument')) bad.push('脱敏 DTO 不在（渲染层失去唯一可接收的形状）')
      if (!sanitizer.includes('DiagnosticsRedaction.redactTextCounted(')) bad.push('凭据尺子没接计数变体（回执读不到抹了几处）')
      if (!sanitizer.includes('EgressRedaction.redact(')) bad.push('PII 尺子没接（手机号/证件/邮箱/银行卡会原样带走）')
      if (!sanitizer.includes('不保证匿名')) bad.push('边界句被删：任何导出件都不得被说成"已匿名"')
      if (!sanitizer.includes('RawDataNote')) bad.push('数据表原文的提示不在（原文表会被"已脱敏"盖住）')
      /* ② 渲染层只接脱敏件：签名里出现裸 markdown/title 就是旧形状回流。 */
      if (!/fun of\(formatId: String, document: SanitizedReportDocument, dataset: ExportDataset\?\): ByteArray/.test(exportsKt)) {
        bad.push('ReportExports.of 不再只接 SanitizedReportDocument（渲染层能拿到裸 Markdown）')
      }
      if (/fun of\(formatId: String, title: String, markdown: String/.test(exportsKt)) bad.push('ReportExports.of 又长出了裸 Markdown 入参')
      if (!/fun write\(target: File, report: SanitizedReportDocument\): Long/.test(pdf)) bad.push('ReportPdfWriter.write 不再只接 SanitizedReportDocument')
      /* ③ 导出路径：先脱敏再排版，四类来源各有落点；裸 Markdown 不许进渲染层。 */
      if (!exportVm.includes('ReportSanitizer.sanitize(')) bad.push('导出路径没有调用脱敏器（排版前那一层没了）')
      for (const source of ['REPORT', 'ARCHIVE', 'TEXT_RECORD', 'DATA_TABLE']) {
        if (!exportVm.includes(`SanitizedSource.${source}`)) bad.push(`导出路径缺 ${source} 来源：这一类带走时不会过尺子`)
      }
      if (/ReportExports\.of\(format\.id, safeTitle, markdown, dataset\)/.test(exportVm)) {
        bad.push('导出仍把裸 Markdown 递进渲染层（脱敏只发生了但没被使用）')
      }
      if (!/val rawData = dataFormats \|\| \(format == ExportFormat\.XLSX && dataset != null\)/.test(exportVm)) {
        bad.push('数据表原文的标记没了：回执会把未脱敏的表说成脱敏件')
      }
      /* ④ 回执：读数与预览都在界面那一侧，且不许自我承诺匿名。 */
      if (!result.includes('val sanitization: SanitizationSummary?')) bad.push('导出回执不带脱敏读数')
      if (!result.includes('val rawData: Boolean = false')) bad.push('导出回执不带"原文数据"标记')
      if (!dialogs.includes('SanitizationSummary.RawDataNote')) bad.push('回执对话框不念原文数据提示')
      if (!dialogs.includes('export.preview')) bad.push('回执对话框没有已脱敏片段预览')
      /* ⑤ 分享前预览：两段式入口 + 全局预览对话框 + 确认才分发的动作。 */
      if (!actions.includes('sharePreview = SharePreviewState(')) bad.push('分享不再进入脱敏预览态（直接交给了系统面板）')
      if (!/fun (?:AppViewModel\.)?confirmSharePreview\(\)/.test(actions)) bad.push('预览确认入口不在（预览成了死路）')
      if (!root.includes('SharePreviewHost(') || !root.includes('viewModel::confirmSharePreview')) {
        bad.push('全局没有挂分享预览对话框（预览态没有出口）')
      }
      if (!dialogs.includes('fun SharePreviewDialog(')) bad.push('分享预览对话框不在')
      /* ⑤b G-4：复制 / 加密分享也走同一把 ReportSanitizer（不再只有文件导出与分享预览脱敏）。 */
      if (!/suspend fun sanitizeOutgoing\([\s\S]{0,220}?ReportSanitizer\.sanitize\(/.test(actions)) {
        bad.push('ActionController 没有统一脱敏入口 sanitizeOutgoing（复制/加密分享可能绕过 ReportSanitizer）')
      }
      if (!agentModule.includes('extras.sanitizeReport?.invoke(report.headline, markdown)')) {
        bad.push('报告卡复制 Markdown 未走统一脱敏（还原成剪贴板直接放原文）')
      }
      if (!agentModule.includes('sanitizeReport = extras.sanitizeReport') || !encryptedDialog.includes('ShareCrypto.encrypt(safe.markdown, passphrase, safe.title)')) {
        bad.push('加密分享在加密前没有走统一脱敏')
      }
      if (!analysisScreen.includes('actions.sanitizeReport(entry.title, entry.markdown)')) {
        bad.push('报告历史复制未走统一脱敏')
      }
      if (!textRecordScreen.includes('sanitizeText(view.name, TextRecordExport.markdown(view))')) {
        bad.push('正文记录复制未走统一脱敏')
      }
      if (!root.includes('viewModel.sanitizeOutgoing(title, markdown, source)')) {
        bad.push('AppRoot 没有把统一脱敏入口接到 ViewModel（默认身份脱敏没有具体密钥值）')
      }
      if (!actionTest.includes('sanitizeOutgoing 传入本机密钥值')) {
        bad.push('统一脱敏入口缺单测锚点（换掉 exportSecrets 接线不会被发现）')
      }
      /* ⑥ 测试锚点：五类形态、幂等、导出件搜不到原文 PII —— 三条各有落点。 */
      for (const anchor of ['五类 PII 与凭据都按已知形态替换并计数', '脱敏幂等', '导出件里搜不到原文 PII']) {
        if (!test.includes(anchor)) bad.push(`脱敏测试缺「${anchor}」这一格（删断言不改测试名的旧形状）`)
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          '纯层两把尺子 + DTO + 不保证匿名 · 渲染层签名只接脱敏件 · 四类导出来源先脱敏 · 数据表原文单独标记 · 回执读数/片段/原文提示齐 · 分享两段式预览 · 复制/加密分享同源脱敏 · 三条测试锚点在场',
        ],
      }
    },
  },
  {
    id: 'vendor-copy-registered',
    title: '批 CM：vendor/stragent 只放登记过来源 sha 的暂抄件（防止把真代码塞进 vendor 躲 platform 的 detekt 零容忍）',
    run: (ctx) => {
      const vend = ctx.sourceFiles.filter((p) => /[\\/]vendor[\\/]stragent[\\/]/.test(p))
      const names = vend.map((p) => p.split(/[\\/]/).pop()).sort()
      const want = ['OdfDocxParser.kt', 'XlsxParser.kt', 'ZipBudget.kt']
      const bad = []
      if (JSON.stringify(names) !== JSON.stringify(want)) bad.push(`vendor/stragent 名单 ${names.join(',') || '(空)'} ≠ 登记的三件 ${want.join(',')}`)
      for (const p of vend) {
        if (!ctx.readFile(p).includes('来源文件 sha256:')) bad.push(`${p.split(/[\\/]/).pop()} 缺来源 sha 登记 header`)
      }
      return { ok: bad.length === 0, detail: bad.length ? bad : ['vendor/stragent 恰为登记三件且各带来源 sha header；platform 的 detekt 零容忍不被躲'] }
    },
  },
  {
    id: 'egress-consent-gate',
    title: '批 CN：外发同意关闭+brief带样本+上游不能抑制 ⇒ 不发请求（上游②答复前硬边界，不许被改成恒发）',
    run: (ctx) => {
      const src = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/EgressPolicy.kt'))
      const bad = []
      if (!/fun maySend\(consentGranted/.test(src)) bad.push('EgressPolicy.maySend 不在场：外发降级闸失去对象')
      if (!/consentGranted \|\| !briefHasSampleRows \|\| upstreamCanSuppressSamples/.test(src)) bad.push('maySend 的三条件降级式被改（恒发会把用户拒绝外发的样本行送出去）')
      return { ok: bad.length === 0, detail: bad.length ? bad : ['外发降级闸在场：同意开/无样本/上游能抑制 三者任一才放行'] }
    },
  },
  {
    id: 'fact-ledger-roles-local',
    title: '批 CM：列角色只作用本仓事实账本，绝不进发往模型的载荷（上游⑥列角色参数答复前的硬边界，契约 §3）',
    run: (ctx) => {
      const src = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/FactLedger.kt'))
      const bad = []
      if (/styleOverrides/.test(src)) bad.push('FactLedger 出现 styleOverrides：列角色/账本进了发往模型的载荷（契约 §3 边界被破）')
      if (/generateInsight|InsightOrchestrator|AgentIntegratedOrchestrator/.test(src)) bad.push('FactLedger 直接调模型编排：账本应是纯确定性组装，不碰模型')
      if (!/data class ColumnRoles/.test(src)) bad.push('ColumnRoles 不在场：列角色边界锁失去了对象')
      return { ok: bad.length === 0, detail: bad.length ? bad : ['列角色只在本地账本挑列；FactLedger 零 styleOverrides、零模型编排引用'] }
    },
  },
  {
    id: 'report-view-contract',
    title: '批 CO-1：InsightResult→报告卡唯一映射处键不漏、agent 四键不回流；门禁与溯源两档并列；同名类型不裸用（AgentReport 是 Node 路径的，进程内那一份叫 AgentRunResult）',
    run: (ctx) => {
      /* 立案形状：阶段 F 第一次把进程内 agent 的结果往界面上送。两个免费踩坑的位置——
       * ① 映射少一个键：不报错，只是那一格永远显示 0 / 空，只有真机上看报告卡才发现（契约 §2 逐键摊开过）；
       * ② 两个同名 AgentReport（Node 路径 platform/ 一份、进程内 platform/agent/ 一份）：CO-2 接线时
       *    不写全名的那一句会被就近解析，接错了类型照样编译过。所以趁未接 UI 先把进程内那份改名，
       *    并让 platform/agent/ 目录里"任何一个 AgentReport 记号"当场红——包括写全名的引用。 */
      const src = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ReportView.kt'))
      const host = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt'))
      /* 契约原文随 2026-12-03 文档合并移入 records 归档；日常口径见 docs/ARCHITECTURE.md §6.1（其正文指向此处）。 */
      const contract = ctx.read('../records/archive-2026-12-03-doc-restructure/02-architecture/agent-contract-v1.md')
      const bad = []
      const KEYS = [
        'engineId', 'engineFallback', 'engineFallbackReason',
        'report', 'chapters',
        'gateFailed', 'gateIssues', 'gateRevisions',
        'qualityNotes', 'semantic',
        'sources', 'usedWeb', 'webFailed',
        'totalTokens', 'truncated', 'targetChars', 'actualChars',
      ]
      /* 覆盖面不是这把尺子自己说了算：契约 §2 的表才是。两侧各自数一遍再比——
       * 表里加一行而代码没映射 ⇒ 红；代码映了而表里没这行 ⇒ 也红；把表里的行删掉不是出口（§235 那条纪律）。 */
      const rows = [...(contract.split(/\n## /).find((c) => c.startsWith('2. ')) ?? '').matchAll(/^\|\s*((?:`[^`]+`\s*\/?\s*)+)\s*\|([^|]*)\|/gm)]
        .map((m) => ({ keys: [...m[1].matchAll(/`([^`]+)`/g)].map((k) => k[1]), dest: m[2] }))
      if (rows.length === 0) bad.push('契约 §2 那一节没解析出任何表行：小节标题改了形状，这把尺子要跟着搬而不是静默空跑')
      const tableAll = rows.flatMap((r) => r.keys)
      const tableUnused = rows.filter((r) => /不用/.test(r.dest)).flatMap((r) => r.keys)
      const tableMapped = tableAll.filter((k) => !tableUnused.includes(k))
      if (tableMapped.length === 0) bad.push('契约 §2 表里读不到任何「要映射」的键：覆盖面为空不等于零缺陷')
      const unmodeled = tableMapped.filter((k) => !KEYS.includes(k))
      if (unmodeled.length) bad.push(`契约 §2 要求映射而这把尺子不认：${unmodeled.join(' ')}（表 ${tableMapped.length} 行 / 锁 ${KEYS.length} 键，两侧要一起改）`)
      const orphan = KEYS.filter((k) => !tableMapped.includes(k))
      if (orphan.length) bad.push(`锁里有 ${orphan.join(' ')} 但契约 §2 表里没有这一行`)
      const missing = KEYS.filter((k) => !src.includes(`r.${k}`))
      if (missing.length) bad.push(`映射处缺 ${missing.length}/${KEYS.length} 个键：${missing.map((k) => `r.${k}`).join(' ')}（少一个不报错，只是那一格恒 0/空）`)
      const leaked = tableUnused.filter((k) => src.includes(k))
      if (leaked.length) bad.push(`agent 四键回流进报告卡：${leaked.join(' ')}（classic 恒空，要点层由事实账本供，契约 §2）`)
      if (!/fun of\(r: InsightResult, provenance: ProvenanceVerdict\)/.test(src)) {
        bad.push('of() 不再把本仓溯源档位作为独立入参：门禁与溯源被折成一档就分不出"上游修不干净"与"本仓数对不上"')
      }
      if (!/buf\.attempt != d\.attempt/.test(src) || !/StringBuilder\(d\.text\)/.test(src)) {
        bad.push('ChapterStream 不再按 attempt 丢弃该章旧片段：重试重写会把旧稿当新正文的前缀垃圾叠进去')
      }
      if (!/sortedBy \{ it\.key \}/.test(src)) bad.push('正文不再按章号拼接而按帧到达序拼：章序与到达序不是一回事')
      /* 上面三格钉的是**攒串的规矩**；这四格钉的是**有没有人喂它**——ChapterStream 有单测不等于有生产者，
       * host.report 有 cancelSignal 形参不等于有人交值。排期 §三② 第 6/7 步的"接上"就是这两条线。 */
      if (!/bodyListener = onBody/.test(host)) bad.push('AgentHost 不再把正文增量交进 StrAgentHostContext：上游明写 null = 连请求形态都不改，流式就只剩没人喂的纯逻辑')
      const vmSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      if (!/ChapterStream\(\)/.test(vmSrc)) bad.push('进程内那路没建正文流累积器：bodyListener 交出去也没人攒')
      /* 这条**不能**只查 `agentStreamText = text`：Node 那路那一行长得几乎一样（`it.copy(agentStreamText = text, agentStreamDamaged = …)`），
       * 用公共 needle 会让"进程内那路不喂界面"这支变异活下来（本仓的口径：变异存活先问 needle 是不是被别处顶位）。
       * 所以要连着 `stream.accept(delta)` 一起认——那是这条路径独有的形状。 */
      if (!/stream\.accept\(delta\)[\s\S]{0,90}agentStreamText = text/.test(vmSrc)) bad.push('攒出来的正文没喂进 agentStreamText：界面那格只有 Node 那路会亮，新路径看着就是"不流式"')
      const inproc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt'))
      if (!/host\.report\([^)]*cancelSignal = /.test(inproc)) bad.push('进程内那路没把取消位交进 host.report：按「停止」只断得掉 Node 那侧，这条路照跑完')
      if (!/cancel = \{ (?:vm\.)?inProcessCanceled \}/.test(vmSrc)) bad.push('ViewModel 没把取消位交进 InProcessRequest：形参在场、值恒 false，等于没接')
      /* 账本供图（D-6 的"诚实补路"）：进程内那路的图必须有出处，且**复用**引擎那一侧认标签的规矩——
       * 自己再写一份"什么算真标签"就是两处各写一遍，早晚会分叉。 */
      const repSrc = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessReports.kt'))
      const chartsFromLedger = (repSrc.match(/charts = LedgerCharts\.of\(ledger\)/g) || []).length
      if (chartsFromLedger !== 3) bad.push(`报告构造有 3 处、图从账本供的只有 ${chartsFromLedger} 处：留空会让设备台账那一格把"有聚合却不画"读成缺陷`)
      if (/charts = emptyList\(\)/.test(repSrc)) bad.push('进程内那路又把 charts 交回空表：账本里明明有分组聚合')
      /* T-MODEL-REPORT-CARD-1（2026-12-02 真机轮）：模型路径与规则路径同交**执行口径抬头**与
       * **质量四维**——缺它们，D-072 口径与依据整块不渲染、D-065 质量段不出现。 */
      if (!repSrc.includes('reportHeader = headerOf(run, ctx, engine),')) {
        bad.push('模型路径报告不再交执行口径抬头（D-072 的口径与依据整块不渲染）')
      }
      const qualityBoth = (repSrc.match(/quality = qualityOf\(ledger\)/g) || []).length
      if (qualityBoth !== 3) bad.push(`报告构造有 3 处、质量四维供的只有 ${qualityBoth} 处：模型路径会退回"质量段不存在"`)
      /* 「本轮模型」抬头行：窗口计数必须从台账现数（读不出就不出行），不许编一个数。 */
      if (!repSrc.includes('ctx.usageLine?.invoke()?.takeIf { it.isNotBlank() }?.let { appendLine(it) }')) {
        bad.push('模型路径抬头不再接本轮用量行（D-148 回红）')
      }
      if (!repSrc.includes('val loop = loopOf(run.agentTrace, run.view.usage.truncated, run.elapsedMs, auditStatusOf(run.verdict))')) {
        bad.push('模型循环没接本轮溯源裁决：抬头写"通过"而摘要写"未跑"（两处审计状态分叉）')
      }
      if (!repSrc.includes('auditStatus = auditStatus,')) {
        bad.push('模型循环没带回审计状态：界面摘要只能标"未跑（报告没有给出审计状态）"')
      }
      if (!vmSrc.includes('ModelUsageLedger.countBetween(usageDir, runStartedAt, endedAt)')) {
        bad.push('本轮用量窗口没从台账现数（抬头行会变成编造）')
      }
      const lch = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/LedgerCharts.kt'))
      if (!/ChartShapes\.isRealLabel/.test(lch)) bad.push('账本供图不再复用 ChartShapes 的标签规矩：两路各认一套"什么算真标签"，迟早分叉')
      if (!/MAX_POINTS = 12/.test(lch) || !/take\(MAX_POINTS\)/.test(lch)) bad.push('图上限 12 与 slice(0, 12) 那条引擎口径不再同形（多画/少画都对不上账）')
      /* 卡片可见性（真机第四轮的教训）：这条路把报告算出来、写进历史，却从没上过屏——屏幕上就是
       * "点了开始分析没反应"。下面四格钉的是**发布点**而不是字段声明：`agentReport` 有声明、有单测，
       * 没有生产者照样是空（与上面"有纯逻辑不等于有喂入者"是同一族）。 */
      const publishes = (vmSrc.match(/reportPublisher\.publish\(outcome\.report, context\.tag\.runId/g) || []).length
      if (publishes !== 2) bad.push(`进程内那路的结果分档有 2 处、发布到卡片的只有 ${publishes} 处：只进历史不上屏，追问也复用不到（真机第四轮 D-061/D-062 红的那个形状）`)
      const cardWrites = (vmSrc.match(/agentReport = report,/g) || []).length
      /* 批 CT-1-f：Node 那一路真删了，报告卡只有一个数据源（publishInProcessReport）。
       * 仍然数次数：0＝结果进不了界面，2＝同一份报告被两处写（迟早分叉）。 */
      if (cardWrites !== 1) bad.push(`报告卡的数据源应恰好 1 处（进程内那一路），现读 ${cardWrites} 处：0＝结果进不了界面，2＝两处各写一份迟早分叉`)
      const admitAt = vmSrc.indexOf('runIdentity.admit(RequestKind.Analysis')
      const branchAt = vmSrc.indexOf('runInProcessAnalysis(datasetId, snapshot, context)')
      if (admitAt < 0 || branchAt < 0) bad.push('路径分支或分析代号申领不在了：分支点必须排在领代号之后，两路共用同一套轮次身份')
      else if (admitAt > branchAt) bad.push('路径分支挪到了领代号之前：进程内那路绕开轮次账本，迟到的旧报告会覆盖新一轮的在跑状态')
      /* 回写前判轮次：按**四条回写路径各自的函数体**逐路认，不按整文件计数。
       * 计数守不住"每一条路都有"——摘掉一路、在别处补一处，数字照旧、缺口照在（本仓口径：判据要按被锁
       * 对象自己的键比）。读不到函数体也不折成通过：前提没了就是这一格该响。 */
      const vmBody = (name) => {
        const m = new RegExp(`\\n {4}(?:private |internal |protected )?(?:suspend )?fun ${name}\\([^)]*\\)[^\\n]*\\{([\\s\\S]*?)\\n {4}\\}`).exec(vmSrc)
        return m ? m[1] : null
      }
      /* 批 CT-1-f：Node 分析与引擎追问两条回写路径随运行面真删，逐路锁只剩两条。
       * 名单缩水是**载体消失**不是放宽：两条留下的路各自仍要单独红一次（下面两支变异成对）。 */
      const WRITEBACK_PATHS = [['runInProcessAnalysis', '进程内分析'], ['runInProcessFollowup', '进程内追问']]
      for (const [fn, label] of WRITEBACK_PATHS) {
        const b = vmBody(fn)
        if (!b) bad.push(`读不到 ${fn} 的函数体：「${label}那一路回写前判轮次」这一格的前提没了，不折成通过`)
        else if (!/runIdentity\.settle\(context\.tag\) !is Settled\.Apply/.test(b)) {
          bad.push(`${label}那一路（${fn}）回写前不判轮次：上一轮晚到的结果会关掉新一轮的「正在分析」、覆盖新一轮的产物`)
        }
      }
      /* 停止那格：取消位只在 `modelled` 那支被 core 逐回合读，而本批唯一可达的确定性那支是
       * 本机毫秒级算完的——中途没人来得及读。所以"可停"在这条路上只能落在**落地这一格**。 */
      if (!/if \((?:host\.)?inProcessCanceled\) \{[\s\S]{0,420}agentStopped = /.test(vmSrc)) {
        bad.push('按了「停止」之后进程内那路仍把这一轮落地成报告：取消位只在模型那支被读，确定性那支要在落地这一格认（与 Node 那路 cancelled 不写报告同口径）')
      }
      const named = (host.match(/AgentRunResult/g) || []).length
      if (named !== 3) bad.push(`AgentHost 里 AgentRunResult 应出现 3 处（声明 / 返回类型 / 构造点），现读 ${named}——改名没盖住整条链`)
      const agentDir = ctx.sourceFiles.filter((p) => /[\\/]platform[\\/]agent[\\/]/.test(p))
      if (agentDir.length === 0) bad.push('platform/agent 一个文件都没扫到：覆盖面为空不等于零同名裸用')
      const bare = agentDir.filter((p) => /\bAgentReport\b/.test(stripComments(ctx.readFile(p))))
      if (bare.length) bad.push(`${bare.map((p) => p.split(/[\\/]/).pop()).join(' ')} 里出现 AgentReport 记号（扫 ${agentDir.length} 份）：进程内那一份是 AgentRunResult，同名裸用会就近解析接错类型`)
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `契约 §2 表 ${tableMapped.length} 行 ↔ 锁 ${KEYS.length} 键 ↔ 映射处 ${KEYS.length - missing.length}/${KEYS.length}（两侧同源，加行删行都要一起改）· agent 四键 ${leaked.length}/${tableUnused.length} 回流 · 溯源独立入参在场 · attempt 重贴与章号拼接两条流式口径在场 · 生产者两线在场（bodyListener→累积器→界面、取消位→cancelSignal）`,
          `AgentHost 三名齐（3/3）；platform/agent ${agentDir.length} 份文件里 AgentReport 记号 0 处（含全名引用一并禁）`,
          `卡片发布在场（分档 2 处 ↔ 数据源两路各 1 处）· 分支点排在领代号之后 · 回写前判轮次按四条回写路径各自的函数体逐路认 · 停止位在落地这一格被认`,
        ],
      }
    },
  },
  {
    id: 'provenance-consumed',
    title: '批 CO-2：溯源裁决不能只活在纯层——归档与界面各有一个真消费点，三档三种说法（K7 / 决策 A2 的运行时凭据）',
    run: (ctx) => {
      /* 立案形状：CO-1 把 verdict 算出来了，但 `platform.AgentReport` 里**没有这一格**（现读 22 个构造参数、
       * 全文零 provenance）⇒ 结果穿过类型边界就静默消失。CO-2 加了第 23 格，可"加了字段"不等于"有人读"：
       * 本仓纪律是接线要有一条不花钱的运行时证明，grep 到声明不算接好。所以这把尺子数的是**消费点**。 */
      const archive = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/ReportArchive.kt'))
      const card = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt')) + stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt'))
      const models = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/Models.kt'))
      const host = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt'))
      const bad = []
      if (!/val provenance: [\w.]*ProvenanceVerdict\? = null/.test(models)) bad.push('第 23 格不在场：verdict 会在类型边界被丢掉')
      if (!/report\.provenance\?\.let \{ lines \+= "- 数字回溯：/.test(archive)) bad.push('归档不写这一行：历史里永远没法复核"那份报告的数对不对"')
      if (!/report\.provenance\?\.let \{ Text\(it\.words/.test(card)) bad.push('界面不念这一句：纯层算出的档位到不了用户眼前')
      const words = [...host.matchAll(/(PASSED|FAILED|SKIPPED)\("[^"]*", "([^"]*)"\)/g)].map((m) => m[2])
      if (words.length !== 3) bad.push(`枚举里带说法的档位应为 3，现读到 ${words.length}——措辞不再是"只有一份出处"，这把尺子要跟着改取法`)
      if (new Set(words).size !== words.length) bad.push('两档共用同一句话：读者分不出"没核对过"与"核对通过"，C-040 的三态就失真了')
      if (!/没有可核对的数/.test(host)) bad.push('SKIPPED 那句少了"没有可核对的数"——缺位被说成通过的口子又开了')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `消费点 2/2（归档 metaLines 一行 + 界面 AuditFacts 一句）· 三档说法 ${new Set(words).size}/3 互不相同 · SKIPPED 那句自带"没有可核对的数"`,
          `类型边界有格子（第 23 格 provenance），纯层的 verdict 到得了用户眼前也进得了历史`,
        ],
      }
    },
  },
  {
    id: 'in-process-interim-honesty',
    title: '批 CO-2 立的临时锁（S1）由批 CW-2 按解除条件改写：通道真的读接入面了，但"没就绪就不调用、占位端口必须大声失败、就绪度不许硬编"这三条一条都没松',
    run: (ctx) => {
      /* 这条锁原来是"临时状态"的护栏：那时没有 Key 输入面、四个生产者恒 false，
       * 最省事的"跑通"就是把 readiness 硬编成 true 或给 AgentHost 塞一个真客户端。
       * CW-2 交付了生产者与接入面 ⇒ 按注释里写好的解除条件换成
       * **"chosen 有出处 + 未就绪点名 + 不冒充"**，而不是把它删掉。 */
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const unpro = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/UnprovisionedLlmClient.kt'))
      const access = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ModelAccess.kt'))
      const channels = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/ModelChannels.kt'))
      const ready = stripComments(ctx.read('app/src/main/java/zcx/datainsight/cap/device/DeviceReadiness.kt'))
      const bad = []
      // ① chosen 有出处：从接入面读，不写死
      const chosenWires = (vm.match(/chosen = access\.chosen,/g) || []).length
      if (chosenWires !== 2) {
        bad.push(`chosen 必须有 2 处来自接入面（分析 + 追问），现读 ${chosenWires} 处：少了就是某一路写死，通道选择与实跑开始分叉`)
      }
      if (/chosen = null,/.test(vm)) bad.push('chosen 又写死成 null：接入面白做了（用户选了 API Key 而实跑确定性叙述，这一格以前是恒真豁免）')
      if (/chosen = Channel\./.test(vm)) bad.push('chosen 被写死成某个通道：把"没就绪"演成"模型通道坏了"的那一步（归因污染）')
      // ② 四个生产者各有出处，且都不许是字面 true
      if (!/ModelAccess\.readiness\(/.test(vm)) bad.push('readiness 不再由 ModelAccess 汇合：四个生产者又各自被拼进界面，少一个也没人知道')
      for (const piece of ['key = access.key', 'studioReady = studioInProcessReady()', 'accessibilityOn = DeviceReadiness.accessibilityOn(app)', 'amooInstalled = DeviceReadiness.amooInstalled(app)']) {
        if (!vm.includes(piece)) bad.push(`就绪度少了一个有出处的生产者（${piece}）：#27 交的就是这四格，缺哪格都会让那条通道被"演成"就绪`)
      }
      if (/keyConfigured = true|studioLoggedIn = true|accessibilityOn = true|amooInstalled = true/.test(vm + access)) {
        bad.push('readiness 被硬编成 true：这是把"没配置"演成"配置坏了"的那一步（临时锁的原意，一条没松）')
      }
      if (!vm.includes('openAiReady = access.apiReady') || !channels.includes('Channel.OPENAI -> if (r.openAiReady)')) {
        bad.push('无需 Key 的 OpenAI 兼容服务仍被 Key 门禁挡住：模型列表显示就绪但实跑回落确定性')
      }
      /* Studio 那一格批 CT-1-b 起是**真生产者**：读本地会话文件（StudioClient.inProcessReady），
       * 不再是有名字的 false。锁跟着换形状：必须读本地件，不许硬编 true，也不许从引擎登录态倒推
       * （引擎说"已登录"不等于本进程能建出 Studio 的端点，倒推会把一条走不通的通道判成可用）。 */
      if (!/fun (?:AppViewModel\.)?studioInProcessReady\(\): Boolean = localServices\.studioClient\?\.inProcessReady\(\) \?: false/.test(vm)) {
        bad.push('Studio 就绪度不再读本地会话件：要么被硬编了，要么是从引擎登录态倒推的（那是假就绪）')
      }
      if (/fun (?:AppViewModel\.)?studioInProcessReady\(\): Boolean = true/.test(vm)) {
        bad.push('Studio 就绪度被硬编成 true：把"没登录"演成"登录坏了"的那一步')
      }
      if (/studioLoggedIn = .*studio\?\.ready|studioLoggedIn = .*modelBackend/.test(vm)) bad.push('studioLoggedIn 改成从引擎侧读数倒推：本进程建不出这条通道的端点')
      // ③ 无障碍只认我方组件：任意服务开着 ≠ 这条通道能走
      if (!/ModelAccess\.A11Y_COMPONENT/.test(ready) || /enabled\.isNotBlank\(\)/.test(ready)) {
        bad.push('accessibilityOn 不再只认我方组件（TalkBack 开着就会被判成 AMOO 就绪）：假就绪比未就绪更糟，它会让一条真走不通的通道被选中')
      }
      // ④ 只有 plan 要求模型时才造真客户端；确定性那一档继续大声失败
      if (!/is ChannelPlan\.Deterministic -> UnprovisionedLlmClient\(\)/.test(vm)) {
        bad.push('确定性那一档不再是占位端口：没选通道也会往模型发东西（"选了没用"与"没选也发"两种症状都从这里长出来）')
      }
      if (/AgentHost\(File\([^,]*\.filesDir,\s*"[^"]*"\), UnprovisionedLlmClient\(\)/.test(vm)) {
        bad.push('AgentHost 又被写死成占位端口：绕过了 clientFor 的分支，plan 与实跑的客户端不再同源')
      }
      // ⑤「停止」的第二半：按工作流分槽登记，停止只取消自己的槽位，用完只清自己那一枚
      if (!/activeClients\.cancel\(ActiveClients\.Slot\.ANALYSIS\)/.test(vm) || !/activeClients\.cancel\(ActiveClients\.Slot\.FOLLOWUP\)/.test(vm)) {
        bad.push('stopAgentRun 不再按槽掐在途模型调用：按了停止还要等服务自己写完（core 的取消位只管计算，管不到 HTTP 流）')
      }
      if (
        !/activeClients\.clear\(ActiveClients\.Slot\.ANALYSIS,/.test(vm) ||
        !/activeClients\.clear\(ActiveClients\.Slot\.FOLLOWUP,/.test(vm) ||
        !/activeClients\.clear\(ActiveClients\.Slot\.TEXT_SUMMARY,/.test(vm) ||
        !/activeClients\.clear\(ActiveClients\.Slot\.TEXT_FOLLOWUP,/.test(vm)
      ) {
        bad.push('跑完没清掉自己槽位的在途客户端：下一次「停止」会掐到别人的连接')
      }
      // ⑥ 模型异常不许逃出协程（逃出去的症状是"界面从此点不动"）
      if (!/catch \(e: Exception\) \{[\s\S]{0,900}?InProcessOutcome\.Unavailable\(failure\.userMessage\)/.test(vm)
        || !/这一轮模型调用没成功：\$\{e\.message \?: e\.javaClass\.simpleName\}；数据没动，可以再跑一次。/.test(vm)) {
        bad.push('模型调用的失败不再落成 Unavailable 那一档：协程一崩 agentRunning 就永远是真的，这一路从此点不动（"界面成了静默挂起"那一形）')
      }
      if (!/catch \(e: CancellationException\) \{\s*throw e/.test(vm)) bad.push('没先把协程取消原样抛回去：把"用户取消"当成"模型失败"会写出一条假失败结论')
      /* 占位端口那三条是原来的老账，一条没动：它仍必须**不交出任何正文**，
       * 且两个入口收到同一个失败点（钉两处相同字面量的话，删一处还照样绿）。 */
      if (!/\): ChatResult = die\(\)/.test(unpro)) bad.push('chat 不再委托到失败点：模型调用可能被真的发出去或静默返回')
      if (/ChatResult\(/.test(unpro)) bad.push('未接通的端口交出了正文（构造 ChatResult）：空正文会被读成"模型答了个空的"，而真相是通道没接')
      if (!/fun streamChat\([\s\S]*?= chat\(/.test(unpro)) bad.push('streamChat 不再委托给 chat：两个入口各写一份失败方式，删掉一处还照样绿')
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          '通道有出处：chosen 读接入面 · 四个生产者各有出处且都不是字面 true · Studio 的 false 有名字 · 无障碍只认我方组件',
          'plan 与客户端同源：确定性那一档仍是大声失败的占位端口 · 停止掐在途连接并用完就清 · 模型异常落成 Unavailable 不逃出协程',
        ],
      }
    },
  },
  {
    id: 'in-process-settings-authority',
    title: '批 CO-2：进程内那路的分析设定只剩一处权威——键取上游覆盖键别名、发的是 id 不是显示串、界面无第二份写死清单、也不许在中间夹一张「47 id ↔ 6 中文」对照表（决策 N1 / D-17）',
    run: (ctx) => {
      /* 立案形状（现读）：分析设定的权威原来有三处——①界面读引擎能力声明的 enum（`AnalysisOptions.specs`）
       * ②交引擎读 `AppViewModel.reportSpecs()` ③本仓写死的清单。K8 原本写成"一次换成上游 ReportLib"，
       * 现读推翻了两件事：设定今天**根本不落盘**，而两域的**值域**不同（引擎知识包按 6 个中文档选包，
       * ReportLib 是 47 个 id）。用户据此把本批收窄成 N1：**只统一进程内这一侧**，Node 那路继续读引擎声明，
       * 两份值域合并登记成外部请求（契约 §7 ⑪）。
       * 所以这把尺子钉的是"收窄后的边界"：一处键的出处 · 发出去的是 id · Node 侧权威没被顺手换掉 ·
       * 中间没长出第三份真值。四条各配一支变异，缺一条就是给"改着改着又多一份清单"留门。 */
      const settings = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/agent/InProcessSettings.kt'))
      const analysis = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt'))
      const vm = stripComments(ctx.read('app/src/main/java/zcx/datainsight/AppViewModel.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSideState.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppServices.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelStart.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppSamples.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/text/TextControllerRuns.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/studio/StudioController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt') + ctx.read('app/src/main/java/zcx/datainsight/presentation/runsupport/RunSupportController.kt') + ctx.read('app/src/main/java/zcx/datainsight/ReportPublisher.kt') + ctx.read('app/src/main/java/zcx/datainsight/SessionRecorder.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt') + ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward2.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward3.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward4.kt') + ctx.read('app/src/main/java/zcx/datainsight/AppViewModelForward5.kt')+ ctx.read('app/src/main/java/zcx/datainsight/RunFlow.kt')+ ctx.read('app/src/main/java/zcx/datainsight/AnalysisRunHost.kt'))
      const nodeSide = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/AnalysisOptions.kt'))
      const payloads = stripComments(ctx.read('app/src/main/java/zcx/datainsight/platform/EnginePayloads.kt'))
      const chatUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt'))
      const overviewUi = stripComments(ctx.read('app/src/main/java/zcx/datainsight/ui/screens/OverviewScreen.kt'))
      const bad = []

      /* ① 键的唯一出处：六个键一律取上游公开的覆盖键别名（`ReportLib.*_PREF_KEY`，其注释明写给工具层组装
       *    styleOverrides 用）。自己抄一遍 "analysis." 前缀＝第二份真值：上游改键名时这边不会报错，
       *    只会把"设定留住了但带不回引擎"演成静默降级。 */
      const prefKeys = [...settings.matchAll(/ReportLib\.(\w*_PREF_KEY)/g)].map((m) => m[1])
      if (prefKeys.length !== 6) bad.push(`覆盖键取法：应引用 6 个上游 *_PREF_KEY，现读 ${prefKeys.length} 个（${prefKeys.join(', ')}）`)
      if (/"analysis\./.test(settings)) bad.push('本仓自己写死了 "analysis." 键名：与上游别名并存＝同一件事两处各写一遍')

      /* ② 发出去的是 id 口径，不是给人看的显示串：`brief`（界面那行中文摘要）与 `overrides`（引擎键值）
       *    混用会出两种错法，且都不报错。 */
      if (!/host\.report\([^,]*,\s*ctx\.overrides\b/.test(analysis)) bad.push('交引擎的不再是 ctx.overrides：引擎会按不认的值静默回退到默认包（看起来像"选了没用"）')
      if (/host\.report\([^,]*,\s*ctx\.brief\b/.test(analysis)) bad.push('把显示串 brief 发给引擎：等于把中文轴值当 id 用')

      /* ③ 接线有出处：ViewModel 那一格真的从落盘存储现取，而不是留一个空表当占位。
       *    计数用命中次数、不写死行号——行号是会被下一班改漂的东西。 */
      const wired = (vm.match(/overrides = (?:\{ )?InProcessSettings\.overrides\(/g) || []).length
      if (wired !== 1) bad.push(`设定发出口应恰好 1 处，现读 ${wired} 处：0 处＝接了没接上，2 处＝又要人想起来哪份是真`)

      /* ④ 不许长出第三份真值。取样词现读自引擎那侧的选包分支（`brief.industry === '零售'`），
       *    不写死在本探针里；先用已知会命中的样本自证通道活着，再信那个 0（读到空集合就报"通道没活着"，
       *    而不是报"零命中＝干净"）。 */
      const runtime = ctx.read('../stepx/lib/agent-runtime.js')
      const engineValues = [...new Set([...runtime.matchAll(/brief\.industry === '([^']+)'/g)].map((m) => m[1]))]
      if (!engineValues.includes('零售')) bad.push(`引擎行业轴取值读不出来（现读 ${JSON.stringify(engineValues)}）：取样通道没活着，这条判据此刻什么都不能证明`)
      else {
        const hits = []
        for (const f of ctx.sourceFiles) {
          for (const line of stripComments(ctx.readFile(f)).split('\n')) {
            if (!/"[a-z][a-z0-9_]{3,}"/.test(line)) continue
            if (engineValues.some((v) => line.includes(`'${v}'`) || line.includes(`"${v}"`))) hits.push(`${f.split(/[\\/]/).pop()}: ${line.trim().slice(0, 70)}`)
          }
        }
        if (hits.length) bad.push(`出现「上游 id ↔ 引擎中文档」的对照行（第三份真值）${hits.length} 处：\n           ${hits.slice(0, 3).join('\n           ')}`)
      }

      /* ⑤ Node 那侧的权威没被顺手换掉：界面仍从引擎能力声明的 enum 取清单，且不引用 ReportLib。
       *    （合并两份值域是外部请求 ⑪，不是本批；这边先钉住"别偷跑"。） */
      if (!/enumValues/.test(nodeSide)) bad.push('界面不再从引擎能力声明的 enum 取设定：Node 那路的权威被换掉了，而它不在本批范围')
      if (/ReportLib/.test(nodeSide)) bad.push('引擎那路的取数文件里出现了 ReportLib：N1 只统一进程内这一侧，越界就是把两条路焊死')

      /* ⑥ 显示名与值分两格：上游 enumTitles 是「值 → 中文名」的唯一出处。参数解析要读它，
       *    设定要把它带进 labelOf，界面与摘要只念 labelOf；发出去的值仍是 id（resolve 不动）。
       *    五处缺一处，用户就会在某个面上看到 id。 */
      if (!/enumTitles/.test(payloads)) bad.push('参数解析不再读 enumTitles：上游给的中文名被丢掉，下拉只剩 id')
      if (!/valueLabels = spec\.enumTitles/.test(nodeSide)) bad.push('分析设定没把 enumTitles 带进显示名：界面只能念 id')
      if (!/fun labelOf\(value: String\)/.test(nodeSide)) bad.push('显示名函数 labelOf 不在场：值与显示混用')
      if (!/optionLabel = spec::labelOf/.test(chatUi)) bad.push('聊天下拉没接 labelOf：选项与当前值仍显示 id')
      if (/analysisChoices/.test(overviewUi)) bad.push('概览又复制了一份分析设定：设定只在分析页维护')
      if (!/spec\.labelOf\(it\)/.test(nodeSide)) bad.push('摘要没走 labelOf：报告卡会念 id')

      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `键的出处 6/6 取上游 *_PREF_KEY（零自写前缀）· 发出口 1/1 且走 ctx.overrides · 显示串未混进引擎入参`,
          `跨域对照行 0/${ctx.sourceFiles.length} 个 Kotlin 源文件（取样词 ${engineValues.length} 档，现读自 agent-runtime.js：${engineValues.join('/')}）`,
          '边界守住：Node 那路仍读引擎声明的 enum，本批不合并值域（外部请求 契约 §7 ⑪）',
          '显示名同源：enumTitles → valueLabels → labelOf（下拉/摘要只念 labelOf；概览不重复维护设定；发出去仍是 id）',
        ],
      }
    },
  },
  {
    id: 'engine-retirement-ledger',
    title: '批 CT-1-a：运行面退役账——六件保留功能各有一条"少了它就红"的供给锁；退役件 × facet 引用双向对账（引用了已退役符号的 facet 不许静默失效）；两侧都没尺子的那几件必须自带 lock',
    run: async (ctx) => {
      /* 立案形状（2026-11-11 现读）：拔运行面今天会当场拔掉六件用户点得到的东西
       * （Studio 七动作 / 会话六件 / 追问流式 / model-verify / 诊断包导出 / 能力目录），
       * 四组前提全部仍阻塞。所以 CT-1 的第一步不是删代码，而是把两件事冻成账：
       *   ① 每件保留功能的**供给路径**还在不在——少了它就红，而不是等真机上才发现功能没了；
       *   ② 哪些 facet 引用了退役件——退役时逐条答"这条锁现在锁谁"，不许静默失效。
       * 账里的 facets / jvmTests / min 是生成时现数冻结的声称，这里每次重扫与账比（双向差集）。
       * 两个自陷坑已就地避开：扫描边界取 CHECKS 数组的右边界而不是 EOF（否则最后一个 facet
       * 会把整段变异定义吞进来，把变异靶的锚点读成"引用"）；判据自己提到退役锚点不算引用。 */
      const bad = []
      const ledgerPath = join(ctx.android, 'engine-retirement.json')
      if (!existsSync(ledgerPath)) {
        return { ok: false, detail: ['退役账 engine-retirement.json 不在场：CT-1 的退役面与六件保留功能没有账，拔运行面就是盲删'] }
      }
      let L
      try { L = JSON.parse(ctx.readFile(ledgerPath)) } catch (err) {
        return { ok: false, detail: [`退役账解析不了：${err.message}`] }
      }
      const count = (s, n) => s.split(n).length - 1
      const abs = (rel) => (rel.startsWith('../') ? join(ctx.repo, rel.slice(3)) : join(ctx.android, rel))
      const bodyOf = (rel) => { const p = abs(rel); return existsSync(p) ? stripComments(ctx.readFile(p)) : null }

      /* facet 边界：门禁按域拆到 probes/probe-checks-*.mjs，仍按 4 空格缩进的 id 行切条目。 */
      const probeFiles = readdirSync(join(ctx.android, 'probes'))
        .filter((n) => /^probe-checks-.*\.mjs$/.test(n)).sort()
      if (!probeFiles.length) return { ok: false, detail: ['找不到 probes/probe-checks-*.mjs：扫描面没活着，这把尺子此刻什么都不能证明'] }
      const plines = probeFiles.flatMap((f) => ctx.readFile(join(ctx.android, 'probes', f)).split('\n'))
      const heads = []
      plines.forEach((l, i) => { const m = l.match(/^    id: '([a-z0-9-]+)',/); if (m) heads.push({ id: m[1], start: i }) })
      heads.forEach((h, k) => { h.end = k + 1 < heads.length ? heads[k + 1].start : plines.length })
      const SELF = 'engine-retirement-ledger'
      const liveIds = heads.map((h) => h.id)
      /* 哨兵 facet 必须是一把**仍在场**的尺：probe-watchdog 随批 CT-1-f 整条退役，
       * 拿它当哨兵会让这条对账永远报"通道没活着"。换成 session-store-parity（保留且重指过）。 */
      if (heads.length < 60 || !liveIds.includes('session-store-parity')) {
        return { ok: false, detail: [`facet 扫描面只有 ${heads.length} 条（或 session-store-parity 不在其中）：取样通道没活着，对账的分母不可信`] }
      }
      const referencing = (anchors) => {
        const hit = new Set()
        for (const h of heads) {
          if (h.id === SELF) continue
          const body = plines.slice(h.start, h.end).join('\n')
          if (anchors.some((a) => body.includes(a))) hit.add(h.id)
        }
        return [...hit].sort()
      }

      /* 归宿词表。`keep-pc-fixture` 是 2026-11-13 删除刀当天新增的一档：那一件属 **PC 侧门禁夹具**
       * 而不是设备运行面（真删它会让七道 stepx 闸门装配塌），设计件 §7.4 明写这部分留着。
       * 新增一档必须同批改这里，否则"没有归宿的退役就是盲删"那条会把正确决定判成缺陷。 */
      const DISPOSITIONS = ['retire', 'retire-after-capabilities', 'keep-engine-for-this', 'named-false', 'narrow-ui', 'kotlin-equivalent', 'keep-pc-fixture']
      const surfaces = Array.isArray(L.surfaces) ? L.surfaces : []
      const caps = Array.isArray(L.capabilities) ? L.capabilities : []
      if (!surfaces.length || !caps.length) bad.push(`退役账是空的（surfaces=${surfaces.length} capabilities=${caps.length}）：空账等于没账`)
      let refs = 0
      const zeroRuler = []
      for (const s of surfaces) {
        const body = bodyOf(s.file)
        /* 批 CT-1-f：status=retired 的件**就该不在盘上**（生成器两侧都设了红：没删先翻 / 删了不翻）。
         * 所以这一格分两档，而不是一律"读不到就红"——后者会在真退役那天把整本账判成假账。
         * keepFile 那一格（宿主类留着、退役的只是那一行）仍按"件必须在场 + lock 锚必须命中"判。 */
        if (s.status === 'retired' && !s.keepFile) {
          if (body !== null) bad.push(`退役件 ${s.id} 写着 retired，但 ${s.file} 还在盘上：先落件再翻状态，顺序倒了`)
          continue
        }
        if (body === null) { bad.push(`退役件 ${s.id} 的文件 ${s.file} 在盘上读不到：账在替不存在的件作保`); continue }
        for (const sym of s.symbols || []) {
          if (!body.includes(sym)) bad.push(`退役件 ${s.id} 的符号 ${sym} 在 ${s.file} 里读不到（剥注释后）：锚点漂了或是编的`)
        }
        if (!DISPOSITIONS.includes(s.disposition)) bad.push(`退役件 ${s.id} 的归宿「${s.disposition}」不在允许值里：没有归宿的退役就是盲删`)
        if (!String(s.reason || '').trim()) bad.push(`退役件 ${s.id} 没写归宿理由`)
        if (!String(s.closesIn || '').trim()) bad.push(`退役件 ${s.id} 没写归哪一批关掉`)
        const anchors = [String(s.file).split('/').pop(), ...(s.symbols || [])]
        const live = referencing(anchors)
        const claimed = Array.isArray(s.facets) ? s.facets : []
        refs += claimed.length
        for (const f of claimed) if (!liveIds.includes(f)) bad.push(`退役件 ${s.id} 登记了不存在的 facet「${f}」：幻影登记`)
        const missing = live.filter((f) => !claimed.includes(f))
        const extra = claimed.filter((f) => !live.includes(f))
        if (missing.length) bad.push(`这些 facet 引用了退役件 ${s.id} 但账里没登记：${missing.join(',')} ⇒ 退役时它们会静默失效`)
        if (extra.length) bad.push(`退役件 ${s.id} 登记了 ${extra.join(',')} 但它们现在并不引用它：账比现场多说了话`)
        for (const t of s.jvmTests || []) if (!existsSync(abs(t))) bad.push(`退役件 ${s.id} 登记的 JVM 测试 ${t} 不在场`)
        if (!claimed.length && !(s.jvmTests || []).length) {
          zeroRuler.push(s.id)
          if (!s.lock) bad.push(`退役件 ${s.id} 两侧都没有尺子（facet 0 / JVM 0）却没给 lock：删掉它不会有任何一格红`)
          else {
            const lb = bodyOf(s.lock.file)
            if (lb === null) bad.push(`退役件 ${s.id} 的 lock 文件 ${s.lock.file} 读不到`)
            else if (count(lb, s.lock.needle) < (s.lock.min ?? 1)) bad.push(`退役件 ${s.id} 的 lock 锚点「${s.lock.needle}」命中不足（应 ≥${s.lock.min ?? 1}）：它已经没人钉了`)
          }
        }
      }

      /* 六件保留功能：供给与消费两侧各数一遍，少了它就红。 */
      for (const c of caps) {
        if (!String(c.reason || '').trim()) bad.push(`保留功能 ${c.id} 没写归宿理由`)
        if (!String(c.closesIn || '').trim()) bad.push(`保留功能 ${c.id} 没写归哪一批关掉`)
        if (!DISPOSITIONS.includes(c.disposition)) bad.push(`保留功能 ${c.id} 的归宿「${c.disposition}」不在允许值里`)
        if (String(c.blocker || '').trim() && c.status !== 'blocked') bad.push(`保留功能 ${c.id} 还挂着阻塞 ${c.blocker} 却把状态写成 ${c.status}：不许把仍阻塞的写成已解决`)
        for (const side of ['provider', 'consumer']) {
          const sd = c[side]
          if (!sd) { bad.push(`保留功能 ${c.id} 缺 ${side} 锚：只钉一侧等于没钉`); continue }
          const b = bodyOf(sd.file)
          if (b === null) { bad.push(`保留功能 ${c.id} 的 ${side} 文件 ${sd.file} 读不到`); continue }
          const n = count(b, sd.needle)
          if (n < (sd.min ?? 1)) bad.push(`保留功能 ${c.id} 的 ${side} 供给少了：「${sd.needle}」在 ${sd.file} 现读 ${n} 处（账上 ≥${sd.min ?? 1}）⇒ 这件用户点得到的功能正在被拔掉的路上`)
        }
      }

      /* Studio 那一档：恒 false 还在场时，账里不许把它写成没有阻塞。 */
      const vmBody = bodyOf('app/src/main/java/zcx/datainsight/AppViewModel.kt') || ''
      if (vmBody.includes('studioInProcessReady(): Boolean = false')) {
        const sr = caps.find((c) => c.id === 'studio-readiness')
        if (!sr) bad.push('Studio 就绪度仍恒 false，账里却没有 studio-readiness 这一条：那个"有名字的 false"没人记')
        else if (!String(sr.blocker || '').trim()) bad.push('Studio 就绪度仍恒 false 而账里 blocker 是空的：把"进程内没有配置源"洗成了已就绪')
      }

      /* 生命周期入口（批 CT-1-f 第 5 步要翻转的一格）：账上 host-application-entry 还写 pending 时，
       * 这一格钉的是"引擎引导调用必须在场"；**落件翻 retired 那一天必须把它换成反向锁**
       * （"退役了却还在引导引擎"才该红），否则退役之后这格会永远红着不给过——见 §10.1 第 5 步那条。 */
      if (caps.some((c) => c.disposition === 'keep-engine-for-this')) {
        const ha = bodyOf('app/src/main/java/zcx/datainsight/HostApplication.kt') || ''
        if (!ha.includes('EngineSupervisor.bootstrap')) bad.push('还有功能靠引擎供，但 HostApplication 里的引导调用不在了：引擎起不来而那些功能仍在界面上 ⇒ 用户点了没反应')
      }

      const staticZero = surfaces.filter((s) => !(s.facets || []).length).map((s) => s.id)
      /* A4（CT-1-pre）：账与盘怎么算一致，只在 `engine-retirement-rules.mjs` 一处定义。
       * 这里跑三样：真实账、一条**控制样本**（合成人现场）、规则自带的自证清单——
       * 真实账此刻 13 件全 pending ⇒ 正反向锁只能靠后两者走到红（否则就是"只在出事时才响"的恒绿证书）。 */
      const rules = await import(pathToFileURL(join(ctx.android, 'engine-retirement-rules.mjs')).href)
      for (const m of rules.ledgerStatusIssues({
        surfaces,
        fileExists: (f) => bodyOf(f) !== null,
        symbolPresent: (f, sym) => (bodyOf(f) || '').includes(sym),
        facetRefsFor: (id) => referencing((surfaces.find((s) => s.id === id) || {}).symbols || []),
        /* 先搬后删护栏：退役件里还装着本机供给就红（清单住规则件一处）。 */
        hostsLocalSupply: (file) => {
          const body = bodyOf(file) || ''
          return rules.LOCAL_SUPPLY_CTOR.filter((ctor) => body.includes(ctor))
        },
      })) bad.push(m)
      const ctl = rules.ledgerStatusIssues({
        surfaces: [{ id: 'ctl-retired-but-alive', file: 'ctl.js', symbols: ['Ctl'], status: 'retired' }],
        fileExists: () => true,
        symbolPresent: () => true,
        facetRefsFor: () => [],
      })
      if (!ctl.length) bad.push('控制样本失效：写着 retired 而件与符号仍在场却没被判出 ⇒ 反向锁不灵（不依赖真实账里恰好有人写错状态）')
      for (const v of rules.selfTestViolations()) bad.push(v)
      /* 下限 7 是写死的（不随清单自动涨）：三条状态机正反 + 一条防恒红 + 三条「先搬后删」正反。
       * 清单缩水说明有人删了自证案例，那必须有人当场看一眼——推导出来的下限会在删掉之后照样绿。 */
      if (!Array.isArray(rules.SELF_TEST_CASES) || rules.SELF_TEST_CASES.length < 7) {
        bad.push(`自证清单只剩 ${rules.SELF_TEST_CASES ? rules.SELF_TEST_CASES.length : 0} 条（下限 7）：`
          + '空集合对空集合恒真，这条规则等于没牙（扫描面要有下限）')
      }
      return {
        ok: bad.length === 0,
        detail: bad.length ? bad : [
          `退役账 ${surfaces.length} 件 / 保留功能 ${caps.length} 件；facet 引用对账 ${refs} 处双向无差集（扫描面 ${heads.length} 条 facet，判据自身已摘出）`,
          `静态判据零命中的退役件：${staticZero.join(', ') || '（无）'}——其中两侧都没尺子的 ${zeroRuler.join(', ') || '（无）'} 已各自带 lock`,
          `保留功能 ${caps.length} 件：仍阻塞 ${caps.filter((c) => c.status === 'blocked').map((c) => c.id).join('、') || '（无）'}；已关闭 ${caps.filter((c) => c.status !== 'blocked').map((c) => c.id).join('、') || '（无）'}；供给锚两侧各数一遍都在场`,
        ],
      }
    },
  }
  ]
}
