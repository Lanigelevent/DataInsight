# DataInsight 测试与门禁

> **元信息（手册 §6.1 八字段；本包合并版）**
> **创建日期**：2026-10-25（本版重整：2026-12-03）
> **当前状态**：维护中
> **权威范围**：测试分层、门禁清单、通过判据、CI 分班、测试数据与设备纪律、未覆盖面
> **不是权威**：具体断言条数与通过数（一律以命令末行现取）、命令风险与出包步骤（`OPERATIONS.md`）、故障根因（`TROUBLESHOOTING.md`）
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2026-12-31（常用层 30 天）
> **主导模式**：参考
> **上次复核**：2026-12-29

## 1. 分层总览

| 层 | 命令 | 取证面 | 进默认 CI |
|---|---|---|---|
| Node 契约闸门（自足） | `node stepx/test/gates.js` | 十八道，离线零依赖 | 是 |
| 条件 / 跨仓 | `--plugin` / `--plugin-bin`；`DI_REAL_MODEL=1` | 契约漂移、真实插件、真模型 | 否（跳过可见） |
| 安卓静态 | `node android/ci-probe.mjs`、`crlf-probe.mjs`、`parse-check.mjs`、`doc-criteria.mjs` | 工程形状、版本钉版、无 WebView、行尾、装载解析、文档结构 | 部分（ci-probe --no-mutations + gates） |
| 安卓离线动态 | `gradle -p android :app:detekt :app:testQaUnitTest --no-daemon --offline --rerun-tasks` | detekt（platform + UI）+ JVM 单测；加 `:app:qaCoverageReport` 出离线 JaCoCo 报告 | 是（`android-build` 班） |
| 安卓设备 | `android\di-gate.cmd <SERIAL>`、`node android/device-check.mjs` | 六步闸门 / 17 步真机回归 | 否 |
| 模拟器 | `node android/emulator/run-check.mjs` | 日常回归替身 | 否 |
| 模拟器首启（清数据） | `node android/emulator/first-run-check.mjs --serial emulator-5554 --apk <emu.apk>` | 仅专用 AVD：清应用数据后验三页引导、引导页样例到报告、主按钮到分析后底部概览可返回、设置首屏模型入口、样例统计/格式一致；`DI-API34`（已正式登记，Android 14/API34 跨 API 与 200% 字体档，端口 5558）同一脚本；未登记临时 AVD 仍可用 `DI_FIRST_RUN_REGISTRY` | 否 |
| 出包审计 | `android/build-apk.ps1` 内置；`node android/audit-apk.mjs <apk>`；模拟器调试包用 `--emulator <*-emu.apk>` 跳过发布硬化层 | 必带/禁带资产、ABI 面、发布硬化分层 | 否 |
| 包同源 | `node android/build-fingerprint.mjs --check-build-info <sidecar>` | 全四组指纹 `current` | 否 |
| 发布物离线复核 | `node android/release-verify.mjs`（`--selftest` 负控自证） | APK↔sidecar 摘要/组指纹、provenance subject/提交祖先、SBOM 组件、`audit-apk` 复核；`signed=true` 且 `--public-key`/`android/provenance-public.pem` 可读时离线验签，`signed=false` 如实告警 | 否 |
| `web/` 回归 | `cd web && npm test` | 参考实现基线（`node tests/run.mjs`；20 套依赖仓库外业务 xlsx 夹具：默认跳过并登记在 run.mjs 跳过白名单，白名单外跳过判红；设 `DI_WEB_ATTACHMENT_XLSX` 可实跑）；2026-12-25 起 `web/` 按 C-007 解冻，改动还需 `tsc --noEmit` 与 `node scripts/build.mjs --client` | 是（`web` 班） |
| Web CWV 探针 | `node android/web-cwv-probe.mjs`（先构建 client；需本机 Edge）；真机 `ANDROID_ADB_SERVER_PORT=<端口> node android/web-cwv-probe.mjs --device <serial>`（需解锁、adb reverse 可用） | 本机：无头 Edge 本机回环测 LCP/CLS/FCP/TBT 与一次点击导航 event duration；真机：`--device <serial>`（默认 adb reverse 回环；`--lan` 改走本机局域网 IP；`--trusted-tap` 用 adb input tap 发可信点击测 INP/CLS；`DEVICE_BROWSER_COMPONENT` 可指定系统浏览器或 `android/webview-harness` 测试壳 `zcx.di.webviewtest/.MainActivity`）同源注入采集 LCP/CLS/FCP/TBT/CSP 违规/错误与点击后读数；受控局域网/adb 触摸仍非真人字段采样 | 否 |
| 中文 120 例评测集形状 | `:app:testQaUnitTest`（`LocalModelBenchmarkSuiteTest`） | 校验 120 例 / 12 维 / 82 tune + 38 holdout / 判据字段 / 字节摘要冻结；不跑模型，不等于模型质量验收 | 否（随单测） |
| 截图回归 | `:app:verifyRoborazziQa`（基线 `android/app/src/test/screenshots/`；首次重录用 `:app:recordRoborazziQa`） | Roborazzi + Robolectric 原生图形覆盖设置页、概览、数据空态/列表/错误、聊天报告/宽屏、用量/空态、引导、条形/折线图与 900/1200dp 宽屏（`VisualBaselineScreenshotTest` + `SettingsScreenshotTest`）；截图异常先人工确认是设计变更再重录 | CI android-build 班 |
| 周期维护检查 | `node android/maintenance-check.mjs --with-oss --with-mirror`（本地先备三份 Gradle 依赖图日志；CI 见 `.gitea/workflows/maintenance.yml`） | SBOM/供应链、OSS 全量许可（运行时 GPL 0/直接声明零未登记/抄件署名/Web 许可）、SLSA 与发布复核自证、公开镜像导出 dry-run（本地脱敏+排除+文本残留扫描；二进制计入 skipped）；只读不上传 | 定时/手动 `maintenance` 班；本地发布前可复跑 |
| 外部评测工具（可选） | `node evals/run-offline.mjs`（离线目录 12 例 + promptfoo mock 三配置；有工具目录才跑 promptfoo）；真实模型需 `evals/promptfoo/` 外部地址/凭据 | 离线/替身红队 harness 与接线；`DI_EVAL_MOCK=1` 仅验接线不判模型质量；garak 需外部 Python 环境与模型端点（`evals/garak/README.md`） | 离线目录检查进 CI gates 班；真实模型否（外部窗口） |

## 2. Node 契约闸门（十八道）

| # | 门禁 | 证明什么 |
|---|---|---|
| 1 | `contract/validate.js` | 契约 schema 与 manifest ref / method 一致性 |
| 2 | `test/checklist.js` | 能力口径 + 描述承诺的返回键在真实返回里逐键对上 |
| 3 | `test/host-check.js` | 宿主端到端；MCP 发现截止、故障收尾、进程生死、错误消毒、真身→替身 |
| 4 | `test/capability-audit.js` | 关键词实测可搜、README 中文名/落位与声明逐字对账、描述四要素 |
| 5 | `test/console-check.js` | 控制台契约十七类（协议、动线、证据回查、成图/表格形状、状态条、窄屏、对比度、验收器自身） |
| 6 | `test/persist-check.js` | 数据集跨进程读回、损坏隔离、上限淘汰、关闭态降级、隔离与忽略实测 |
| 7 | `test/agent-check.js` | 智能体自主调用与报告、三轴设定、提示词资产与注入边界、追问复用、失败如实进轨迹 |
| 8 | `test/auth-check.js` | 回环鉴权三档、越窗/改签名/重放被拒、Node↔Kotlin 对账、审计落盘 |
| 9 | `test/loop-check.js` | 假模型驱动：正常/坏 JSON 修复/越界工具/步数耗尽/取消/截断/逐数溯源 |
| 10 | `test/studio-check.js` | Studio 通道：目录真值、Set-Cookie 轮换、项目幂等、LRU 真删、增量、401 不静默降级、红可归因 |
| 11 | `test/studio-login-check.js` | 应用内登录十一节：信封、冷却、两路登录、粘贴/退出、开关、出访边界、登出真实结果 |
| 12 | `test/diag-check.js` | `/health` 指标随调用变化、七项白名单、脱敏黑名单 + 正向对照、保留 10 份 |
| 13 | `test/format-check.js` | 多格式输入输出：11 种输入同表、7 种输出落真文件可回读、上限负例 |
| 14 | `test/infra-check.js` | 会话存储 CRUD/LRU/坏件、插件配置 CRUD/穿越、流式修复幂等、三级风险闸门 |
| 15 | `test/share-crypto-check.js` | AES-256-GCM + PBKDF2 往返、口令错/篡改/标题 AAD 篡改抛错、v1 旧链接兼容、链接编解码、与 Kotlin 共用固定矢量 |
| 16 | `test/stream-check.js` | 流式帧契约：chunk 拼接逐字等于 `done.result`、preview 只对累计原文修复、失败帧带 code |
| 17 | `test/model-verify-check.js` | 模型接入自证：三档声明唯一、只有主回落、候选上限 3、三态互斥、Key 形态不回显 |
| 18 | `test/ai-redteam-check.js` | AI 护栏红队（离线）：提示注入边界/工具结果转义、诊断与鉴权脱敏、HTML/CSV/分享输出处理、确认闸门、无证据数字与步数预算 |

**条件门禁**：`DI_REAL_MODEL=1` 追加 `real-model-check.js`（真服务商；凭据只从 `STEPX_REAL_MODEL_*` 读；缺 Key 在发请求前 fail-closed 退 2）。`--plugin` / `--plugin-bin` 追加 `contract-drift.js` / `real-plugin-check.js`。

## 3. 安卓静态门禁

- `node android/ci-probe.mjs`：零 SDK 静态结构探针，facet 含工程齐备、版本钉版、包身份、detekt 口径、零 WebView、`.cmd` 纯 ASCII、产物不入库、多格式材料解析、报告正文/辅助信息分离、服务商配置、样例动线、轮次身份、设备判据 `device-guard` 固定输入等；自带变异自证（正向数与变异数以末行现取）。本地可用 `DI_PROBE_MUTATION_SHARD=i` + `DI_PROBE_MUTATION_SHARDS=10` 分片。
- 多格式与报告契约的 JVM 样本：`LocalMaterialImportTest` 覆盖 PDF/DOC/PPTX/XLSX 与混合材料；`ReportResponseSanitizerTest`、`ReportArchiveTest`、`ReportWritingPolicyTest`、`ModelSourcesTest`、`SettingsSimplificationTest` 覆盖正文净化、辅助信息恢复、客观文风、无需 Key 服务商与设置页减法。
- `node android/crlf-probe.mjs`：复制两份「全新克隆 + autocrlf」仿真树（`stepx` 树跑 `gates.js`；`android`+`stepx` 树跑 `ci-probe`），全部转 CRLF 后复跑，断言零裸 LF；装配失败退出码 **2**（与门禁失败 1 分开）。
- `node android/parse-check.mjs`：对 `PARSE_TARGETS` 逐个 `node --check`；红=1 才拦，缺口=2 只报。
- `node android/doc-criteria.mjs`：十条文本属性判据（目录⇄二级标题、锚点、相对链接、表格列数、登记、元信息、复核期限、链接文字、标题层级、结构残留）；`--selftest` 做判别力实证（会临时改文档再还原）。**只验文本属性，不验句子为真**。
- `node android/judgment-registry.mjs --validate`：设备判据台账双向差集、历史名单追回、改名迁移、间接名单出声、`skipGroup` 第四参数标注。

## 4. 安卓动态与设备

- **C2**（离线）：detekt 扫 `platform/` + `ui/screens/` + `ui/` 根文件（`maxIssues: 0`）+ 全部 JVM 单测。判据层零 Android 依赖，生命周期分支不需要真机。覆盖率用 `:app:qaCoverageReport`（JaCoCo 0.8.12，本机缓存已有；报告在 `android/app/build/reports/jacoco/qaCoverageReport/`），随后 `node android/coverage-check.mjs` 检查 LINE ≥75% / BRANCH ≥60%（2026-12-30 第三轮 Q-3 验收读数为总 80.9/62.9、presentation 62.2/44.3、ui 94.7/63.5，详见 `records/third-round-progress-2026-12-30.md` 与 `records/evidence/third-round-p2-2026-12-30/`；第二轮 M2-2 读数总 75.3/55.2 见 `records/m2-progress-2026-12-29.md` §5；cap/system 粘合与 platform/ocr 矢量/原生包装按该节排除依据记录，presentation/ocr 51.4/45.0）（Robolectric 的 no-location classes 经 `unitTests.all { jacoco { includeNoLocationClasses = true; excludes = ['jdk.internal.*'] } }` 纳入采集，Compose/Robolectric UI 测试计入覆盖）；Kover/Roborazzi/Paparazzi 依赖未缓存，离线不接。遥测相关单测：`TelemetryPolicyTest`/`TelemetryQueueTest`/`TelemetryUploaderTest`/`TelemetryIntegrationTest`（默认关闭、白名单脱敏、关闭清空、失败保留队列）；`UsageScreenTest` 覆盖用量页汇总与错误重试。视觉/自适应单测：`ChartPaletteAccessibilityTest`（对比度 + CVD ΔE）、`ThemeRoleContrastTest`（M3 角色齐全 + AA + tnum）、`AppWindowSizeTest`（600/840/1200dp 断点）、`ExpressiveMotionTest`（弹簧/减少动效 snap）、`AdaptiveNavigationTest`（宽屏侧栏与设置双栏）。
- **六步闸门** `android\di-gate.cmd <SERIAL>`：装载解析 → 文档判据 → detekt/lint → JVM 单测 → `assembleDebug` → 真机回归。只认登记序列号，非本序列号退出 2；`--serial X` 与裸 `X` 都收。
- **真机回归** `node android/device-check.mjs --serial <SERIAL>`：17 步 + 截图留证；装包前先判包体新鲜度；含界面走查、图片 OCR 端到端、空态一键动线。身份闸要求 `--serial` ↔ `adb devices -l` ↔ `adb emu avd name` ↔ `dedicated-avds.json` 四方对齐，不过退出 2 且零写入。`--allow-wipe` 只在专用模拟器生效；`--allow-model` 才允许真模型；`--apk` 要给绝对路径（按 `android/` 解析）。
- **模拟器回归** `node android/emulator/run-check.mjs`：先核目标身份，再复用/启动 AVD，装 `-emu.apk`，推 4 份合成样本，跑 `device-check --emulator`，`finally` 只删本轮推出、推前不在场的文件。
- **用量摘要留存** `node android/usage-summary.mjs --serial <SERIAL> --out <summary.json>`：真机/模型轮 QA 窗口清理 usage 前只读聚合 `files/usage/model-usage-*.jsonl`（次数/ok/失败/token/耗时/首字等待、按模型分组；不读提示词正文、不估费用）；`--selftest` 校验聚合口径；release 包不可 `run-as`，须在安装 QA 包窗口运行。
- **遥测队列本地导出** `node android/telemetry-export.mjs --serial <SERIAL> --out <export.json>`（或 `--dir`）：只读 `files/telemetry/queue`，按 `TelemetryPolicy` 白名单校验 schema/kind/字段并单列坏件，不联网不上传；默认队列关闭且最多 50 条。
- **跨 API / 200% 字体首启**（`DI-API34` 已正式登记在 `android/emulator/dedicated-avds.json`，Android 14 / API34，aosp_atd，1080×2400@420，端口 5558）：`avdmanager create avd -n DI-API34 -k "system-images;android-34;aosp_atd;x86_64" -d pixel_6 --force` → `emulator -avd DI-API34 -port 5558 -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect`（不要用 `launch-emulator.mjs`，它会按 PZ261A 口径改配置）；执行 `node android/emulator/first-run-check.mjs --serial emulator-5558 --apk android/artifacts/DataInsight-<version>-emu.apk`；200% 字体先 `adb -s emulator-5558 shell settings put system font_scale 2.0`，跑完还原 `1.0`。脚本在列表首屏读不到「表格张数」时会先滚动再读，不把大字下的折叠线当数据缺陷。未登记临时 AVD 仍可用 `DI_FIRST_RUN_REGISTRY`。
- **本机模型基准** `LocalModelBenchmarkDeviceTest`（androidTest，非默认 CI）：接受任意 `modelDir/modelId/runs/warmup/options/suite`，逐轮输出 JSONL 与 `LOCAL_MODEL_BENCH_SUMMARY|`，采集 TTFT/prefill/decode/tokens/VmHWM/质量判定。仅在 PZ261A 真机授权窗口运行；构建成功或模拟器结果不替代候选模型验收。
- **QA 真机基准入口** `LocalModelBenchmarkActivity`（仅 `qa` source set）：androidTest APK 被系统安装限制拒绝时，安装 QA 主包后通过 adb 启动同一 NativeLocalLlm/JNI 路径；输出位于 `files/benchmarks/`。该入口不进入 debug/release，不绕过系统安装限制。传 `cancelAfterMs` 可运行取消探针：首 token 后取消，记录停止时延、取消前 tokens/字符数，并复验同句柄可继续生成。
- **本机默认运行时**：`LocalRuntimeOptions.DEFAULT_JSON` 固定 low/low/4 线程、`use_mmap=false`、`reuse_kv=false`、`prompt_cache=false`、`sampler_type="mixed"` + `mixed_samplers=["penalty","greedy"]` + `repetition_penalty=1.2`；覆盖文件 `files/agent/local-runtime.json` 仍可显式改档，改档会重建常驻句柄。
- **控制台前端行为**：`console-check.js` 验 schema/ARIA/分页纯函数与静态接线；`browser-check.js` 用真实无头浏览器验结果 tabs 键盘切换、长表格分页、窄屏交互与文字对比度。静态通过不替代浏览器行为通过。
- **flaky=0 政策**：未解释的抖动＝红，禁止靠重试/放宽断言/改期望刷绿；环境或采证缺口（共享 runner 端口、设备离线/被抢、装配缺件）按 exit 2/不作数单独记账并保留历史红账，不用后代提交的绿覆盖；修复后同源码重跑取绿。详见 `records/tt53-reliability-adr-2026-12-28.md` §D-TT53-5。
- **出包审计**：必带资产 / 禁带材料 / 包内 `lib/` ABI 面与 `abiFilters` 一致；审计不过禁止分发。
- **包同源**：`build-fingerprint.mjs --check-build-info` 比全四组指纹；任一组漂移即 `stale`。

## 5. CI 分班

| 班 | 触发 | 内容 |
|---|---|---|
| `gates` | push（master / main）、PR | `android/ci-probe.mjs --no-mutations` + `node stepx/test/gates.js` + `node evals/run-offline.mjs`（离线红队目录与 mock 接线）；跨仓两项未配置即跳过 |
| `web` | push / PR / 手动 | `ensure-deps` → `tsc --noEmit` → `tests/run.mjs` → `build.mjs --client` → `supply-chain-audit.mjs` |
| `mutations` | 每日 18:00 UTC 或 workflow_dispatch | 10 片并行变异自证 + `ci-probe-union.mjs` 并集闸门 |
| `eval-baseline` | 手动 / 定时 | 拉 pin 分支跑评测基线测试 |
| `android-build` | push / PR / 手动 | 拉 str-agent base master、离线重建 v4 pin、编译 Kotlin、JVM 单测（只读本轮新 XML）、detekt + lint + `compileQaAndroidTestKotlin`（2026-12-29 起）、覆盖率下限门禁、Roborazzi 校验、完整工具面漂移与真实 stdio MCP E2E；失败或零结果即红 |

- 并集器 fail-closed：缺退出标记、片红、汇总非全绿、变异名重复、唯一数 ≠ 合计 ⇒ `exit 1`；不许 `|| true`。
- 定时班窗口 18:00–20:00 UTC 禁推；`in_progress` 不是通过；拿不到日志记不可得。
- CI runner 为 Windows 自托管；日志走 `runs/{id}/jobs` 与 `jobs/{id}/logs`。

## 6. 通过判据

- **退出码三态**：`0` 全部通过；`1` 至少一道真红（真红优先）；`2` 没有真红但门禁没采到证（不作数）。2 与 1 一样非零。
- 末行读取：`gates.js` → `== 结果：N/N 通过，0 道不作数 ==`；`device-check` → `== 汇总：N / N 通过 ==`；`ci-probe` → 正向/变异汇总行。**条数一律现取，不抄历史快照。**
- 分母一致性：跨轮比较前先确认两侧判据集是同一版（台账 `judgment-registry.mjs --list`）。
- **「门禁全绿」不等于「交付面全验过」**——对外表述必须带这一句。

## 7. 未覆盖与不覆盖

默认入口**不覆盖**：真机 / 生产 ABI 行为；模拟器回归；Gradle 构建 / detekt / JVM 单测；跨仓契约漂移与真实插件端到端；真模型端到端（`DI_REAL_MODEL=1`）；出包审计；`web/` 改动回归（改动时必跑）；浏览器实测帧对比度（需本机浏览器，`browser-check.js` 无浏览器判红退出 1）；首页写法约定（`doc-criteria.mjs`）。

其他边界：模拟器不替代生产 ABI 与 OEM 行为；规则替身不替代真模型；静态探针不替代 UI 实测；`-emu.apk` 不分发；真机 wipe / prefs / 真模型 / 签名分发均需单独授权（见 `records/authorization-pack-2026-11-29.md`）。

## 8. 测试数据与设备纪律

- 测试只写系统临时目录；运行产物必须被 `.gitignore` 忽略并用 `git check-ignore` 实测。
- 设备轮只删本轮自己造的数据；真机清场与前程备份需具名、限期、限定 scope 的许可；每条退出路径都要还原。
- 结束把屏幕交还桌面并读一次焦点（不是本应用、不是 DocumentsUI）。
- 共享设备按授权与登记簿使用；每次 adb 都带 `-s`。
- 凭据零落盘、零打印；测试不得使用真实表格、验证码、cookie 或账户（执行卡协议）。

## 9. 最终验收清单（收口时逐项勾，勾选必须来自实际证据）

- [ ] 所有被分派卡的依赖已闭合，新增需求单列；未授权实验未执行。
- [ ] 旧三批工作树被保留，无 `web/`、凭据、用户数据、他人状态改动。
- [ ] 关键卡的失败例、修复绿侧与有效负向对照都有记录。
- [ ] 角色 / 轮次 / 证据 / 预算 / 审计 / 导出在真实调用链同源，不只字符串检查。
- [ ] 离线 `gates`、`ci-probe`、JVM、detekt 为同源新证据；跳过不算通过。
- [ ] APK 源指纹 / ABI / 判据 / 实际设备身份可核，所有截图已实际打开检查。
- [ ] 真机未执行全库清场；仅自建数据被清理；独占资源交还。
- [ ] 模拟器不替真机，假模型不替真实模型；限制已列明并由负责人接受。
- [ ] `records/ROADMAP-2026-11-13.md` 为唯一状态源；历史文档数字没有互相打架。
- [ ] commit / push / CI 配置 / 分发分别有授权与实际证据；最终交付的是已验的那份包。