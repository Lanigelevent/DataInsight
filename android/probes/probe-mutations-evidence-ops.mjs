/* 自动拆分自 ci-probe.mjs：evidence-ops 域的变异自证（106 支）。 */
export function createEvidenceOpsMutations(env) {
  const { join, normalizeEol, patch, readFileSync, rmSync, writeFileSync } = env
  return [
  {
      name: '进程内那路只进历史不上屏（真机第四轮那个红的形状回来）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '                is InProcessOutcome.Narrated -> {\n' +
        '                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)\n' +
        '                    modelAction?.let { host.completeModelAction(it, host.actionSha("$reportId:${outcome.report.report}")) }\n' +
        '                }',
        '                is InProcessOutcome.Narrated -> {\n' +
        '                    val reportId = ""\n' +
        '                }'),
    },
  {
      name: '发布时漏掉卡片那一格（报告算出来了但界面读不到，追问也复用不到）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ReportPublisher.kt',
        '\n                agentReport = report,\n', '\n'),
    },
  {
      name: '分析发起不再交给进程内那一路（点了开始分析没反应）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/RunFlow.kt',
        '    analysisRunCoordinator.runInProcessAnalysis(datasetId, snapshot, context)\n',
        ''),
    },
  {
      name: '进程内那路回写前不判轮次（上一轮晚到的报告会关掉新一轮的"正在分析"）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {\n' +
        '                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }\n' +
        '                return@launch\n' +
        '            }\n' +
        '            when (outcome) {\n' +
        '                is InProcessOutcome.Narrated -> {',
        '            when (outcome) {\n' +
        '                is InProcessOutcome.Narrated -> {'),
    },
  {
      name: '进程内追问那路回写前不判轮次（晚到的回答盖掉新一轮）',
      expect: ['report-view-contract', 'run-identity'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {\n' +
        '                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }\n' +
        '                return@launch\n' +
        '            }\n' +
        '            when (outcome) {\n' +
        '                is InProcessFollowup.Answered -> {',
        '            when (outcome) {\n' +
        '                is InProcessFollowup.Answered -> {'),
    },
  {
      name: '按了停止仍把这一轮落地成报告（取消位只在模型那支被读）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '            if (host.inProcessCanceled) {', '            if (host.inProcessCanceled && false) {'),
    },
  {
      name: '沙箱目录指回引擎的 data（同根双写）⇒ 分家锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppViewModel.kt',
        'const val SANDBOX_DIR = "datasets"', 'const val SANDBOX_DIR = "data"'),
    },
  {
      /* 2026-11-12 设备现场：这台专用模拟器的 node 运行时缺 libz.so.1，引擎从未"就绪"，
       * 于是清单与目录的加载点（只挂在 health 那一支）从来没跑过。 */
      name: '冷启动不再加载数据集清单与目录（把本机数据闸在引擎健康那一支上）⇒ ⑧ 红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppViewModelStart.kt',
        '    loadCatalog()\n    stateFlow.update { it.copy(reportEngines = AgentHost.declaredReportEngines()) }\n    loadDatasets(stateFlow.value.datasetQuery)',
        '    // 变异体：等引擎就绪再加载'),
    },
  {
      name: '冷启动只加载清单不加载目录（能力面又被引擎闸住）⇒ ⑧ 的第二条红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppViewModelStart.kt',
        '    loadCatalog()\n    stateFlow.update { it.copy(reportEngines = AgentHost.declaredReportEngines()) }\n    loadDatasets(stateFlow.value.datasetQuery)',
        '    loadDatasets(stateFlow.value.datasetQuery)'),
    },
  {
      name: '读不出的记录不再交进状态（沙箱点名了但界面看不见）⇒ ⑨ 的出处锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt',
        'dataProblems = summaries.problems.map { DatasetProblem(it.file, it.reason) },',
        'dataProblems = emptyList(),'),
    },
  {
      name: '数据集页不再摊开读不出的记录（「请先处理」回到没有入口）⇒ ⑨ 的界面锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
        'if (state.dataProblems.isNotEmpty()) {', 'if (false) {'),
    },
  {
      name: '导入被拒那句改回"拒绝自动淘汰"（文案窄于行为）⇒ ② 形红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/DatasetSandbox.kt',
        '"库里有 ${listing.problems.size} 件读不出或不安全的记录，这一轮导入被拒绝（不只是不自动淘汰——新数据也没进来）；" +',
        '"存在损坏或不安全的记录，拒绝自动淘汰；请先处理：" +'),
    },
  {
      name: '第二套编号又长回来（引擎临时副本编号复活）⇒ 反向锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        'fun onDatasetChanged() {',
        'val engineDatasetId: String = ""\n    fun onDatasetChanged() {'),
    },
  {
      name: '通用 exec 通道复活（绕过沙箱的后门）⇒ 退休锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt',
        'fun dismissRunError() {',
        'fun runAbility(method: String, params: Map<String, Any?>) = Unit\nfun dismissRunError() {'),
    },
  {
      name: '列画像不再由本机现算（又回去依赖别处的画像）⇒ 原料锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        'ColumnProfiles.of(summarize(dataset))', 'emptyList()'),
    },
  {
      name: '迁移失败的说明失去显示路径（没搬成演成没数据）⇒ 说话锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
        'NoteBanner(migrationNote)', 'NoteBanner("")'),
    },
  {
      name: '迁移不再跳过点名的临时副本（删光再重启又被搬回权威）⇒ 排除锁红',
      expect: 'dataset-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/DatasetSandbox.kt',
        'if (id in tempIds) {', 'if (false && id in tempIds) {'),
    },
  {
      name: 'fods 那一档从判定树里摘掉（改名的 flat ODF 掉进兜底）⇒ 逐档在场红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'if (ext == "fods") {', 'if (ext == "zzz") {'),
    },
  {
      name: 'OLE 魔数那一判被改成重复 PDF（旧 xls 不再先于扩展名拒）⇒ 顺序与档位红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'require(!LocalImportFormats.startsWith(bytes, OLE_MAGIC)) {',
        'require(!LocalImportFormats.startsWith(bytes, PDF_MAGIC)) {'),
    },
  {
      name: 'zip 不再按包内部件认 xlsx（改名的 xlsx 掉进文本分派）⇒ zip 五部件红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        '"xl/workbook.xml" in found -> {',
        '"xl/workbook.xml" in foundX -> {'),
    },
  {
      name: 'ods 不再用暂抄件的首表函数（自己重拼一份）⇒ 复用出处红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'fromTable(parseOdsFirst(stream()), "ods")',
        'fromTable(parseOds(stream()).first().table, "ods")'),
    },
  {
      name: '体积上限的 require 被换成恒真（常量还在但没人判）⇒ 前置检查红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'require(bytes.size.toLong() <= MAX_FILE_BYTES) {', 'require(true) {'),
    },
  {
      name: 'NUL 检查摘掉（二进制冒充文本被当分隔文本硬解）⇒ 判定树红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'require(!body.substring(0, minOf(4096, body.length)).contains(Char(0))) { LocalImportFormats.hintFor(ext) }',
        'require(true) { LocalImportFormats.hintFor(ext) }'),
    },
  {
      name: '不认识的扩展名不再拒（.dat 也拿 CSV 解析器糊一张表）⇒ 兜底红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'require(legacy) { LocalImportFormats.hintFor(ext) }', 'require(true) { LocalImportFormats.hintFor(ext) }'),
    },
  {
      name: '列数上限从 512 漂到 1024（引擎口径没跟着改）⇒ 数字两侧比红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextSupport.kt',
        'const val MAX_COLUMNS = 512', 'const val MAX_COLUMNS = 1024'),
    },
  {
      name: '行上限从 10000 漂到 20000（一张表静默多带一万行）⇒ 数字两侧比红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/ImportRowCap.kt',
        'const val MAX_ROWS = 10_000', 'const val MAX_ROWS = 20_000'),
    },
  {
      name: '包裹字段名单砍成三个（records 那类文件当场变报错）⇒ 名单红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextTables.kt',
        'private val WRAP_KEYS = listOf("rows", "data", "records", "items", "list", "result")',
        'private val WRAP_KEYS = listOf("rows", "data", "items")'),
    },
  {
      name: '对象数组的布尔改回小写（同一份 json 换面前后两种单元格）⇒ 语义红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextSupport.kt',
        'is Boolean -> if (value) "TRUE" else "FALSE"', 'is Boolean -> value.toString()'),
    },
  {
      name: '列序改回 org.json 的 keys()（换面前后两种列序，且不报错）⇒ 列序来源红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextTables.kt',
        'LocalJsonSource.objectKeys(slice).forEach { key -> if (key !in keys) keys.add(key) }',
        'item?.keys()?.forEach { key -> if (key !in keys) keys.add(key) }'),
    },
  {
      name: 'finalize 那一刀换成截行（引擎的 json / html / md 三档根本不截）⇒ 两刀分档红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextSupport.kt',
        'ImportRowCap.noteOf(rows, totalRows, alreadyTruncated = false)',
        'ImportRowCap.cap(rows, totalRows, alreadyTruncated = false).second'),
    },
  {
      name: '二进制那一族不补行上限那一刀（10002 行的 Excel 静默全进）⇒ 补刀红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'ImportRowCap.cap(table.rows, table.totalRows, table.truncated)', 'table.rows to emptyList()'),
    },
  {
      name: '顶层简单值数组那条 note 换了话（基准里逐字钉着它）⇒ 语义红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextTables.kt',
        'notes.add("JSON 顶层是简单值数组，已按单列「值」导入")', 'notes.add("JSON 顶层是简单值数组")'),
    },
  {
      name: '行上限告警的措辞被改写（两处各写一遍的开头）⇒ 措辞只住一处红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/ImportRowCap.kt',
        'fun note(total: Int, kept: Int): String = "源表共 $total 行，按上限只导入前 $kept 行"',
        'fun note(total: Int, kept: Int): String = "源表共 $total 行，只导入前 $kept 行"'),
    },
  {
      name: '非 UTF-8 那条解码 note 换了措辞（基准里 utf16le / gb18030 各钉着一条）⇒ 语义红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'notes.add("文件按 ${decoded.encoding} 解码（不是 UTF-8）")', 'notes.add("文件已自动解码")'),
    },
  {
      name: '支持清单少一项（那句"支持哪些"给用户一个错的下一步）⇒ 名册两侧比红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalImportFormats.kt',
        '"csv / tsv / txt", "json", "xlsx / xlsm", "ods / fods", "docx / doc", "pdf", "pptx / ppt", "html / htm", "md / markdown",',
        '"csv / tsv / txt", "json", "xlsx / xlsm", "ods / fods", "docx / doc", "pptx / ppt", "html / htm", "md / markdown",'),
    },
  {
      name: '延后名单里 xls 那句动作被改成"请重装 Excel"（用户照做也导不进来）⇒ 拒答逐字红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalImportFormats.kt',
        'Triple("xls", "旧版 Excel 的二进制格式（BIFF8）", "请在 Excel / WPS 里「另存为」.xlsx 后再导入"),',
        'Triple("xls", "旧版 Excel 的二进制格式（BIFF8）", "请重装 Excel 后再导入"),'),
    },
  {
      name: '扩展名表把 tsv 摘掉（引擎仍按分隔文本处理，本机改口拒收）⇒ 四张表两侧比红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalImportFormats.kt',
        'val TEXT_EXT = setOf("csv", "tsv", "txt")', 'val TEXT_EXT = setOf("csv", "txt")'),
    },
  {
      name: '导入路径把解析交回引擎（第二权威入口复活）⇒ 不问引擎那把红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/ImportDecision.kt',
        'val table = runCatching { LocalTableImport.parse(name, bytes, sheetNotes = true) }\n            val ext = LocalImportFormats.extensionOf(name)',
        'val table = runCatching { Result.failure<zcx.datainsight.platform.dataset.LocalTable>(IllegalStateException()) }\n            val ext = LocalImportFormats.extensionOf(name)'),
    },
  {
      name: '对账只查"夹具在基准里"这一侧（基准留着已删的夹具查不出来）⇒ 两侧覆盖红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/java/zcx/datainsight/platform/dataset/LocalImportParityTest.kt',
        'val missing = (onDisk - inBaseline).sorted()', 'val missing = emptyList<String>()'),
    },
  {
      name: '基准的 generator 改指一个不相干的引擎文件（对账失去出处）⇒ 出处登记红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/baseline.json',
        '"generator": "stepx/lib/table-formats.js:parseTableFile"',
        '"generator": "stepx/lib/whatever.js:parseTableFile"'),
    },
  {
      name: 'numberText 退回 Kotlin 自己的排版（1e-7 变 1.0E-7、1e21 变 1.0E21，而行列数照样对）⇒ 数字文本形式红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTextSupport.kt',
        'private fun numberText(value: Number): String = NumberTextForm.jsNumberText(value.toDouble())',
        'private fun numberText(value: Number): String = value.toString()'),
    },
  {
      name: '数字文本的期望按 Kotlin 习惯改写（1e21 那组写成 1.0E21）⇒ 期望形状红：这条一漂就等于把缺陷写成标准',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/java/zcx/datainsight/platform/dataset/LocalNumberTextTest.kt',
        '1e21 to "1e+21"', '1e21 to "1.0E21"'),
    },
  {
      name: '差异账里抹掉一条的 closesIn（已知差异没有归属，就会变成长期豁免）⇒ 归属红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/divergences.json',
        '"closesIn": "同 bare-key：归到报错话术那一条一起判"', '"closesIn": ""'),
    },
  {
      name: '把 .gitattributes 里 import-fixture 那条 -text 抹掉（行尾过滤器又能改写金标夹具）⇒ 复现性规则红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, '.gitattributes',
        'android/app/src/test/resources/import-fixture/** -text', 'android/app/src/test/resources/import-fixture/** text'),
    },
  {
      name: '求最短位长那一判被换成恒真（第一档就收，谁也不回读）⇒ 最短可回读红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/NumberTextForm.kt',
        'if (candidate.toDouble() == abs) {', 'if (candidate.isNotEmpty()) {'),
    },
  {
      name: '同一份夹具既在逐格基准又在差异账（改名成基准里已有的名字）⇒ 两侧互斥红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/divergences.json',
        '"bare-key.json": {', '"ragged.csv": {'),
    },
  {
      name: 'xlsx 列宽退回按表头行取（ragged 尾部全空列被裁掉）⇒ local-file-import 红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/vendor/stragent/XlsxParser.kt',
        'val width = cleaned.maxOf { it.size }',
        'val width = cleaned.first().size'),
    },
  {
      name: 'ragged.xlsx 从逐格基准删掉（尾部全空列又没人对账）⇒ local-file-import 红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/baseline.json',
        '"ragged.xlsx": {', '"ragged-closed.xlsx": {'),
    },
  {
      name: '设备腿留着但被测包 sha 抹空（读数不知道挂在哪个构建上）⇒ 设备腿登记红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/divergences.json',
        '"apkSha256": "9b4028f897147921637e7cf4d47f1365f893ef01c9cd22fcdbaf0b007546563a",', '"apkSha256": "",'),
    },
  {
      name: '差异账只留 JVM 读数、把设备侧那句原话抹掉（两平台答案不同这件事重新变成没人知道）⇒ 设备侧读数红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/divergences.json',
        '"said": "文件导入失败：表格没有表头：第一行是空的，无法确定列名",', '"said": "",'),
    },
  {
      name: '设备腿的复跑驱动器指向盘上读不到的路径（名字还在、下一班重造）⇒ 设备腿登记红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/test/resources/import-baseline/divergences.json',
        '"driver": "android/import-device-probe.mjs",', '"driver": "android/import-device-probe-renamed.mjs",'),
    },
  {
      /* 批 CL/T1c：界面现为四项（导出 / 按表格重导 / 按正文重导 / 删除）。
       * 这一支把驱动漏成三项 ⇒ 菜单同源锁必须红。 */
      name: '菜单期望漏掉按正文重导（界面仍有四项）⇒ 驱动与界面不同源红',
      expect: 'dataset-menu-parity',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "const MENU_ACTIONS = ['导出', '按表格重导', '按正文重导', '删除'];",
        "const MENU_ACTIONS = ['导出', '按表格重导', '删除'];"),
    },
  {
      /* 反方向：界面加了一项而驱动没跟上。只钉驱动那一侧的尺子会在这支下存活。 */
      name: '界面菜单多出一项而驱动没跟上 ⇒ 驱动与界面不同源红',
      expect: 'dataset-menu-parity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt',
        'actions = listOfNotNull(',
        'actions = listOfNotNull(\n                        CardAction(text = "分享", icon = Icons.Filled.Share, onClick = onExport),'),
    },
  {
      name: '把列角色塞进 styleOverrides（账本碰模型载荷，契约 §3 边界被破）⇒ fact-ledger-roles-local 红',
      expect: 'fact-ledger-roles-local',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/FactLedger.kt',
        'object FactLedgerBuilder {',
        'object FactLedgerBuilder {\n    private val leak = mapOf("styleOverrides" to "roles") // 变异体：列角色进模型载荷'),
    },
  {
      name: '某一格 engine 翻回 true（本机实现还在，可界面以为文件由引擎生成）⇒ export-engine-flag-honesty 红',
      expect: 'export-engine-flag-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ExportFormat.kt',
        '    MD("md", "Markdown", "text/markdown", false, false',
        '    MD("md", "Markdown", "text/markdown", true, false'),
    },
  {
      name: '导出路径不再调本机实现（七种实现成了没人走的死路）⇒ export-engine-flag-honesty 红',
      expect: 'export-engine-flag-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/domain/usecase/export/RenderReportExportUseCase.kt',
        'ReportExports.of(formatId, document, dataset)',
        'byteArrayOf()'),
    },
  {
      name: '导出绕过脱敏器直接拼一份 DTO（渲染层拿到了未过尺子的正文）⇒ sanitized-export 红',
      expect: 'sanitized-export',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt',
        'val document = ReportSanitizer.sanitize(',
        'val document = zcx.datainsight.platform.export.SanitizedReportDocument('),
    },
  {
      name: '数据表原文被说成已脱敏（rawData 恒 false）⇒ sanitized-export 红',
      expect: 'sanitized-export',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/export/ExportController.kt',
        'val rawData = dataFormats || (format == ExportFormat.XLSX && dataset != null)',
        'val rawData = false'),
    },
  {
      name: '分享跳过预览直接交给系统面板（用户没机会看脱敏结果）⇒ sanitized-export 红',
      expect: 'sanitized-export',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/actions/ActionController.kt',
        'sharePreview = SharePreviewState(document.title, document.summary, document.preview),',
        'sharePreview = null,'),
    },
  {
      name: '报告卡复制 Markdown 绕过统一脱敏（G-4）⇒ sanitized-export 红',
      expect: 'sanitized-export',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt',
        'extras.sanitizeReport?.invoke(report.headline, markdown)',
        'null'),
    },
  {
      name: '本机实现少一种格式的分支（那一种掉进"不支持的导出格式"）⇒ export-engine-flag-honesty 红',
      expect: 'export-engine-flag-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/export/ReportExports.kt',
        '            "json" -> (TableText.jsonRows(requireDataset(dataset)) + "\\n").toByteArray(Charsets.UTF_8)\n',
        ''),
    },
  {
      name: '暂抄件丢来源 sha 登记（vendor 变成躲 detekt 的暗仓）⇒ vendor-copy-registered 红',
      expect: 'vendor-copy-registered',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/vendor/stragent/XlsxParser.kt',
        '// 来源文件 sha256:',
        '// 来源文件 sha256-removed:'),
    },
  {
      /* S4-A 的三支：差异账 empty-first 关闭之后，这三处任何一处塌回去都是"再关一次又开了"。 */
      name: 'S4-A 挑表口径退回"第一张"（首表只有表头也算有数据）⇒ local-file-import 红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/vendor/stragent/XlsxParser.kt',
        'sheets.indexOfFirst { it.table.columns.isNotEmpty() && it.table.rows.isNotEmpty() }',
        'sheets.indexOfFirst { true }'),
    },
  {
      name: '跳过空表的说明被多表开关一起收起来（单表路径又"整张表给不出"）⇒ local-file-import 红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/dataset/LocalTableImport.kt',
        'if (book.selected > 0) add(',
        'if (sheetNotes && book.selected > 0) add('),
    },
  {
      name: '缺工作表部件退成"没有工作表"（坏文件的形状被抹平）⇒ local-file-import 红',
      expect: 'local-file-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/vendor/stragent/XlsxParser.kt',
        '的数据部件缺失，这个文件可能已损坏',
        '里没有任何工作表'),
    },
  {
      name: '外发降级闸改恒发（同意关闭也送样本行）⇒ egress-consent-gate 红',
      expect: 'egress-consent-gate',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/EgressPolicy.kt',
        'consentGranted || !briefHasSampleRows || upstreamCanSuppressSamples',
        'true // 变异体：恒发'),
    },
  {
      /* 批 CO-1 的七支：每支打映射契约 §2 的一种塌法，断言与变异一一对应（一格一牙）。 */
      name: '门禁修订轮数不再从上游取（写死 0）⇒ 映射处键缺格红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/ReportView.kt',
        'r.gateRevisions, provenance',
        '0, provenance'),
    },
  {
      name: '要点层改从 agentPlan 取（classic 恒空 ⇒ 界面永远空白）⇒ agent 四键回流红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/ReportView.kt',
        'ReportBody(r.report, r.chapters)',
        'ReportBody(r.report + r.agentPlan.joinToString(), r.chapters)'),
    },
  {
      /* 「删一行就免检」这个出口必须堵死：覆盖面是从契约表读的，摘掉一行会让三个键变成锁里的孤儿。 */
      name: '把契约 §2 的来源那一行摘掉（删行当豁免）⇒ 表与锁两侧不同源红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'records/archive-2026-12-03-doc-restructure/02-architecture/agent-contract-v1.md',
        '| `sources` / `usedWeb` / `webFailed` | 第三层来源 | 首期 `useWeb=false` |',
        '| 变异体：这一行被摘掉 | — | — |'),
    },
  {
      name: '溯源档位折进门禁结果（本仓数对不上与上游修不干净分不出）⇒ 独立入参红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/ReportView.kt',
        'fun of(r: InsightResult, provenance: ProvenanceVerdict)',
        'fun of(r: InsightResult)'),
    },
  {
      name: '重试不丢该章旧片段（重写稿前面叠着旧稿）⇒ attempt 口径红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/ReportView.kt',
        'if (buf == null || buf.attempt != d.attempt) {',
        'if (buf == null) {'),
    },
  {
      name: '正文改按帧到达序拼（章序被到达序带走）⇒ 章号拼接口径红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/ReportView.kt',
        'chapters.entries.sortedBy { it.key }',
        'chapters.entries'),
    },
  {
      name: '进程内结果类名打回 AgentReport（声明处）⇒ 与 Node 路径同名裸用红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt',
        'data class AgentRunResult(',
        'data class AgentReport('),
    },
  {
      name: '构造点打回旧名（声明没打回）：就近解析接错类型的一种 ⇒ 三名齐检查与裸用扫描双红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt',
        'return AgentRunResult(',
        'return AgentReport('),
    },
  {
      /* 批 CO-2 又四支：钉的是**生产者**那条线（排期 §三② 第 6/7 步）。
       * 攒串的规矩上一轮已有三支，但"有人喂吗"是另一个问题——这一族本仓的口径是
       * 接线要有一条不花钱的运行时/静态证明，形参在场不等于值有人交。 */
      name: 'AgentHost 不再把正文增量交进宿主上下文（上游 null = 连请求形态都不改）⇒ 流式生产者红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt',
        'bodyListener = onBody,',
        'bodyListener = null,'),
    },
  {
      name: '攒好的正文不回写界面（累积器照跑、屏幕不亮）⇒ agentStreamText 那格红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        'host.state.update { it.copy(agentStreamText = text) }',
        'host.state.update { it }'),
    },
  {
      name: '进程内那路把取消位丢了（形参回默认恒 false）⇒ 按停止只断得掉 Node 那侧',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt',
        '            cancelSignal = cancel,\n            context = context,\n            engineId = ctx.reportEngineId,\n            localBrief = LocalReportPolicy.isLocal((ctx.plan as? ChannelPlan.Classic)?.channel),',
        '            context = context,\n            engineId = ctx.reportEngineId,\n            localBrief = LocalReportPolicy.isLocal((ctx.plan as? ChannelPlan.Classic)?.channel),'),
    },
  {
      name: 'ViewModel 交的取消位写死成 false（形状在、值恒假）⇒ 取消位那格红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppServices.kt',
        'cancel = { vm.inProcessCanceled },',
        'cancel = { false },'),
    },
  {
      /* 批 CO-2 又三支（账本供图，D-6 的"诚实补路"）：三支各打一条断言，不叠在一个表达式上。 */
      name: '确定性叙述那路把图交回空表（有聚合却不画）⇒ 供图出处那格红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        '        quality = qualityOf(ledger),\n        charts = LedgerCharts.of(ledger),\n        loop = null,\n        provenance = narr.provenance,\n        semanticContext = SemanticDefinitions.context(),\n        evidence = evidence,\n    )\n\n    /**\n     * T-AMOO-NARRATE-1',
        '        quality = qualityOf(ledger),\n        charts = emptyList(),\n        loop = null,\n        provenance = narr.provenance,\n        semanticContext = SemanticDefinitions.context(),\n        evidence = evidence,\n    )\n\n    /**\n     * T-AMOO-NARRATE-1'),
    },
  {
      name: '模型路径报告退回不交执行口径抬头（口径与依据整块消失）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        'reportHeader = headerOf(run, ctx, engine),',
        'reportHeader = "",'),
    },
  {
      name: '模型路径报告退回不交质量四维（质量段不存在）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        '            quality = qualityOf(ledger),\n            charts = LedgerCharts.of(ledger),',
        '            quality = emptyList(),\n            charts = LedgerCharts.of(ledger),'),
    },
  {
      name: '模型路径抬头不接本轮用量行（D-148 回红）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        'ctx.usageLine?.invoke()?.takeIf { it.isNotBlank() }?.let { appendLine(it) }',
        '// 变异体：不出本轮用量行'),
    },
  {
      name: '模型循环不接本轮溯源裁决（抬头与摘要的审计状态分叉）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        'val loop = loopOf(run.agentTrace, run.view.usage.truncated, run.elapsedMs, auditStatusOf(run.verdict))',
        'val loop = loopOf(run.agentTrace, run.view.usage.truncated, run.elapsedMs, "")'),
    },
  {
      name: '模型循环把审计状态丢掉（界面摘要永远说未跑）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        'auditStatus = auditStatus,',
        'auditStatus = "",'),
    },
  {
      name: '本轮用量窗口不从台账现数（抬头行编造）',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppServices.kt',
        'ModelUsageLedger.countBetween(usageDir, runStartedAt, endedAt)',
        'null'),
    },
  {
      name: '账本供图自己另认一套标签（不再复用 ChartShapes）⇒ 两路口径分叉那格红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/LedgerCharts.kt',
        'ChartShapes.isRealLabel(it.label)',
        'it.label.isNotBlank()'),
    },
  {
      name: '图的点数上限从 12 改成 40（引擎那侧 slice(0, 12) 的口径被单独放宽）⇒ 上限同形那格红',
      expect: 'report-view-contract',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/LedgerCharts.kt',
        'const val MAX_POINTS = 12',
        'const val MAX_POINTS = 40'),
    },
  {
      /* 批 CO-2 的六支：三条钉"消费点"，三条钉"S1 的临时状态不许被演成已接通"。 */
      name: '归档不再写「数字回溯」那一行 ⇒ 历史里永远没法复核（provenance-consumed 红）',
      expect: 'provenance-consumed',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'report.provenance?.let { lines += "- 数字回溯：${it.words}" }',
        '// 变异体：归档不写这一行'),
    },
  {
      name: '界面不念那句档位说明 ⇒ 纯层算出来的东西到不了用户眼前（provenance-consumed 红）',
      expect: 'provenance-consumed',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt',
        'report.provenance?.let { Text(it.words, style = style, color = color) }',
        'Unit'),
    },
  {
      name: 'SKIPPED 与 PASSED 共用同一句话 ⇒ 三态失真（"没核对过"被说成"核对通过"）',
      expect: 'provenance-consumed',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt',
        'SKIPPED("skipped", "没有可核对的数（不代表通过）"),',
        'SKIPPED("skipped", "已逐条回溯：正文里的数字都能对回这张表"),'),
    },
  {
      name: 'readiness 硬编成 true（为了让模型路"跑起来"）⇒ 就绪度锁红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/ModelAccess.kt',
        'keyConfigured = key is KeyReceipt.Present,',
        'keyConfigured = true,'),
    },
  {
      name: '无需 Key 的 OpenAI 兼容服务又被 Key 门禁挡住（列表就绪但实跑确定性）',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt',
        'openAiReady = access.apiReady,',
        'openAiReady = access.key is KeyReceipt.Present,'),
    },
  {
      name: '把 chosen 写死成 OPENAI（不从接入面读）⇒ 通道同源锁红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRequestFactory.kt',
        '\n            chosen = access.chosen,',
        '\n            chosen = zcx.datainsight.platform.agent.Channel.OPENAI,'),
    },
  {
      /* 现实中的那种"先让它跑起来"：不抛了，交一份空正文——症状会被读成"模型答了个空的"，
       * 而真相是通道根本没接。占位端口只有一个失败点（streamChat 委托给 chat），所以锚点恰好命中一次。 */
      name: '未接通的模型端口改成静默返回空正文 ⇒ 占位不再大声失败（in-process-interim-honesty 红）',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/UnprovisionedLlmClient.kt',
        '): ChatResult = die()',
        '): ChatResult = ChatResult("", 0, false)'),
    },
  {
      /* CW-2 之后这支的同形靶：不是"给 AgentHost 塞真客户端"（那已经是对的），
       * 而是**给没选通道的确定性问题塞真客户端**——那等于用户没选任何东西也往模型发了请求。 */
      name: '给"没选通道"那一档塞一个真客户端（空配置也塞）⇒ plan 与客户端同源锁红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt',
        'is ChannelPlan.Deterministic -> UnprovisionedLlmClient()',
        'is ChannelPlan.Deterministic -> OpenAiCompatLlmClient(ModelEndpoint("", "", ""))'),
    },
  {
      /* 这支只打"两个入口收在同一个失败点"那一条断言：die() 还在、仍会抛，
       * 但 streamChat 不再委托给 chat ⇒ 将来改失败方式时只改一处就会分叉，锁要看得见。 */
      name: 'streamChat 不再委托给 chat（两个入口各写一份失败方式）⇒ 委托点断言红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/UnprovisionedLlmClient.kt',
        '): ChatResult = chat(model, messages, temperature, maxTokens)',
        '): ChatResult = die()'),
    },
  {
      name: 'Studio 就绪度真生产者被硬编成 true（其实没读本地会话）⇒ 假就绪红',
      expect: ['in-process-interim-honesty', 'studio-kotlin-wiring', 'engine-retirement-ledger'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/access/AccessController.kt',
        'fun studioInProcessReady(): Boolean = localServices.studioClient?.inProcessReady() ?: false',
        'fun studioInProcessReady(): Boolean = true'),
    },
  {
      name: '无障碍改成"开着任何服务就算就绪"（TalkBack 也会被当成 AMOO）⇒ 只认我方组件那条红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/cap/device/DeviceReadiness.kt',
        "enabled.orEmpty().split(':').any { it.equals(ModelAccess.A11Y_COMPONENT, ignoreCase = true) }",
        'enabled.orEmpty().isNotBlank()'),
    },
  {
      name: '停止不再掐在途模型调用（只留协作式取消位）⇒ 停止第二半红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        'host.activeClients.cancel(ActiveClients.Slot.ANALYSIS)',
        'host.activeClients.current(ActiveClients.Slot.ANALYSIS)'),
    },
  {
      name: '模型异常不接住直接上抛（协程一崩 agentRunning 永远是真的）⇒ 界面静默挂起那一形红',
      expect: 'in-process-interim-honesty',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        'InProcessOutcome.Unavailable(failure.userMessage)',
        'throw e'),
    },
  {
      /* 批 CO-2 的五支（in-process-settings-authority）：①键的出处 ②发的是 id 还是显示串
       * ③接线是否在位 ④第三份真值（对照表）⑤越界去动 Node 那侧的权威。 */
      name: '把 STYLE 那格的键从上游别名改成自写的 "analysis.style" ⇒ 键名出现第二份真值（in-process-settings-authority 红）',
      expect: 'in-process-settings-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/InProcessSettings.kt',
        'ReportLib.STYLE_PREF_KEY to ReportLib.getReportStyle(prefs).id,',
        '"analysis.style" to ReportLib.getReportStyle(prefs).id,'),
    },
  {
      name: '把显示串 brief 当引擎入参发出去 ⇒ 中文轴值被当 id 用，静默回退默认包（in-process-settings-authority 红）',
      expect: 'in-process-settings-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt',
        '            ctx.overrides,\n            cancelSignal = cancel,',
        '            ctx.brief,\n            cancelSignal = cancel,'),
    },
  {
      name: '发出口改成空表（接了但没接上）⇒ 设定不再从落盘存储现取（in-process-settings-authority 红）',
      expect: 'in-process-settings-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppServices.kt',
        'overrides = { InProcessSettings.overrides(vm.accessPrefs) },',
        'overrides = { emptyMap() },'),
    },
  {
      name: '在纯层里补一张「47 id ↔ 6 中文档」对照表（最省事的"统一"写法）⇒ 第三份真值被抓住（in-process-settings-authority 红）',
      expect: 'in-process-settings-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/InProcessSettings.kt',
        'object InProcessSettings {',
        'object InProcessSettings {\n    private val ENGINE_ALIAS = mapOf("ecommerce" to "零售", "general" to "通用", "finance" to "金融")'),
    },
  {
      name: '顺手把 Node 那侧的取数也接到 ReportLib（越出 N1 范围）⇒ 边界锁红（in-process-settings-authority 红）',
      expect: 'in-process-settings-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/AnalysisOptions.kt',
        'fun specs(reportAbility: AbilityDescriptor?): List<AnalysisOption> {',
        'private val LIB_IDS = com.stragent.core.report.ReportLib.industries.map { it.id }\n    fun specs(reportAbility: AbilityDescriptor?): List<AnalysisOption> {'),
    },
  {
      name: '分析设定不再把 enumTitles 带进显示名（下拉退回 id）⇒ 中文化锁红',
      expect: 'in-process-settings-authority',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/AnalysisOptions.kt',
        'valueLabels = spec.enumTitles,',
        'valueLabels = emptyMap(),'),
    }
  ]
}
