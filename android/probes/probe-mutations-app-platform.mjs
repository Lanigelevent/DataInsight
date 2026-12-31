/* 自动拆分自 ci-probe.mjs：app-platform 域的变异自证（119 支）。 */
export function createAppPlatformMutations(env) {
  const { join, normalizeEol, patch, readFileSync, rmSync, writeFileSync } = env
  return [
  {
      name: 'targetSdk 34 → 28（4.6 拍板钉被悄悄改回）',
      expect: 'sdk-levels',
      apply: (dir) => {
        const p = join(dir, 'android/app/build.gradle')
        // 锚到行首：注释行以 `//` 开头，这张正则只改声明那一行（普通 replace 会先改到注释）。
        const out = readFileSync(p, 'utf8').replace(/^(\s*)targetSdk 34\b/gm, '$1targetSdk 28')
        writeFileSync(p, out)
      },
    },
  {
      name: '客户端塞回 WebView（D3-D-032 决策 3 被推翻）',
      expect: 'no-webview',
      apply: (dir) => {
        const p = join(dir, 'android/app/src/main/java/zcx/datainsight/ui/AppRoot.kt')
        // 只做**加法**（前插一行 import），不整文件覆盖：覆盖会把 AppRoot 里的归档/
        // 角色/样例接线一起抹掉，三条镜像判据跟着变红，就看不出"只红该红的那条"了。
        writeFileSync(p, `import android.webkit.WebView\n${readFileSync(p, 'utf8')}`)
      },
    },
  {
      name: 'detekt maxIssues 0 → 5（判据失守）',
      expect: 'detekt',
      apply: (dir) => {
        const p = join(dir, 'android/config/detekt/detekt.yml')
        writeFileSync(p, readFileSync(p, 'utf8').replace('maxIssues: 0', 'maxIssues: 5'))
      },
    },
  {
      name: 'ML Kit keep 规则被摘（R8 全模式下 OCR 运行期 NPE）⇒ detekt/规则锁红',
      expect: 'detekt',
      apply: (dir) => patch(dir, 'android/app/proguard-rules.pro',
        '-keep class com.google.mlkit.** { *; }\n', ''),
    },
  {
      /* S10：这条不是假想形状——"没有 Android Lint"在本仓藏了很久，现在它跟着 detekt 那一步跑。 */
      name: '门禁的 detekt 那一步摘掉 Android Lint（静态绿又盖住"没有 Lint"）',
      expect: 'detekt',
      stillGreen: ['agent-core-wiring'],
      apply: (dir) => patch(dir, 'android/di-gate.cmd',
        'detekt :app:lintDebug --no-daemon -q', 'detekt --no-daemon -q'),
    },
  {
      /* S7 批：这一支不是假想形状——S5 批新增的 5 件 platform 文件真的都没以换行收口，
       * 而当时文档写的是"0 债"（没真跑 detekt）。静态那一半现在由 detekt facet 自己数。 */
      name: '契约层文件不以换行收口（detekt NewLineAtEndOfFile 的那一形）',
      expect: 'detekt',
      stillGreen: ['versions'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/SessionRestore.kt',
        '            null to true\n        }\n    }\n}\n',
        '            null to true\n        }\n    }\n}'),
    },
  {
      name: 'di-gate.cmd 塞中文注释（GBK 代码页会吃掉后面的 ASCII）',
      expect: 'cmd-ascii',
      apply: (dir) => {
        const p = join(dir, 'android/di-gate.cmd')
        writeFileSync(p, `${readFileSync(p, 'utf8')}rem 中文注释：变异体\n`, 'utf8')
      },
    },
  {
      name: '给报告正文套回内嵌滚动（提示词与追问卡又滑不到）',
      expect: 'report-scroll',
      apply: (dir) => {
        const p = join(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/AgentModule.kt')
        const src = readFileSync(p, 'utf8')
        // 真实缺陷形态：把 ReportBody 包进一个有界滚动盒（与「口径与依据」同形，但这次是正文）。
        const anchor = 'ReportBody(report.reportBody.ifBlank { report.report })'
        writeFileSync(
          p,
          src.replace(
            anchor,
            'Box(Modifier.fillMaxWidth().heightIn(max = 400.dp).verticalScroll(rememberScrollState())) { ' +
              anchor + ' }',
          ),
        )
      },
    },
  {
      name: '唯一那路成功后不再归档（历史永远是空的）',
      expect: 'report-archive',
      /* 批 CT-1-f：Node 那一路真删了，归档点只剩 publishInProcessReport 里那一处。
       * 判据仍数次数（0＝不进历史，2＝同一轮归档两次），靶子跟着搬。 */
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ReportPublisher.kt',
        'remember(report)', '""'),
    },
  {
      /* 批 CO-2 第三刀的四支：钉的是"进程内那路的结果到不到得了用户眼前"。
       * 真机第四轮读到的是历史里有、屏幕上没有——那种形状编译过、单测全绿，只有发布点在场才成立。 */
      name: '进程内那路发布时不归档（上屏了但历史里翻不到）',
      expect: 'report-archive',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ReportPublisher.kt',
        '            remember(report)\n', '            ""\n'),
    },
  {
      name: '报告卡不再画图（ChartView 被摘掉）',
      expect: 'report-shape',
      apply: (dir) => {
        const p = join(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt')
        writeFileSync(p, readFileSync(p, 'utf8').replace('ChartView(chart.series)', 'Unit'))
      },
    },
  {
      name: '裸推理前导识别被摘掉（模型思考再次进入正文）',
      expect: 'report-shape',
      apply: (dir) => {
        patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportResponseSanitizer.kt',
          'reasoningPreamble.containsMatchIn(preamble)', 'false')
        patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportResponseSanitizer.kt',
          'reasoningPreamble.containsMatchIn(body)', 'false')
      },
    },
  {
      name: '正文中段续写推理识别被摘掉（过程性插话再次进入正文）',
      expect: 'report-shape',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportResponseSanitizer.kt',
        'embeddedReasoning.containsMatchIn(body)', 'false'),
    },
  {
      name: '追问过程稿识别被摘掉（模型思考再次成为回答）',
      expect: 'report-shape',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportResponseSanitizer.kt',
        'followupReasoning.containsMatchIn(cleaned.body)', 'false'),
    },
  {
      name: '无效模型稿不再回落确定性正文（裸推理直接交付）',
      expect: 'report-shape',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt',
        'val cleaned = ReportResponseSanitizer.sanitize(run.view.body.markdown, requireReportShape = true)\n        if (!cleaned.isValid) {',
        'val cleaned = ReportResponseSanitizer.sanitize(run.view.body.markdown, requireReportShape = true)\n        if (false) {'),
    },
  {
      name: '样例导入拿筛选视图当完整清单（隐藏数据集在刷新失败时丢失）',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt',
        '                        datasets = imported.second,',
        '                        datasets = current.datasets,'),
    },
  {
      name: '完成事件回指「开始导入」（D11 F03 的缺陷形状复活）',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt',
        'if (actions.onSampleImported()) chatTargetState.value = state.selectedDatasetId',
        'actions.onSampleAnalyze()'),
    },
  {
      name: '导航处理无条件跳页（一次交接可以要出好几跳）',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt',
        '    return step is SampleStep.NavigateOnce',
        '    return true'),
    },
  {
      name: '点击绕过阶段锁：不问协调器就直接发起导入',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/datasets/DatasetController.kt',
        '    when (val step = sampleFlow.userTapped()) {',
        '    when (val step = SampleStep.StartImport(1)) {'),
    },
  {
      name: '挑档案写死 id（不再生效的"按声明选"）',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/SampleFlow.kt',
        'agents.filter { it.canReport }.minByOrNull { it.id }',
        'agents.firstOrNull { it.id == "data_analyst" }'),
    },
  {
      name: '协调器拿不到现场档案清单（挑档案与真实清单脱钩）',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AppViewModel.kt',
        'SampleFlowCoordinator { stateFlow.value.agents }',
        'SampleFlowCoordinator { emptyList() }'),
    },
  {
      /* EX-11 第 2 步的正面证明：文案改名**只许**红锚点表那一条。
       * sample-import / sample-flow 从此不认文案，所以它们必须继续绿——结构判据若被文案绑住，
       * 产品改一次措辞就红一片，下一次真红就没人信了。 */
      name: '完成横幅改文案但锚点表不跟着改（失败被等成 90s 超时）',
      expect: 'ui-anchors',
      stillGreen: ['sample-import', 'sample-flow'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
        'message = "样例一键动线没走完：${state.sampleImportError}"',
        'message = "样例动线没走完：${state.sampleImportError}"'),
    },
  {
      /* EX-11 第 2 步的另一半：一键那条的**接线**被拆（按钮直接调用 ViewModel 的只导入方法）。
       * 这条必须红，而且红的是结构判据，不是文案判据。 */
      name: '空态一键按钮接到"选文件"上（一键动线被换到另一件事）',
      expect: 'sample-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
        'onClick = actions.onSampleAnalyze,',
        'onClick = actions.onImportFile,'),
    },
  {
      name: '空态又长出第二颗样例按钮（P6.2 已合并为 1）',
      expect: 'sample-import',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
        'Text(if (state.sampleImporting) "正在导入样例并分析…" else "导入样例并立即分析")',
        'Text(if (state.sampleImporting) "正在导入样例并分析…" else "导入样例并立即分析")\n                        TextButton(onClick = actions.onSampleAnalyze) { Text("只导入样例数据（门店销售）") }'),
    },
  {
      /* EX-11 第 1 步的牙①：判据从脚本里掉出去（漏跑不进台账的话，汇总不会有任何动静）。 */
      name: '判据被降级成打印（归属基线那条不再 record）',
      expect: 'judgment-ids',
      /* 批 CT-1-f / D2：原锚 record('能力目录返回') 那一格已改名并换成 recordSeen，
       * 改锚到保留且稳定的 D-012（归属基线）——判据意图不变：进账被降级成打印必须红。 */
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "record('本轮开始前把数据集清单读全（归属基线）'", "console.log('本轮开始前把数据集清单读全（归属基线）'"),
    },
  {
      /* 牙②：新增判据绕过登记直接计分母——"台账外的人领工资"。 */
      name: '新增一条判据但不登记 ID（台账外标题照样进汇总）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "record('设备已唤醒'",
        "record('这条没登记过的新判据', true, '变异体');\nrecord('设备已唤醒'"),
    },
  {
      /* 牙③：标题在台账里也一起改了（看起来"登记过"），但历史名单追不回来——
       * 这就是"标题可改、ID 迁移必须显式映射"要拦的那一步。 */
      name: '改判据标题时把台账一起改掉，却不写 RENAMES（历史那一条从此失踪）',
      expect: 'judgment-ids',
      apply: (dir) => {
        /* 锚点必须挑**带 hist 的格**：历史追回检查只对出现在 HISTORICAL_ROUNDS 里的标题生效。
         * 上一版改锚到 D-012（没有 hist）⇒ 改名不写 RENAMES 也不红，靶没牙（本轮实测）。
         * D-001「设备在线」hist 1，且在第 [1] 步、不受后续换源影响。 */
        patch(dir, 'android/device-check.mjs', "record('设备在线'", "record('设备在线·改'")
        patch(dir, 'android/judgment-registry.mjs', 'title: "设备在线"', 'title: "设备在线·改"')
      },
    },
  {
      /* 牙④：汇总退回数 results.length——漏跑把分母带走（D5-T-069 的原始失真）。 */
      name: '汇总退回"通过 / results.length"（提前收场与漏跑把分母一起缩小）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        '  console.log(`\\n== 汇总（提前收场）==`);',
        '  console.log(`\\n== 汇总（提前收场）==`);\n  console.log(`  通过 ${results.filter((r) => r.ok).length} / ${results.length}`);'),
    },
  {
      /* 牙⑤：一条"读不到就不核对"的旁路把判据静默摘掉，却没人宣布跳过。 */
      name: 'APK 不在仓内时重新退回"只打一句 [skip]"（分母悄悄少一条）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "  skipGroup('APK 新鲜度核对（包不在本仓源码树内）', ['APK 不早于界面源码'],\n" +
        "    `目标包 ${apk} 不在本仓树里，没有可比对的源码时间戳`, 'no-basis');",
        "  console.log('  [skip] 无法核对构建来源（变异体：只打一句，不宣布跳过）');"),
    },
  {
      /* 批 BN 第三、四刀新规矩（台账 ④ 作废 = 留号不引用）的牙①：把一条**仍在 device-check 取证**
       * 的判据挂上 retired——那正是"红格子改个身份就不存在"的形状，必须当场红。 */
      name: '把还在取证的一格标成作废（导出按钮那颗判据从此不进分母）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        '{ id: "D-092", step: 14, title: "设置页给出「导出诊断包」按钮", hist: 89 }',
        '{ id: "D-092", step: 14, title: "设置页给出「导出诊断包」按钮", hist: 89, retired: "变异体：还在取证就被宣布作废" }'),
    },
  {
      /* 牙②：作废不落款。原因写成空串 ⇒ `retiredReason` 归成"没写"，⑧a 那条必须点名。 */
      name: '作废不写原因（一句"以后再说"就把格子从分母里拿走）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        'retired: "批 BN 第三刀：运行诊断读数区随设置页收窄下架（D3-D-057 口径 2b），底层审计与 /health 字段保留"',
        'retired: ""'),
    },
  {
      /* 牙③：期望集退回"只挡守卫、不挡作废"。作废的格子仍被算进分母 ⇒ 恒等式当场红，
       * 而不是让每轮凭空多两格"未跑"被读成设备故障。 */
      name: '期望集不再排除作废格子（作废等于没作废，分母凭空两格未跑）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        'return JUDGMENTS.filter((j) => !j.gate && !j.retired).map((j) => j.id);',
        'return JUDGMENTS.filter((j) => !j.gate).map((j) => j.id);'),
    },
  {
      /* 牙④：「作废要落款」那句判断被掏空（`true` 与空串也算原因）⇒ 三态自证那四条固定输入当场红。 */
      name: '作废落款的判断被掏空（true / 空串也算写了原因）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        "return typeof j.retired === 'string' && j.retired.trim() !== '' ? j.retired.trim() : null;",
        "return typeof j.retired === 'string' || j.retired === true ? String(j.retired) : null;"),
    },
  {
      /* 牙⑤：反方向——把已作废那一格的**取证加回** device-check。删了调用点才算作废，
       * 只删不改会被这一支咬住（与牙①成对：一侧是"挂着调用点装作废"，一侧是"作废了又回来"）。 */
      name: '把已作废那一格的取证加回走查（作废与调用点互斥这一条的反向对照）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "evidence('设置页给出「导出诊断包」按钮',",
        "evidence('运行诊断卡显示调用与审计实况', judgePresence({ found: true, captureFailed: false, note: '变异体', staleNote: '变异体' }), '变异体（这一格已作废）');\nevidence('设置页给出「导出诊断包」按钮',"),
    },
  {
      /* 牙⑥：把"哪些格子要么跑了要么得宣布没跑"的名单出口改回"非守卫即期望"。
       * 作废的两格因此重回分母，而 device-check 已经没有它们的取证——这正是本批窄口
       * 第一跑真撞到的那一幕（frame-geometry 凭空两欠账，报的还是别人家的两格）。 */
      name: '三态进账的名单退回"非守卫即期望"（作废格子被算回分母）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/probes/probe-checks-device-build.mjs',
        'const expectedTitles = REG.expected' + 'Ids().map((id) => REG.entryById(id).title)',
        'const expectedTitles = REG.JUDGMENTS.filter((j) => !j.gate).map((j) => j.title)'),
    },
  {
      /* EX-11 第 9 步：这道闸门自己也要扛住 CI 的整树 CRLF 检出。把归一化的出处改成
       * "原样返回"——读取入口名义上还调着它，实际什么都不做。LF 机器上其余判据一条都不会红
       * （它们本来就只在 LF 下被验过），只有这一条会：这正是"环境差异被静默吞掉"的形状。 */
      name: '行尾归一化的出处被掏空（normalizeEol 原样返回）',
      expect: 'eol-anchors',
      apply: (dir) => patch(dir, 'android/eol.mjs',
        "return text.replace(/\\r\\n/g, '\\n')",
        "return text /* 变异体：原样返回 */"),
    },
  {
      /* EX-11 第 3 步的三种导航守卫负测之一：断完成导航（另两种是"重接导入"与"去消费事件"，
       * 分别由上面两条变异盯着）。产品语义：导入成功却不跳页，用户停在数据集页。
       * stillGreen 里点名 sample-import——断的是**消费**，入口与接线都还在，不该跟着红。 */
      name: '完成事件没有消费者（导入成功却永远停在数据集页，报告看不见）',
      expect: 'sample-flow',
      stillGreen: ['sample-import', 'ui-anchors', 'judgment-ids'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt',
        'if (actions.onSampleImported()) chatTargetState.value = state.selectedDatasetId',
        'chatTargetState.value = state.selectedDatasetId'),
    },
  {
      name: '一键按钮改文案但没改锚点表（表里剩一条产品不再写的句子）',
      expect: 'ui-anchors',
      stillGreen: ['sample-import', 'sample-flow', 'judgment-ids'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
        'Text(if (state.sampleImporting) "正在导入样例并分析…" else "导入样例并立即分析")',
        'Text(if (state.sampleImporting) "正在导入样例并分析…" else "一键导入样例并出报告")'),
    },
  {
      name: '判据层引入 Android 类（样例分支又只能在真机上跑）',
      expect: 'sample-flow',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/SampleFlow.kt',
        'package zcx.datainsight.platform',
        'package zcx.datainsight.platform\nimport androidx.lifecycle.viewModelScope'),
    },
  {
      /* 批 AC：留证那七格的标题走的是 `shotRecord('标题', 图名)`，台账必须认这第三种进账形状。
       * 不认 ⇒ 七格全变成"登记了却没有调用点"的假红；这一支变异钉的就是"认了"这件事本身。 */
      name: '台账抽取器不认 shotRecord 这第三种进账形状（七格留证变成"登记了却没人跑"）',
      expect: 'judgment-ids',
      stillGreen: ['device-guard'],
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        "  recordTitles.push(...[...source.matchAll(/shotRecord\\('([^']+)'/g)].map((m) => m[1]));",
        '  // 变异体：只认 record / evidence 两种形状'),
    },
  {
      name: '画像回写退回"只比数据集编号"（A → B → A 的旧画像又能落地）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        '        if (runIdentity.settle(tag) !is Settled.Apply) return@launch',
        '        if (stateFlow.value.selectedDatasetId != tag.datasetId) return@launch'),
    },
  {
      name: '分析回写不再判轮次（旧那份关掉新轮的转圈、覆盖新报告）',
      /* 两把尺子同钉这一条：run-identity 按进程内那一路的函数体、report-view-contract 按两条回写路径逐路——
       * 是真镜像，不是意外红，所以两样都宣告。批 CT-1-f：靶从 Node 那一路搬到进程内那一路，
       * 锚点带上后续行以便与追问那一处 settle 区分（两处同形，不带上下文会命中 2 次）。
       * P2.6：状态机搬进 AnalysisRunCoordinator，锚点跟着搬、带 host 前缀。 */
      expect: ['run-identity', 'report-view-contract'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {\n' +
        '                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }\n' +
        '                return@launch\n' +
        '            }\n' +
        '            when (outcome) {\n' +
        '                is InProcessOutcome.Narrated -> {\n' +
        '                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)',
        '            if (false) return@launch // 变异体：谁来都落地\n' +
        '            when (outcome) {\n' +
        '                is InProcessOutcome.Narrated -> {\n' +
        '                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)'),
    },
  {
      name: '报告落地排在判轮次之前（上一轮的产物覆盖当前轮）',
      expect: ['run-identity', 'report-view-contract'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {\n' +
        '                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }\n' +
        '                return@launch\n' +
        '            }\n' +
        '            when (outcome) {\n' +
        '                is InProcessOutcome.Narrated -> {\n' +
        '                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)',
        '            host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId) // 变异体：先落地再判轮次\n' +
        '            if (host.runIdentity.settle(context.tag) !is Settled.Apply) {\n' +
        '                modelAction?.let { host.failModelAction(it, IllegalStateException("STALE_RESULT")) }\n' +
        '                return@launch\n' +
        '            }\n' +
        '            when (outcome) {\n' +
        '                is InProcessOutcome.Narrated -> {\n' +
        '                    val reportId = host.reportPublisher.publish(outcome.report, context.tag.runId, sessionId)'),
    },
  {
      name: 'CT-1-d：进程内追问分流被摘掉（又走回"清单里没有这枚标识"那个假因）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/RunFlow.kt',
        '    analysisRunCoordinator.runInProcessFollowup(report, text, snapshot)',
        '    // 变异体：唯一那条追问路被摘掉'),
    },
  {
      name: 'CT-1-d：进程内那一路不再建会话（六件里的 create 又没人调用）',
      /* 摘掉这一路的 create ⇒ 两把尺子同红：run-identity 按函数体认"是哪一路缺了"，
       * 退役账按现读下界（两条路径各一次）认"这件用户点得到的功能正在被拔掉"。
       * P2.6：create 调用搬进协调器，靶跟着搬。 */
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt',
        'val sessionId = host.createSession(datasetId, datasetName, context.goal)',
        'val sessionId: String? = null'),
    },
  {
      name: 'CT-1-d：追问原料退回旧 CSV 单半读口（正文材料会丢）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt',
        'val dataset = summary?.takeIf { it.datasetId == request.datasetId }?.let { host.loadAnalysisDataset(it.datasetId) }',
        'val dataset = summary?.takeIf { it.datasetId == request.datasetId }?.let { sandbox.load(it.datasetId)?.let { r -> DatasetAuthority.csvOf(r) } }'),
    },
  {
      /* 2026-11-12 设备取证立案的那一族：确定性档的追问必须从事实账本取材，
       * 否则没配模型的默认配置下追问必然失败（而引擎那一路的替身本来能答）。 */
      name: '确定性档追问的分流被摘掉（又交给 core 的模型口）⇒ 无模型时追问必然失败',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt',
        'if (plan !is ChannelPlan.Classic) {',
        'if (plan !is ChannelPlan.Classic && false) {'),
    },
  {
      name: '追问的通道选择写死成 null（与报告那一路不同源）⇒ 分流输入同源锁红',
      /* 这一支同时打中 in-process-interim-honesty 的「chosen 又写死成 null」那条：
       * 两处钉的是同一件事的两个面，宣告齐才算咬住（漏宣告会被记成意外红）。 */
      expect: ['run-identity', 'in-process-interim-honesty'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinatorSupport.kt',
        '            chosen = access.chosen,',
        '            chosen = null,'),
    },
  {
      name: 'FactFollowup 里接进模型端口（确定性档偷偷叫模型）⇒ 纯层不碰模型锁红',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/FactFollowup.kt',
        'import com.stragent.core.dataset.AggregateItem',
        'import com.stragent.core.dataset.AggregateItem\nimport com.stragent.core.ports.LlmClient'),
    },
  {
      name: '确定性追问的出处那句被改成「由模型给出」⇒ 答案里的来历成了假话',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/FactFollowup.kt',
        '这一问没有调用模型，也没有额外调用能力。',
        '这一问的答案由模型给出。'),
    },
  {
      name: '把出处那句挪回取材之后（界面上被折叠藏起来 ⇒ 用户与走查都读不到归因，D-160 那一形）',
      expect: 'run-identity',
      apply: (dir) => {
        patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/FactFollowup.kt',
          '            "（答案取自本仓事实账本的确定性统计，与那份报告同一套算法；这一问没有调用模型，也没有额外调用能力。）",\n',
          '')
        return patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/FactFollowup.kt',
          '            if (rendered.isEmpty()) lines.add(topic.none) else lines.addAll(rendered)\n        }\n        return lines.joinToString("\\n")',
          '            if (rendered.isEmpty()) lines.add(topic.none) else lines.addAll(rendered)\n        }\n'
            + '        lines.add("")\n        lines.add("（答案取自本仓事实账本的确定性统计，与那份报告同一套算法；这一问没有调用模型，也没有额外调用能力。）")\n        return lines.joinToString("\\n")')
      },
    },
  {
      name: '占位端口的失败文案改回「配置面还没接上」（陈旧归因：那四格 CW-2 早就交付了）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/UnprovisionedLlmClient.kt',
        'const val MESSAGE = "这一轮没有模型通道在用（通道没选或没就绪），所以没有可打的模型端口；这不是模型坏了，也不是接入配置面没接上"',
        'const val MESSAGE = "模型通道的配置面还没接上（缺 Key 输入面与就绪度生产者，任务 #27 归 CW 批）"'),
    },
  {
      name: '追问改回"取此刻下拉框里的档案"（换了选择就拿新设定去问旧结果）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/AnalysisRunCoordinator.kt',
        '                tag = admit.tag,\n                agentId = report.agentId,',
        '                tag = admit.tag,\n                agentId = snapshot.selectedAgentId ?: "",'),
    },
  {
      name: '换角色不再作废旧轮（改完口径，在途那份还算当前轮）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        '        onSelectionChanged()\n        val (nextMemory, decision) = RoleMemoryMaintenance.decideAndApply(',
        '        val (nextMemory, decision) = RoleMemoryMaintenance.decideAndApply('),
    },
  {
      name: '取消没把代号交回账本（释放不了，迟到的结果反而没人认领）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        '                runIdentity.abandon(tag)\n                throw e',
        '                throw e'),
    },
  {
      name: '编辑目标改成"作废旧报告"（换了语义却没换掉界面提示的口径）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/selection/SelectionController.kt',
        'fun setAgentGoal(goal: String) {\n        stateFlow.update { it.copy(agentGoal = goal) }',
        'fun setAgentGoal(goal: String) {\n        onSelectionChanged()\n        stateFlow.update { it.copy(agentGoal = goal, agentReport = null) }'),
    },
  {
      name: '报告卡不再显示"用的还是旧目标"（追问按报告问、界面按新目标看）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt',
        'extras = RunItemExtras(state.reportUsesOldGoal, briefLine, state.egressRedactionHits, actions.sanitizeReport),',
        'extras = RunItemExtras(false, briefLine, state.egressRedactionHits, actions.sanitizeReport),'),
    },
  {
      name: '分析入口不再问闸（画像还在途就按空角色开跑）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/RunFlow.kt',
        '    val gate = RunIdentityCoordinator.analysisGate(\n' +
        '        snapshot.roleLoading,\n' +
        '        roleMemory[datasetId].orEmpty().isNotEmpty(),\n' +
        '    )',
        '    val gate: String? = null // 变异体：不问闸'),
    },
  {
      name: '记忆写入不再先判（直接 KEEP，增/删/改只剩形状）⇒ role-memory-maintenance 红',
      expect: 'role-memory-maintenance',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/RoleMemoryMaintenance.kt',
        'val decision = decide(memory, datasetId, role, column, columns)',
        'val decision = MemoryDecision(MemoryChange.KEEP, role, column, "")'),
    },
  {
      name: '检索行不再过 2.4 脱敏（记忆值原样拼提示）⇒ role-memory-maintenance 红',
      expect: 'role-memory-maintenance',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/RoleMemoryMaintenance.kt',
        'return EgressRedaction.redact("列角色记忆（建议，非权威）：" + parts.joinToString("；")).first',
        'return "列角色记忆（建议，非权威）：" + parts.joinToString("；")'),
    },
  {
      name: '开始分析自造代号而不占用（重复点击只靠按钮置灰）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/RunFlow.kt',
        '    val context = when (val admit = runIdentity.admit(RequestKind.Analysis, datasetId)) {',
        '    val context = when (Admission.Start(RequestTag(RequestKind.Analysis, 0, 0, datasetId))) {'),
    },
  {
      name: '三类请求都绑配置轮（换智能体砍掉在途画像）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/RunIdentity.kt',
        '    private fun boundRound(kind: RequestKind): Int = if (kind == RequestKind.Roles) datasetRound else selectionRound',
        '    private fun boundRound(kind: RequestKind): Int = selectionRound'),
    },
  {
      name: '排序测试引来协程依赖（说明判据搬家没搬干净）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/test/java/zcx/datainsight/platform/RunIdentityTest.kt',
        'import org.junit.Assert.assertEquals',
        'import kotlinx.coroutines.test.runTest\nimport org.junit.Assert.assertEquals'),
    },
  {
      name: '角色只进快照不进参数（点了生效，引擎却收不到）',
      expect: 'role-confirm',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/RunIdentity.kt',
        '        for ((role, column) in roleChoices) if (column.isNotBlank()) out[role] = column',
        '        // 变异体：角色不进参数'),
    },
  {
      name: '台账抽取器不认 recordSeen / recordGone 这两种新形状（34 条界面判据变成"登记了却没人跑"）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        "recordTitles.push(...[...source.matchAll(/record(?:Seen|Gone)\\('([^']+)'/g)].map((m) => m[1]));",
        'void 0;'),
    },
  {
      name: '只读能力清单里长回一颗按钮（"只读"变成一句注释）',
      expect: 'readonly-manifest',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt',
        '            KeyValueList(declared.map { "${it.id}（${it.kind}）" to it.description })\n            NoteBanner(InProcessCatalog.READ_ONLY_NOTE)',
        '            KeyValueList(declared.map { "${it.id}（${it.kind}）" to it.description })\n            OutlinedButton(onClick = onReload) { Text("重新拉取能力目录") }\n            NoteBanner(InProcessCatalog.READ_ONLY_NOTE)'),
    },
  {
      name: '卡里那句"只读：这一张不执行…"被摘（标题还写着只读，正文不说清不做什么）',
      /* 批 CT-1-e：这句搬进纯层 InProcessCatalog（界面只念），靶子跟着搬；
       * 锚点表的 chunks 也指着同一份文件，所以两把尺子同红，两样都宣告。 */
      expect: ['readonly-manifest', 'ui-anchors'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessCatalog.kt',
        '"只读：这一张不执行任何能力，也没有参数表单——要出报告请从分析页把数据交给智能体。"',
        '"能力清单来自引擎目录。"'),
    },
  {
      name: '清单条数被写成字面量（引擎换了能力而界面还说同一个数）',
      expect: 'readonly-manifest',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/SettingsScreen.kt',
        '        collapsedHint = InProcessCatalog.collapsedHint(origin, declared),',
        '                collapsedHint = "共 24 条",'),
    },
  {
      name: '设备那一格改回手抄文案（不再从锚点表取）⇒ 改措辞时红落在采集而不是表',
      expect: 'readonly-manifest',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "const manifestRequired = [...anchorChunks('readonly-ability-manifest'), ...(manifestCountLine ? [manifestCountLine] : [])]",
        "const manifestRequired = ['引擎能力清单', '只读', '这一组']"),
    },
  {
      name: 'D-154 从台账里摘掉（设备还在取证，等于让没登记的人领工资）',
      expect: 'readonly-manifest',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        '  { id: "D-154", step: 14, title: "设置页给出只读本机能力清单（标题、只读声明与分组条数都在场）" },\n',
        ''),
    },
  {
      name: '焦点那一格的标题从 record 调用点的字面量改成别的说法（台账数不到调用点）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "  record('每段界面判据的现场复查都交出焦点，且红之前先分辨谁在前台', cov.ok, cov.note);",
        "  record('每段界面判据交出焦点', cov.ok, cov.note);"),
    },
  {
      name: 'D-148 的标题从 evidence 调用点的字面量改成别的说法 ⇒ 台账数不到调用点（D5-T-297 那一形）',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/device-check.mjs',
        "evidence('报告抬头把「本轮」的窗口边界写进文本，台账按这个窗数行',",
        "evidence('报告抬头交出窗口边界',"),
    },
  {
      name: '新加的顶栏副标题锚点措辞改掉（表与 Kotlin 脱钩：红线要落在台账上，不是等下一次上设备）',
      expect: 'ui-anchors',
      apply: (dir) => patch(dir, 'android/ui-anchors.mjs',
        "    text: '导入数据或文字，点一条记录进入分析、报告与追问',",
        "    text: '导入数据或文字，点一条记录进入分析、报告与追问（改口径）',"),
    },
  {
      name: '剥注释退回不认字符串（MIME 通配之后的真代码被当注释吞掉，锚点被误报成"产品改了措辞"）',
      expect: 'ui-anchors',
      apply: (dir) => patch(dir, 'android/ui-anchors.mjs',
        "    if (ch === '\"' || ch === \"'\") {",
        '    if (false) {'),
    },
  {
      name: '剥注释丢掉块注释嵌套计数（内层收尾被当成外层收尾）',
      expect: 'ui-anchors',
      apply: (dir) => patch(dir, 'android/ui-anchors.mjs',
        "      if (two === '/*') { depth++; i += 2; continue }",
        '      // 变异体：不再给嵌套加深度'),
    },
  {
      name: '正文缺失不再回落全文（旧引擎那份归档成空正文）',
      expect: 'report-archive',
      stillGreen: ['report-shape', 'report-scroll'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'report.reportBody.ifBlank { report.report }',
        'report.reportBody // 变异体：不再回落'),
    },
  {
      name: '空的质量段不再整段省略（发出去的报告摆一个空标题）',
      expect: 'report-archive',
      stillGreen: ['report-shape'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'if (quality.isEmpty()) return',
        'if (false) return // 变异体：没数据也摆标题'),
    },
  {
      name: '归档存的不再是导出那一串（历史与分享分成两套字节）',
      expect: 'report-archive',
      stillGreen: ['report-shape'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'markdown = ReportExport.markdown(report),',
        'markdown = report.report, // 变异体：另起一套字节'),
    },
  {
      name: '删除语义从纯层退回外壳（JVM 样本管不到产品走的那条路）',
      expect: 'report-archive',
      stillGreen: ['judgment-ids', 'role-confirm'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/presentation/archives/ArchivesController.kt',
        'ReportArchive.forget(it, id)',
        'it.filter { item -> item.id != id } // 变异体：不走纯层'),
    },
  {
      name: '把「删除」那一类样本改名（行为还在，台账上这一类没人问过）',
      expect: 'report-archive',
      stillGreen: ['judgment-ids'],
      apply: (dir) => patch(dir, 'android/app/src/test/java/zcx/datainsight/platform/ReportArchiveTest.kt',
        'fun `删一条只带走那一条，别的字节不动`()',
        'fun `删除样本`() // 变异体：改名不落台账'),
    },
  {
      name: '把图表那条易碎断言换成宽断言（点序与数值不再被比）',
      expect: 'report-archive',
      stillGreen: ['report-shape', 'judgment-ids'],
      apply: (dir) => patch(dir, 'android/app/src/test/java/zcx/datainsight/platform/ReportArchiveTest.kt',
        'assertTrue(markdown.contains("- 各门店销售额：东城店 2400 / 西城店 5400 / 南城店 600"))',
        'assertTrue(markdown.contains("## 图表")) // 变异体：只问有没有标题'),
    },
  {
      name: '报告历史又长出 20 份硬裁剪（旧上限回潮）',
      expect: 'report-archive',
      stillGreen: ['report-shape'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'listOf(entry) + entries.filter { it.id != entry.id }',
        '(listOf(entry) + entries.filter { it.id != entry.id }).take(20)'),
    },
  {
      name: '报告历史提醒阈值改成 0（界面不再按 20 份提醒）',
      expect: 'report-archive',
      stillGreen: ['report-shape'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'const val WarningThreshold = 20',
        'const val WarningThreshold = 0'),
    },
  {
      /* 步 5.4-B：脚本块不再整段丢弃（脚本文本会被当单元格收进来）。 */
      name: '网页表格解析不再丢弃脚本/样式（脚本文本进单元格）',
      expect: 'html-table-ingest',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/HtmlTable.kt',
        'firstTopLevelTable(SCRIPT.replace(html, " "))', 'firstTopLevelTable(html)'),
    },
  {
      /* 步 5.1（拍板 10）：交叉上限被放宽（400→4000）——"上限"这条口径没有单一出处时就没人拦。 */
      name: '交叉表上限被放宽（400 格 → 4000 格）',
      expect: 'semantic-single-source',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/SemanticDefinitions.kt',
        'const val CROSS_MAX_CELLS = 400', 'const val CROSS_MAX_CELLS = 4000'),
    },
  {
      /* 步 5.1：持平阈值被放宽到 50%（涨跌三态几乎只剩两端）。 */
      name: '持平阈值放宽到 50%（涨跌三态只剩两端）',
      expect: 'semantic-single-source',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/SemanticDefinitions.kt',
        'const val FLAT_THRESHOLD = 0.05', 'const val FLAT_THRESHOLD = 0.5'),
    },
  {
      name: '确定性报告不再注入语义上下文块',
      expect: 'semantic-generation-gate',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        '        semanticContext = SemanticDefinitions.context(),\n        evidence = evidence,\n    )\n\n    /**\n     * T-AMOO-NARRATE-1',
        '        evidence = evidence,\n    )\n\n    /**\n     * T-AMOO-NARRATE-1'),
    },
  {
      name: '语义上下文把行均分母偷偷改成总行数',
      expect: 'semantic-generation-gate',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/SemanticDefinitions.kt',
        'rowAvgDenominator = "数值非空行数"',
        'rowAvgDenominator = "总行数"'),
    },
  {
      name: '确定性报告生成前不再过语义校验闸',
      expect: 'semantic-generation-gate',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessAnalysis.kt',
        'val report = InProcessReports.narrated(narrated, ledger, ctx, reason, evidence)\n        return SemanticReportGate.problem(report)?.let { InProcessOutcome.Unavailable("报告生成被语义校验闸拒绝：$it") }\n            ?: InProcessOutcome.Narrated(report)',
        'val report = InProcessReports.narrated(narrated, ledger, ctx, reason, evidence)\n        return InProcessOutcome.Narrated(report)'),
    },
  {
      name: '正文导出前不再复验语义上下文块',
      expect: 'semantic-generation-gate',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'fun markdown(report: AgentReport): String {\n        if (report.agentId == AnalysisPaths.IN_PROCESS_AGENT_ID) SemanticReportGate.require(report)',
        'fun markdown(report: AgentReport): String {\n        if (report.agentId == AnalysisPaths.IN_PROCESS_AGENT_ID) Unit'),
    },
  {
      name: 'Markdown 不再渲染语义上下文块',
      expect: 'semantic-generation-gate',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportArchive.kt',
        'appendSemanticContext(lines, report.semanticContext)', 'Unit'),
    },
  {
      name: '删掉随包 build-info 的忽略行（生成物会进仓库）',
      expect: 'artifacts',
      apply: (dir) => patch(dir, 'android/.gitignore',
        'app/src/main/assets/build-info.json\n',
        ''),
    },
  {
      name: 'CT-1-d 补口：进程内那一路不把报告挂到会话上（setReport 又成零调用点）',
      expect: 'run-identity',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/SessionRecorder.kt',
        '            if (reportId.isNotBlank()) attachReport(sessionId, reportId)\n',
        ''),
    },
  {
      name: '加密分享的 PBKDF2 迭代次数降到 10_000（与引擎侧 100_000 分叉，链接两端解不开）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ShareCrypto.kt',
        '    private const val ITERATIONS = 100_000',
        '    private const val ITERATIONS = 10_000'),
    },
  {
      name: '纯层文件改用 java.util.Base64（换掉了与引擎逐字节对齐的那份实现）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ShareCrypto.kt',
        'import java.io.ByteArrayOutputStream',
        'import java.io.ByteArrayOutputStream\nimport java.util.Base64'),
    },
  {
      name: '粗/斜内部不再递归扫描（粗体里的行内代码退化成字面文本，批 G 的 bug 回来）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InlineMarkdown.kt',
        '        scan(hit.inner, nested, depth + 1)',
        '        scan(hit.inner, nested, depth + 100)'),
    },
  {
      name: 'ReportLines 的 inline() 不再委托 InlineMarkdown（行内口径又长出第二份）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/ReportLines.kt',
        '    private fun inline(text: String): String = InlineMarkdown.plainText(text)',
        '    private fun inline(text: String): String = text.trim()'),
    },
  {
      name: '会话缓存回读只认 messages 数组（缓存自己的 messageCount 被丢掉，列表全写 0 条）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/SessionStore.kt',
        '        if (obj.has("messageCount")) {\n' +
        '            obj.optInt("messageCount", 0)\n' +
        '        } else {\n' +
        '            obj.optJSONArray("messages")?.length() ?: 0\n' +
        '        }',
        '        obj.optJSONArray("messages")?.length() ?: 0'),
    },
  {
      /* 批 BN 第一刀第 3 层：这条变异把端点塞回 endpoints 清单，正向锁必须当场咬住——
       * 没有这一支，"端点不许回来"就只是一句文档承诺（尺子必须可证伪）。 */
      name: '插件配置端点又回到 /health 的 endpoints 清单（批 BN 说这条竖切干净了）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'stepx/server.js',
        "'POST /sessions',",
        "'POST /sessions', 'POST /plugin-config',"),
    },
  {
      name: '批 G 平台件判据在 gates.js 里被摘掉（判据写了，但一键回归不再跑它）',
      expect: 'platform-purity',
      stillGreen: ['files'],
      apply: (dir) => patch(dir, 'stepx/test/gates.js',
        "run('平台件判据 infra-check.js', 'infra-check.js')",
        "run('平台件判据 infra.js', 'infra.js')"),
    },
  {
      name: 'RENAMES 少了 D-048 那一条（历史名单里的旧标题追不回 ID）⇒ 台账对账红',
      expect: 'judgment-ids',
      apply: (dir) => patch(dir, 'android/judgment-registry.mjs',
        '  { id: "D-048", from: "「更多动作」菜单里三项动作齐全",',
        '  // 变异体：这一条 RENAMES 被摘掉 { id: "D-048", from: "「更多动作」菜单里三项动作齐全",'),
    },
  {
      /* S2/R6 的三支：让位一旦只做一半，两层顶栏就以"某些页有、某些页没有"的形状缩回去。 */
      name: 'S2/R6 外层让位条件被摘掉（双顶栏回来）⇒ record-focus-chrome 红',
      expect: 'record-focus-chrome',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/AppRoot.kt',
        'AppTopBar(meta, isSecondary, isOnboarding, route == "datasets" && state.recordPageOpen, onBack = { nav.popBackStack() })',
        'AppTopBar(meta, isSecondary, isOnboarding, false, onBack = { nav.popBackStack() })'),
    },
  {
      name: 'S2/R6 离场不收回占屏态（切页后外层顶栏永远不回来）⇒ record-focus-chrome 红',
      expect: 'record-focus-chrome',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt',
        'DisposableEffect(Unit) { onDispose { actions.onRecordPageChange(false) } }',
        'DisposableEffect(Unit) { onDispose { } }'),
    },
  {
      name: 'S2/R6 对齐口径只认聊天（正文记录页仍双顶栏）⇒ record-focus-chrome 红',
      expect: 'record-focus-chrome',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DsUi.kt',
        'onRecordPageChange(chatTargetState.value != null || textTargetState.value != null)',
        'onRecordPageChange(chatTargetState.value != null)'),
    },
  {
      name: 'S2 横屏闸写成恒假（矮屏又回到 0 条记录可见）⇒ compact-landscape 红',
      expect: 'compact-landscape',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/DatasetsScreen.kt',
        'val compactHeight = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.height.toDp() < 480.dp }',
        'val compactHeight = false'),
    },
  {
      name: 'S2 横屏渲染证据退回竖屏（这一格只剩静态文字）⇒ compact-landscape 红',
      expect: 'compact-landscape',
      apply: (dir) => patch(dir, 'android/app/src/test/java/zcx/datainsight/ui/screens/DatasetsScreenCompactTest.kt',
        'qualifiers = "w891dp-h420dp-land"',
        'qualifiers = "w891dp-h420dp-port"'),
    },
  {
      name: '应用侧又加回一条工作预算常量（AGENT_READ_TIMEOUT_MS=180_000）⇒ budget-ownership 红',
      expect: 'budget-ownership',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        'object InProcessReports {',
        'object InProcessReports {\n    private val AGENT_READ_TIMEOUT_MS = 180_000'),
    },
  {
      name: '进程内报告不再交 agent 轨迹（四格又空）⇒ budget-ownership 红',
      expect: 'budget-ownership',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/agent/AgentHost.kt',
        'agentTrace = result.agentTrace,', 'agentTrace = emptyList(),'),
    },
  {
      name: '未自报的预算被写成 0 步（把缺读数演成读数）⇒ budget-ownership 红',
      expect: 'budget-ownership',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt',
        '"预算 未自报"', '"预算 0 步"'),
    },
  {
      name: 'P1.3 detekt 扫描面掉回只有 platform/（ui/screens 被摘）',
      expect: 'detekt',
      apply: (dir) => patch(dir, 'android/app/build.gradle',
        "'src/main/java/zcx/datainsight/ui/screens',", ''),
    },
  {
      name: 'P1.3 detekt 扫描面漏掉 ui/ 根（AppRoot 被摘）',
      expect: 'detekt',
      apply: (dir) => patch(dir, 'android/app/build.gradle',
        "'src/main/java/zcx/datainsight/ui/AppRoot.kt',", ''),
    },
  {
      name: 'P3.1 TooGenericExceptionCaught 又被关掉（宽泛 catch 不再有 detekt 闸）⇒ detekt 红',
      expect: 'detekt',
      apply: (dir) => patch(dir, 'android/config/detekt/detekt.yml',
        'TooGenericExceptionCaught:\n    active: true', 'TooGenericExceptionCaught:\n    active: false'),
    },
  {
      name: '首启 FR-01：概览主按钮改回直接 nav.navigate("datasets")（底部概览返回失效）',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/AppRoot.kt',
        'onOpenAnalyze = { navigateToTab(nav, "datasets") },',
        'onOpenAnalyze = { nav.navigate("datasets") },'),
    },
  {
      name: '首启 FR-01：NavHost 起始目的地退回按状态动态切换（引导完成后被重置回首页）',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/AppRoot.kt',
        'startDestination = startDestination,',
        'startDestination = if (state.onboardingCompleted) "home" else "onboarding",'),
    },
  {
      name: '首启 FR-02：引导页样例退回只导入不分析（importSampleDataset 幽灵）',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/AppRoot.kt',
        'viewModel.importSampleAndAnalyze()',
        'viewModel.importSampleDataset()'),
    },
  {
      name: '首启 FR-02：引导页样例文案写回错误规格 6 行 4 列',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/OnboardingScreen.kt',
        '一份门店月度销售样例表，导入后自动生成第一份分析报告。',
        '一份 6 行 4 列的销售表，跑一遍完整分析流程。'),
    },
  {
      name: '首启 FR-04：聊天高级设定默认改回展开（首屏再次被设置淹没）',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt',
        'val settingsOpenState = rememberSaveable(dataset.datasetId, report?.generatedAt) { mutableStateOf(false) }',
        'val settingsOpenState = rememberSaveable(dataset.datasetId, report?.generatedAt) { mutableStateOf(true) }'),
    },
  {
      name: '首启 FR-03：汇总退回直接 sumOf tableCount（卡片 1 张、汇总 0 张复发）',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/ui/screens/OverviewScreen.kt',
        'tables = DatasetMetricsWording.effectiveTableTotal(datasets),',
        'tables = datasets.sumOf { it.tableCount },'),
    },
  {
      name: '首启 FR-04：报告执行体改名回「AI 生成（进程内）」（固定规则冒充 AI）',
      expect: 'first-run-ux',
      apply: (dir) => patch(dir, 'android/app/src/main/java/zcx/datainsight/platform/InProcessReports.kt',
        'const val AGENT_NAME = "本机分析（进程内）"',
        'const val AGENT_NAME = "AI 生成（进程内）"'),
    }
  ]
}
