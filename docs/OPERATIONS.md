# DataInsight 开发与运维手册

> **元信息（手册 §6.1 八字段；本包合并版）**
> **创建日期**：2026-10-25（本版重整：2026-12-03）
> **当前状态**：维护中
> **权威范围**：环境与工具链、验证门禁、构建/出包/装机、配置与环境变量、命令清单与风险、CI 与发布、远程设备轮、操作禁令
> **不是权威**：决策理由（`DECISIONS.md`）、故障根因（`TROUBLESHOOTING.md`）、任何会变的计数（按 `docs/INDEX.md` §5 现取）；命令与脚本行为以源码为准
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2026-12-31（常用层 30 天）
> **主导模式**：操作指南
> **上次复核**：2026-12-29

## 1. 环境与工具链

| 工具 | 要求 | 取用方式 |
|---|---|---|
| Node.js | 22+ | 优先 PATH 的 `node`（`node --version`）；CI 上 PATH 无 node 时按 `NODE_DIR` 回退，两处都取不到 `exit 2` 判红 |
| JDK | 17 | `JAVA_HOME`；工具链根由 `ANDROID_TOOLCHAIN` 给出（缺省 `$HOME/toolchain`），先 `Test-Path` 三件（gradle / java / SDK）就位再跑 |
| Gradle | 9.8.1 | 版本目录 `android/gradle/libs.versions.toml`（AGP 9.4.1 / Kotlin 2.5.0 / Compose BOM 2026.12.00） |
| Android SDK | compileSdk 37.1 面（targetSdk 34） | `ANDROID_HOME`；工具链根由 `ANDROID_TOOLCHAIN` 给出（缺省 `$HOME/toolchain`），本地闸门与出包脚本不再写死开发机路径 |
| 插件仓构建链 | JDK 17 + Gradle，`:host:installDist` 产发行包 | 仅「对接真实插件端到端」需要 |
| `web/` 参考实现 | Node（`node_modules` 已就位） | 2026-12-25 起按 C-007 解冻治理：允许安全/性能/UX 改动，须保持统计口径/纯函数契约兼容并跑 `node tests/run.mjs`、`tsc --noEmit`、`node scripts/build.mjs --client`；`stepx/lib/build.mjs` 仍用其 esbuild |

**零依赖**：`stepx/` 运行与校验不需要 `npm install`。禁写死机器绝对路径（M3-C-013）；外部工具链用「取用方式」描述。

## 2. 验证门禁

### 2.1 一键契约闸门（每次改动 `stepx/` 后必跑，仓库根执行）

```bash
node stepx/test/gates.js
```

十八道自足门禁，离线、零依赖：契约校验 / 能力口径 / 宿主运行时端到端 / 能力面体检 / 控制台契约 / 数据集落盘 / 智能体链路 / 回环鉴权 / 模型循环 / 模型通道 / Studio 应用内登录 / 运行指标与诊断包 / 多格式输入输出 / 平台件判据 / 加密分享 / 流式帧契约 / 模型接入自证 / AI 护栏红队。输出末行 `== 结果：N/N 通过，0 道不作数 ==`，退出码 **0** 通过 / **1** 真红 / **2** 未采到证（不作数；与 1 一样非零）。

条件门禁：`DI_REAL_MODEL=1` 才追加真模型端到端（需要 `STEPX_REAL_MODEL_*`）；跨仓检查追加 `--plugin <str-agent 仓路径> --plugin-bin <发行包 bin>`。缺省跳过项必须在汇总里可见，不许藏成一道绿。

### 2.2 一批改动收口时的串行复跑顺序（禁并行）

`android/parse-check.mjs` → C2（detekt + JVM 单测）→ 计数现取 → `gates.js` → `android/ci-probe.mjs` → `android/crlf-probe.mjs`（两棵树）→ `android/judgment-registry.mjs --validate` → `android/audit-apk.mjs --selftest` → `android/build-fingerprint.mjs --selftest` → `build-apk.ps1` 重出包 → `build-fingerprint.mjs --check-build-info <sidecar>`（末行应 `→ current`）。

- 重出包必须排在所有源码改动之后：`--check-build-info` 比全四组指纹，任何判据侧改动都会把刚出的包打成 `stale`。
- 全量跑期间工作树不属于执行者：只改 `docs/` 与 `memory/`（非指纹输入），改源码要等这一轮跑完并作废该轮。
- 长运行前先跑秒级尺子：`parse-check` 与锚点体检（跨行锚点能写单行就写单行，行尾差异是下一台机器的坑）。

### 2.3 安卓端六步闸门

```powershell
android\di-gate.cmd <SERIAL>
```

装载解析（`parse-check.mjs`）→ 文档判据（`doc-criteria.mjs` 正反两跑）→ detekt/lint（detekt 扫 `platform/` + `ui/screens` + `presentation/` + `cap/` + 根编排件）→ JVM 单测（`:app:testQaUnitTest`）→ `assembleDebug` → 真机回归。会往真机装 APK；只认登记过的序列号，非本序列号直接退出码 2；`--serial X` 与裸 `X` 两种参数形态都收。断言条数以末行 `== 汇总：N / N 通过 ==` 现取。

**设备检授权参数**（`device-check.mjs`，默认全关）：`--allow-wipe`（清空数据集；只在登记过的专用模拟器且 `ro.kernel.qemu=1`、串号形如 `emulator-<端口>` 时生效，真机另走下面那条）、`--allow-model`（允许真实模型通道；缺它整轮在模型步前停手，不翻用户开关、不注销既有登录态）、`--allow-amoo`（允许读 AMOO 桥接的现场身份：应用自身权限现读两端租约 provider 与闸态，落一行 `[amoo-lease]`；缺它那一格报 BLOCKED 且不取任何设备读数）、`--allow-wipe-real`（**真机**上的清空是**独立**一条，不借 `--allow-wipe`；真正说话的是 `android/real-wipe-allowance.json` 的型号自证/有效期/范围与清场前全量备份回执，五件缺一件就零删除）、`--dedicated-avd <名字>`（由 run-check 从设备自证自动带上，不必手打）。设备、真实模型、AMOO 桥接、清库四类一轮一授权，不继承。

### 2.4 离线 C2（不接设备的正式验证）

```powershell
$pin = (Resolve-Path "C:\path\to\clean\upstream-pin").Path
$init = (Resolve-Path "android\gradle\str-agent-out.init.gradle").Path
$env:DI_STR_AGENT_DIR = $pin
gradle -p android "-PstrAgentDir=$pin" -I "$init" :app:detekt :app:testQaUnitTest --no-daemon --offline --rerun-tasks
# 需要覆盖率时（离线 JaCoCo 0.8.12；依赖本机缓存，不新增依赖）：
gradle -p android "-PstrAgentDir=$pin" -I "$init" :app:testQaUnitTest :app:qaCoverageReport --no-daemon --offline --rerun-tasks
```

`-I` 在 `-p android` 下按 `android/` 解析，写相对路径 `android/gradle/...` 会变成 `android/android/gradle/...` 报错（2026-12-25 实测）；`DI_STR_AGENT_DIR` 与 `-PstrAgentDir` 要给同一个 clean pin 路径，`ANDROID_HOME` 也要就位。

detekt 扫 `platform/` + `ui/screens` + `presentation/` + `cap/` + 根编排件（`maxIssues: 0`）+ 全部 JVM 单测；`:app:qaCoverageReport` 输出 XML/HTML 到 `android/app/build/reports/jacoco/qaCoverageReport/`（JaCoCo 0.8.12，缓存已有；Kover/Roborazzi/Paparazzi 未缓存时不走离线替代）。跑完报告后可用 `node android/coverage-check.mjs` 执行覆盖率下限门禁（默认 LINE ≥75%、BRANCH ≥60%，可用 `--min-line/--min-branch` 调整）。改过 `platform/` 或界面这些文件任何一行后，这是默认取证面。`--rerun-tasks` 保证报告是本轮产物；JVM 条数从 `android/app/build/test-results/testQaUnitTest/TEST-*.xml` 的 `testsuite` 标签现读，detekt 读 `reports/detekt/detekt.xml` 的 `error` 节点且报告时间戳必须晚于本轮开始。

### 2.5 控制台浏览器验收与降级场景

- **一律自起自停**：端口避开 7788（用 7799/7800…），`DATAINSIGHT_DATA_DIR` 指系统临时目录；结束按 `netstat -ano` 取真实监听 PID 再 `taskkill`。
- **降级场景不用改代码就能造**：

| 要验的状态 | 怎么造 |
|---|---|
| 仅内存模式 | `DATAINSIGHT_PERSIST=0` 起一个实例 |
| 有文件读不出 | 目录里先放两个内容非法的 `ds_000000000001.json` 再起实例 |
| 最近一次落盘失败 | `DATAINSIGHT_DATA_DIR` 指到一个普通文件（不是目录）⇒ 导入成功但 `store.lastWriteError` 有值 |
| 接近保留上限 | `DATAINSIGHT_MAX_DATASETS=2` + 导入两份 |
| 存储状态未知 | 静态代理 `/console/*`、`/search`、`/exec`，但 `/health` 故意回没有 `store` 的旧形状 |

- 浏览器工具（`browser-check.js` / `geometry-probe.js`）需本机 Edge/Chrome，或设 `DATAINSIGHT_BROWSER`；没有可用浏览器判红退出 1，不静默跳过。

## 3. 构建、出包与装机

```powershell
# 1) 随包资产就位（插件声明 + 构建证据；批 CU 后不再打 zip）
node android/make-payload.mjs

# 2) 出包：要求 DI_STR_AGENT_DIR 与 android/upstream-pin.json 的 sha 一致且工作树干净
$env:DI_STR_AGENT_DIR = "android\build\upstream-pin-context-v4"
powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1

# 3) 装机（versionName 现取 android/app/build.gradle，产物落在仓库根）
adb -s <SERIAL> install -r DataInsight-<versionName>.apk

# 4) 包审计（Build 内置；可单独跑）
node android/audit-apk.mjs <apk>
# 模拟器回归调试包（仅限 -emu.apk 文件名）：只跳过第 7 层发布硬化（debuggable/公开 debug.keystore/v3 为预期）
node android/audit-apk.mjs --emulator android/artifacts/DataInsight-<versionName>-emu.apk
```

- 出包链（2026-12-25 起；2026-12-29 起默认本地签名）：随包资产就位 → `clean assembleRelease`（R8/资源收缩真正生效、非 debuggable）→ 落仓库根 → 干净包审计（含 debuggable/签名 v2+v3/证书指纹发布硬化）→ sidecar → SBOM（`android/supply-chain-audit.mjs`）→ SLSA 来源证明（`android/slsa-provenance.mjs`，落 `android/artifacts/<apk>.provenance.json`）；任一失败禁止分发。设置 `DI_PROVENANCE_KEY=<私钥.pem>` 时出包脚本追加 `--sign-key`；未设该环境变量但本机存在 `%USERPROFILE%\.workbuddy\secrets\datainsight-provenance-ed25519.pem` 时自动使用本机默认签名密钥（私钥不入库）。公钥在 `android/provenance-public.pem`（入库、可公开），可用 `node android/slsa-provenance.mjs --verify <provenance.json> --public-key android/provenance-public.pem` 离线验签；`node android/release-verify.mjs` 在 `--public-key` 可读时同时校验签名，否则对 `signed=true` 给出“仅确认字段在场”的告警。
- 来源证明密钥运维（Ed25519）：生成用 `node android/slsa-provenance.mjs --gen-key %USERPROFILE%\.workbuddy\secrets\datainsight-provenance-ed25519.pem --public-key-out android/provenance-public.pem`（已有同名私钥拒绝覆盖）；备份把私钥复制到同一 secrets 目录的带日期副本（如 `datainsight-provenance-ed25519.backup-<date>.pem`，权限仅本用户）并核对公钥指纹；轮换按“生成新 key → 更新公钥文件 → 重出下一版 provenance → 保留旧公钥指纹记录”执行，不复用同一私钥跨仓。丢失私钥不会破坏既有 APK 安装/升级（APK 签名是另一把 release keystore），只影响新 provenance 的签名连续性。
- 发布签名前置：`android/release-keystore.properties` 与 `storeFile` 指向的 keystore 必须在本机就位（均 gitignored、不入仓）；缺失时 `build-apk.ps1` 直接拒跑。CI/新机器需由受保护 Secret 注入后重建同一套文件；`debug.keystore` 仅用于本地/QA 构建，不再用于出包。
- APK 与 sidecar 均不入库（`DataInsight-*.apk` 在 `.gitignore`）。
- 两个出包入口共用 assets，必须串行；`clean` 清残渣，防增量构建把旧字节留在包里。
- 模拟器专用包：

```powershell
node android/emulator/build-emu.mjs          :: 出 x86_64 模拟器台架包
node android/emulator/launch-emulator.mjs    :: 启动/复用 PZ261A-API36（--window 看界面）
node android/emulator/run-check.mjs --build  :: 出包 + 身份核验 + 装包 + 推夹具 + 整轮回归
```

`-emu.apk` 不能分发、不能装真机；模拟器替代日常回归覆盖，不替代生产 ABI 与 OEM 行为。批 CU 后一枚 APK 同时带 `arm64-v8a` 与 `x86_64`，台架包只用于与交付包分开记账。

- 模拟器审计分层：`build-emu.mjs` 走 `clean assembleDebug`（debuggable + 公开 debug.keystore，回归脚本需要 `run-as` 读写私有数据），审计自动带 `--emulator` 跳过第 7 层发布硬化，只保留资产/证据/ABI/泄漏层；`--emulator` 只接受 `-emu.apk` 后缀，交付包仍强制发布硬化。

- 包身份同源：`node android/build-fingerprint.mjs --check-build-info android/artifacts/<包名>.build-info.json`，末行 `→ current` 才算与当前源码同源。
- **换签名/卸载的凭据边界**：卸载应用会删除 AndroidKeyStore 中不可导出的 `datainsight-model-key`；`files/credential/model-key-*` 只是密文，**不能单独备份恢复 Key**。需要保留用户 Key 时，换签名前必须先确定重填/迁移流程或避免卸载；文件还原成功不等于应用完整还原。2026-12-21 release A/B 已实测该边界（`records/release-perf-p3.2-2026-12-21.md §5`）。

## 4. 配置、环境变量与落点

### 4.1 数据落点

| 位置 | 内容 | 能否删 |
|---|---|---|
| `stepx/.data/datasets/` | PC 侧数据集（每份 `<datasetId>.json`，用户表格明文） | 能删，丢本机数据集 |
| `stepx/.data/outbox/` | 导出缺省目录；清理只碰 `di-` 前缀（超过 24 小时或超出最近 40 份即删） | 可清理 |
| `stepx/.data/audit/` | 审计逐行落盘（`{ts,method,ok,code,ms,peer}`，不记 body） | 可清理 |
| `stepx/.data/usage/` | 模型用量台账，按天 `model-usage-<日期>.jsonl`，留 14 天 | 可清理 |
| `files/datasets/`（安卓私有） | 设备侧数据集权威（`DatasetSandbox`） | 能删，丢数据集 |
| `files/sessions/`、`files/studio/`、`files/usage/`、`files/export/`（安卓私有） | 会话、Studio 登录态、用量台账、诊断包导出 | 视内容而定；诊断包最多 10 份 |
| `files/reports/`（安卓私有） | 报告历史：一份报告一个 JSON（含正文与折叠辅助信息）；旧 `report.history` prefs 键只作首次迁移来源与只读备份 | 能删，丢报告历史 |
| `files/logs/runtime.jsonl`（轮转）、`files/task-checkpoints/`（安卓私有） | 结构化运行日志与任务断点（日志只记元数据；断点含续跑所需私有元数据，如追问问题，不含凭据） | 日志可清理；删除未完成任务的断点会失去续跑位置 |
| `files/telemetry/queue/`（安卓私有） | opt-in 崩溃/核心指标待发队列：最多 50 条脱敏 JSON；默认关闭，关闭开关即清空；当前无上传端点、不联网 | 可清理；删除后丢失待发事件 |

### 4.2 环境变量（常用开关，默认值以代码为准）

| 变量 | 取值 / 默认 | 作用 |
|---|---|---|
| `STEPX_PORT` | `7788` | 宿主服务端口；非法值退回默认，不静默换端口 |
| `STEPX_HOST_TOKEN` | `off` / `token` / `sign` | 回环鉴权档位；缺省与非法值按 `sign`（fail-safe），只有显式 `off` 关闭 |
| `STEPX_HOST_TOKEN_VALUE` | 无默认 | `token`/`sign` 档令牌；未设时启动铸一枚随机令牌（仅打印掩码）；不接受空串；设备权威值在进程内存 + `files/host-token` 一次性副本 |
| `DATAINSIGHT_DATA_DIR` | `stepx/.data/datasets` | PC 数据集目录（安卓不读） |
| `DATAINSIGHT_MAX_DATASETS` | `20` | 本机数据集上限，超限淘汰最久未用 |
| `DATAINSIGHT_PERSIST` | 缺省开；`0` = 纯内存 | 明文不出内存的临时场景 |
| `DATAINSIGHT_OUTBOX_DIR` | `stepx/.data/outbox` | 导出目录 |
| `DATAINSIGHT_AUDIT_DIR` | `stepx/.data/audit` | 审计目录 |
| `DATAINSIGHT_AUDIT` | 缺省开；`0` 关 | 关闭后诊断包 `audit-tail.jsonl` 为空并写明原因 |
| `DATAINSIGHT_KNOWLEDGE_DIR` | 无默认 | 用户知识包目录，同 id 顶替出厂件并留顶替记录；上限 2400 字/包、3 份/轮、注入 1500 字 |
| `DATAINSIGHT_USAGE_DIR` | `stepx/.data/usage` | 模型用量台账目录 |
| `DATAINSIGHT_MODEL_USAGE` | 缺省开；`0` 关 | 关后 `/health.modelUsage` 如实报“没有读数” |
| `STEPX_MODEL_BACKEND` | `off` / `studio` | 模型后端档位；默认关 + 显式开；CI 永不联网 |
| `STEPX_STUDIO_MODEL` | `auto` | Studio 模型 id；可选值以 `GET /api/chat-models` 为准 |
| `DATAINSIGHT_STUDIO_CONFIG` | 无默认（设备注入 `files/studio/config.json`） | 模型后端开关与所选模型落盘；不注入会落 payload 领地，重解 payload 会被清掉 |
| `DATAINSIGHT_STUDIO_SESSION` | 无默认（设备 `files/studio/session.json`） | 会话 cookie 文件；不进仓库/包/日志/报告/诊断包 |
| `DATAINSIGHT_STUDIO_LOGIN_HOST` | `https://login-studio.stepx.com` | 登录两跳主机；同时是出访放行表的一半 |
| `DATAINSIGHT_STUDIO_SEND_COOLDOWN_MS` / `DATAINSIGHT_STUDIO_LOGIN_TIMEOUT_MS` | `60000` / `15000` | 验证码冷却 / 单次登录超时；各夹在 0–600000 与 1000–60000 |
| `DATAINSIGHT_STUDIO_BASE` / `DATAINSIGHT_STUDIO_WS` | 无默认（仅门禁 mock 用） | 覆盖 Studio HTTP / WS 端点；`BASE` 的 origin 是出访放行表另一半 |
| `DATAINSIGHT_BROWSER` | 无默认 | 指定 Chromium 系浏览器；找不到就抛错判红（旧名 `GEOMETRY_BROWSER` 仍认） |
| `SHOT` | 非空即出图 | `geometry-probe` / `browser-check` 顺带存截图，不影响判定 |
| `STR_AGENT_MCP_TOKEN` | 无默认 | 真实插件 http 接线 Bearer；只从环境读，不入库 |
| `STRAGENT_API_KEY` | 无默认 | 插件的模型 Key（插件侧用）；agent 工具没有它跑不了 |
| `STR_AGENT_PLUGIN_MANIFEST` | 无默认 | 插件自带清单路径；仓库里不写死设备路径 |
| `NODE_DIR` | 仅 CI 兜底 | runner 上 PATH 无 node 时回退；两处都取不到判红 |
| `DI_STR_AGENT_DIR` | 无默认 | 出包 / 设备轮的上游 pin 副本路径 |
| `DI_REAL_MODEL` | `1` 才跑 | 真模型档进清单；凭据只从 `STEPX_REAL_MODEL_*` 读 |
| `GITEA_TOKEN` | 无默认 | 只读 CI API 令牌；不落盘不回显 |

### 4.3 鉴权与凭据纪律

- 回环鉴权签名串 `ts\nnonce\nrawBody`，HMAC-SHA256，±60s 重放窗口、nonce 一次；`/health` 与 `/console/` 免鉴权。
- 审计不记请求体；被拒也写审计。
- 凭据零落盘、零打印；Key 进过对话即视为已暴露（C-060）。
- Studio 登录限频：冷却 60s / 10 分钟 6 次 / 超时 15s / 跳转 ≤4 / 响应体 ≤512KB；`code === "200"` 才算成功（HTTP 200 不算）。

## 5. 常用命令与风险

| 命令 | 用途 | 风险 |
|---|---|---|
| `node stepx/test/gates.js` | 一键十八道契约门禁 | 低（只跑脚本；带插件参数时拉起插件进程） |
| `node stepx/contract/validate.js` | 契约校验（含 manifest ref） | 低（只读） |
| `node stepx/test/checklist.js` | 能力口径 + 承诺↔实现逐键核对 | 低（临时目录、自起服务） |
| `node stepx/test/host-check.js` | 宿主端到端（含 MCP 故障面） | 低（临时目录与端口、短命子进程） |
| `node stepx/test/capability-audit.js` | 能力面体检（关键词/中文名/落位对账） | 低（只读 + 隔离服务） |
| `node stepx/test/agent-check.js` | 智能体链路门禁 | 低（临时目录、自起服务） |
| `node stepx/test/auth-check.js` | 回环鉴权三档 + 重放 | 低（隔离服务、临时目录） |
| `node stepx/test/persist-check.js` | 数据集落盘/淘汰/损坏隔离 | 中（只写系统临时目录；会起多个短命 node） |
| `node stepx/test/studio-login-check.js` | Studio 应用内登录（十一节） | 低（自起 mock 与 trap，端口现取；CI 不联网） |
| `node stepx/test/console-check.js` | 控制台契约十七类 | 低（只读 + 隔离服务） |
| `node stepx/test/geometry-probe.js` | 控制台排版量测（按需，不进 gates） | 低（需本机浏览器） |
| `node stepx/test/browser-check.js` | 控制台界面验收（按需，不进 gates） | 低；无浏览器判红退出 1，不静默跳过 |
| `node stepx/test/simulate-app.js` | 应用级模拟动线 | 低（服务自起自停） |
| `node stepx/test/contract-drift.js <str-agent 仓路径>` | 跨仓契约漂移 | 低（只读） |
| `node stepx/test/real-plugin-check.js <bin>` | 真实插件 stdio 端到端 | 中（拉起插件子进程，需 JDK） |
| `node stepx/server.js` | 启动 127.0.0.1:7788 + `/console/` | 中（起进程，需手动结束；后台起法与 pid 记账见 §6） |
| `node android/ci-probe.mjs` | 安卓静态结构探针（facet / 变异自证 / 设备守卫） | 低（只读 + 临时副本；带全表变异约 10 分钟） |
| `node android/doc-criteria.mjs` | 十条文本属性判据 | 低（只读） |
| `node android/doc-criteria.mjs --selftest` | 判别力实证（注入必红 + 还原复绿） | **有副作用**（临时改文档再还原） |
| `node android/crlf-probe.mjs` | 整树 CRLF 仿真闸门（两棵树，不进 gates） | 低（只写 `android/build/crlf-probe*`） |
| `node android/judgment-registry.mjs --validate` | 设备判据台账对账 | 低（纯读源码） |
| `node android/parse-check.mjs` | 驱动脚本装载解析 | 低（只读） |
| `node android/device-check.mjs --serial <SERIAL>` | 真机回归（17 步 + 截图留证） | 中（装 APK、点界面、需身份闸） |
| `node android/build-fingerprint.mjs --check-build-info <sidecar>` | 包与源码同源核对 | 低（只读） |
| `node android/release-verify.mjs` | 发布物离线复核：sidecar/摘要/组指纹 + provenance subject/提交祖先 + SBOM + `audit-apk`（`--selftest` 负控自证；签名按个人自用暂缓，`signed=false` 如实告警） | 低（只读） |
| `git add -A` | ⛔ 禁止（M3-C-009） | 高（误带无关文件） |
| `git push` | ⛔ 需单独授权（M3-C-009） | 高（对外发布） |

## 6. 服务起停与进程记账

```bash
node stepx/server.js > stepx/console-server.log 2>&1 &
# pid 必须从 /health.pid 写，不能用 shell 的 $!
node -e "fetch('http://127.0.0.1:7788/health').then(r=>r.json()).then(j=>console.log(j.result.pid))" | tr -d '\n' > stepx/console-server.pid
```

- `$!` 拿到的是包裹 node 的 shell 进程号，照它结束会杀错进程。
- 记账后校验 `/health` 的 `pid` 与 pid 文件一致；对不上先 `netstat -ano | grep 7788` 找真实监听者。
- 改 `lib/*.cjs`、`abilities/*`、`lib/datasets.js` 后的验收一律自起自停，不复用长期实例（require 缓存与旧进程会让“跑的是新代码”失真）。
- 只改 `stepx/console/*` 不需要重启（按请求从磁盘读并带 `no-store`）；改 `stepx/server.js` 要重启。
- 门禁与长期实例互不干扰：每个 HTTP 脚本用 `harness-server.js` 自起服务、端口现取，并核对 `/health.pid` 是自己 spawn 的孩子。

## 7. CI 与发布

### 7.1 推送（自托管 Gitea）

- 服务器 `<内网 Gitea 主机>`，**SSH 端口 222**（不是 22），用户固定 `git`，owner `zcx`；地址 `ssh://git@<内网 Gitea 主机>:222/zcx/<repo>.git`。
- 认证用本机 SSH 公钥（Gitea 登记名 `win-ci-zcx`），免交互、无需 token。
- 推前自检：`ssh -p 222 -T git@<内网 Gitea 主机>` 应输出 `Hi there, zcx! ...`。
- 推后自证（三项 git 核对）：`git rev-list --count origin/master..master` = 0；`git log --oneline origin/master..HEAD` 为空；`git ls-remote origin refs/heads/master` 哈希 == `git rev-parse master`。CI 结论另按 runs/jobs 路由取。
- ⛔ 禁止 `--force` / `--no-verify` / `git add -A` / 改 remote 端口 / 把凭据写进被提交文件。

### 7.2 CI 分班

- **gates 班**：push（master / main）与 PR 触发；`android/ci-probe.mjs --no-mutations` + `node stepx/test/gates.js`；跨仓两项在未配置变量时跳过。
- **web 班**：push / PR / 手动触发；`web/` 依赖自愈 → `tsc --noEmit` → `node tests/run.mjs`（打包失败/夹具跳过分开计数）→ `node scripts/build.mjs --client`（含 CSP/dev 标记门禁）→ `node android/supply-chain-audit.mjs`（SBOM + 已知漏洞版本拒绝）；PR checkout 按 `GITHUB_SHA` 优先 fetch（兼容 `N/merge`），失败回退 HEAD_REF/REF_NAME。
- **android-build 班**：push / PR / 手动触发；拉取 str-agent base、离线重建 v4 pin、编译 Kotlin、跑 JVM 单测（只读本轮新 XML）、生成 JaCoCo 覆盖率报告并执行 `coverage-check.mjs` 下限门禁（LINE ≥75% / BRANCH ≥60%）、完整工具面漂移与真实 stdio MCP E2E；失败或零结果即红。
- **eval-baseline 班**：手动 / 定时触发；拉取 pin 分支并跑评测基线测试。
- **mutations 班**：定时（每日 18:00 UTC）或 `workflow_dispatch`；10 片并行，每片 `DI_PROBE_MUTATION_SHARD=$i DI_PROBE_MUTATION_SHARDS=10 node android/ci-probe.mjs`，写 `SHARD_<i>_EXIT=<code>`，随后 `node android/ci-probe-union.mjs android/build/logs/ci-shards/shard-*.log`。
- 并集器 fail-closed：缺退出标记 / 片退出码非零 / 汇总非全绿 / 变异名重复 / 唯一数 ≠ 合计 ⇒ `exit 1`；不许加 `|| true`。
- 只给 SHARD 不给 SHARDS ⇒ 直接报错，不许静默跑全量冒充分片。
- **定时班窗口禁推**：每日 18:00–20:00 UTC（02:00–04:00 +08:00）；推前数 `status=running`，非 0 就攒批。
- push 绿 ≠ 判别力验过；`in_progress` 不是通过；拿不到日志就记不可得。
- 日志路由：`runs/{id}/jobs` 与 `jobs/{id}/logs`；本机 runner 的 `joblogs` 目录自 2026-10-29 停更，不再作为入口。
- 评测基线：运行时门禁 = C2 的 `EvalBaselineTest`；CI 侧由 `eval-baseline` 班执行，`android-build` 班已构建安卓侧（S5-32 旧口径已过时，2026-12-25 按 `.gitea/workflows/gates.yml` 现读回正）。

### 7.3 夜间性能班（perf-night）

- 入口：`node android/perf-night.mjs`（默认 15 次冷启、自动取唯一 USB 真机；`--serial` 指定设备；`--samples` 可调但不得少于 5）。
- 协议：`am force-stop` → `am start -W` 取 `TotalTime`，中位数判定；阈值 = 基线 + `max(130ms, tolerance)`（`android/perf-gate.mjs` 为唯一判定件）。
- 基线：`android/perf-baselines.json` 按设备型号登记（PZ261A = **639ms**，出处 `records/perf-gate-2026-12-10.md` §5）；型号未登记 ⇒ 退出码 2，不判绿。`--baseline-ms` 只作临时覆盖并在留证里标注"不作长期门槛"。
- 退出码：**0 绿 / 1 红（中位超阈值）/ 2 不作数**（无设备、无基线、读数无效）。
- 留证：`android/build/perf-night/<时间戳>/{samples.txt,summary.json}`，指针 `android/build/perf-night/latest.json`；`hostKind` 区分 `device`/`emulator`——模拟器只验机制，不作真机门槛。
- 挂计划任务（设备常连的机器）：`schtasks /Create /SC DAILY /ST 03:00 /TN DataInsightPerfNight /TR "node <仓库根>\android\perf-night.mjs"`；跑完看 `latest.json` 的 `verdict` 与退出码。
- 设备纪律不变：真机使用按轮授权。2026-12-13 轮未跑真机，仅以模拟器冒烟验证"采样→判定→留证→退出码"链路（P3.2 真机读数待下一设备窗口）。

### 7.4 发布回滚演练与制品留存

- **单次发布固定流程（1.2.29 起，按序不漏项）**：
  1. 工作树静止、确认无在途 CI run；改 `android/app/build.gradle` 的 versionCode/versionName，提交源码并记下提交 sha（发布包 provenance 要求干净树）。
  2. 本地全量门禁：`gradle -p android --no-daemon --offline --rerun-tasks :app:testQaUnitTest :app:detekt :app:lintDebug :app:compileQaAndroidTestKotlin :app:qaCoverageReport`、`node stepx/test/gates.js`、`ci-probe --no-mutations`、`parse-check`、`doc-criteria`；改动判据时跑 LF/CRLF 全量变异并集。
  3. 出包：`powershell -NoProfile -ExecutionPolicy Bypass -File android\build-apk.ps1`（本地默认签名密钥自动生效则 provenance `signed=true`）；随后 `node android/release-verify.mjs --apk DataInsight-<ver>.apk --sbom android/build/sbom/cyclonedx.json` 与 `node android/build-fingerprint.mjs --check-build-info android/artifacts/DataInsight-<ver>.apk.build-info.json`（带 `DI_STR_AGENT_DIR=<pin>`）均 `ok/current`。
  4. 保留上一版 APK + sidecar/provenance/SBOM 作回滚候选；记录本版字节/SHA-256/审计条目/sidecar 聚合/SBOM 组件/provenance commit+signed。
  5. `git push origin master`；用 `android/build/watch-ci.py <head_sha> ...` 按 sha 查 Gitea run 到 completed；分别核对 `gates`/`web`/`android-build` 的 conclusion（`eval-baseline`/`mutations` 在 push 班 skipped，不冒充实跑；gates 若为 studio-check 环境采证缺口 exit 2，按 flake 记账并本地单跑复验，不无限重推）。
  6. 公开镜像：提交后 `python records/evidence/github-mirror-2026-12-24/sanitize.py export HEAD <outdir>` → 导出树自检（gates/parse/README/残留）→ `upload.py <outdir> --message ...`（外网不稳加重试循环，token 只读入环境变量；登录为空按瞬断重试，非空且非 Lanigelevent 才中止）→ `verify_remote.py <outdir>` 回读 `remote=local bad=0 extra=0`。
  7. 记录回填：更新发布/真机/模拟器记录、`records/INDEX.md`、`docs/INDEX.md`、`records/current-todos-2026-12-11.md`、changelog；纯 records 提交不改公开镜像；最后核对 `git status` 干净、`master==origin/master`。
- **真机/模型轮清理前留存用量摘要**（QA/debuggable 包可 `run-as` 时）：`node android/usage-summary.mjs --serial <SERIAL> --out records/evidence/<round>/usage-summary.json`，只聚合 `files/usage/model-usage-*.jsonl` 的次数/成功失败/token/耗时/首字等待；随后才按轮前基线删除本轮 usage 文件或清理行（release 包不可 `run-as`，须在 QA 窗口执行）。
- **本机遥测队列导出（M3-3 本地导出，不联网）**：`node android/telemetry-export.mjs --serial <SERIAL> --out records/evidence/<round>/telemetry-export.json`（或 `--dir <目录>` 导出本地副本；QA/debuggable 包可 `run-as`；队列默认关闭、最多 50 条）；逐条校验 `datainsight-telemetry/1` schema/kind/字段白名单，坏件单列到 `invalid`，不上传、不改设备队列。
- **回滚目标 ≤15 分钟**：停止分发新包 → 检查故障是否可先用功能开关（如外发同意/解析器/模型目录）降级 → 需要整包回退时发布上一版包并保留数据兼容（存储 schema 只做向前兼容的加字段；迁移幂等）。
- **签名不可逆提醒**：debug 与 release 签名互不覆盖；跨签名切换需备份/导出→卸载→重装→导入，且 AndroidKeyStore 中的模型 Key/Studio 会话密钥不会随备份恢复（需重新配置/登录）。
- **发布后**：核对新包 `audit-apk.mjs` 通过、`provenance.json` subject sha256 与 APK 一致、SBOM 生成；在内部→稳定两个通道分批放量，出现崩溃/ANR 升高或核心任务失败率异常立即停止放量并按上一条回滚。
- **可观测性边界**：不默认上传用户数据；崩溃/ANR 采集须 opt-in 且走脱敏白名单；离线诊断包仍是主要取证通道。

### 7.5 周期维护清单（PLAN-SUP-02 起步口径）

以下为**可复跑命令**，由维护者在每轮发布后/月度窗口执行；写操作保留人工确认闸门，不自动推送：

- **离线供应链+SBOM+许可基线**（只读/本地产物）：
  - 一键入口：`node android/maintenance-check.mjs --with-oss --with-mirror`（本地先生成三份依赖图日志：`gradle -p android :app:dependencies --configuration debugRuntimeClasspath` / `qaUnitTestRuntimeClasspath`（AGP9 仅注册受测 qa 变体）与 `:benchmark:dependencies --configuration debugRuntimeClasspath`，输出 `android/build/logs/ma51-deps-{runtime,unit,benchmark}.log`；缺日志/工具返回 exit 2 不作数）
  - `node android/supply-chain-audit.mjs`（生成 `android/build/sbom/cyclonedx.json`，拒绝已知高危版本；CI `web` 班已覆盖）
  - `node android/oss-audit.mjs --self-test` / 全量 `node android/oss-audit.mjs --deps-dir android/build/logs`（登记表默认 `records/open-source-tracking.md`）
  - `node android/slsa-provenance.mjs --selftest`、`node android/release-verify.mjs --selftest`；正式包按 §7.4 复核 provenance/SBOM
  - 周期任务：`.gitea/workflows/maintenance.yml`（每月 1 日 03:00 UTC + `workflow_dispatch`）跑依赖图→OSS 全量→SBOM/自证→镜像导出 dry-run；只读不上传
- **公开镜像同步（人工闸门）**：
  1. 内部/记录/镜像脚本先提交到 `master` 并确认工作树静止；确认无在途 CI run（本机 runner 同机）。
  2. 导出：`python records/evidence/github-mirror-2026-12-24/sanitize.py export HEAD <临时导出目录>`（排除 `records/`、`.gitea/`、`web/.diag/`、`android/real-wipe-allowance.json`）。
  3. 导出目录先自检：`stepx/test/gates.js`、`android/parse-check.mjs`、README 检查与残留扫描（内网地址/本机路径/串号/凭据关键字）；全绿才进入上传。
  4. 上传必须由维护者确认后手动执行（`upload_incremental_del.py` 或等价增量 API，token 只读入环境变量、不落盘不入库）；随后 `verify_remote.py` 回读 `remote==local`。
- **依赖升级（B3）**：按 `records/dependency-upgrade-pre-research-2026-12-21.md` 触发条件检查；触发未满足时只更新复核记录，不改版本号（2026-12-28 复核：Kotlin 2.6 计划 2027-06，离线缓存无目标版本）。
- **CI 定时班**：每日 18:00 UTC 的 `mutations` 班在跑，18:00–20:00 UTC 禁推；周期任务结果与失败归因记入记录，不以“过了”覆盖历史红账。

## 8. 远程设备轮（tailnet）

原文见 `records/archive-2026-12-03-doc-restructure/06-operations/remote-device-playbook.md`。日常只需记住：

- **边界**：不碰他人设备与台架设备；共享设备按授权与登记簿使用；动手前先过身份闸；结束把屏幕交还桌面。
- **通道拓扑**（按推荐排序）：A. tailnet + 手机无线调试；B. tailnet + SSH 借对端 adb server（手机插在另一台机器）；C. 完全无互通网络时把回归搬到对端跑。
- **手机侧**：Tailscale 已连 + 无线调试已开 + 屏幕常亮；配对 → 连接 → 自检。无线调试端口每次重开会变，端口取页面那一行。
- **回归前**：`adb devices -l` 确认目标；任何 adb 命令都带 `-s <SERIAL>`；`uiautomator dump` 每次会把无障碍踢下线约 1s ⇒ AMOO 步骤期间暂停 dump。
- **收场**：退回桌面并读一次焦点；认的是「不是本应用、不是 DocumentsUI」，不要把某一次读到的 Launcher 层名写成期望值。

## 9. 操作禁令

- `web/` 已于 2026-12-25 按用户决定解冻（C-007）：可改安全/性能/UX，但须保持统计口径/纯函数契约对 `stepx/` 兼容，并跑 Web 测试/类型检查/构建门禁；不能无对拍地改统计实现。
- ⛔ 禁止在 `stepx/` 引入第三方 npm 依赖（C-006）。
- ⛔ 禁止 `git add -A`（C-009）。
- ⛔ 禁止未经授权 `git push`（C-009）。
- ⛔ 禁止改名已发布的 `insight_*` method（C-008）。
- ⛔ 禁止把模拟器当生产器件、把规则替身称为模型推理。
- ✅ 大规模验证前确认工作区静止（C-012）。

## 10. 故障入口

| 症状 | 先查 |
|---|---|
| 构建失败 / 改名残留 | `TROUBLESHOOTING.md` 的构建类条目；`records/TROUBLESHOOTING.md` T-001 等 |
| `/health` 正常但行为不对 | 旧进程占端口（T-013）；先取 `/health.pid` 再取业务数据 |
| 本机绿、CI 红 | CRLF 检出导致跨行锚点落空（T-023）；跑 `android/crlf-probe.mjs` |
| 能力搜不到 / 中文名对不上 | 能力 `keywords` 与 README 能力表列位置（T-043） |
| 契约默认值不生效 | 出口未落地（T-045）；查 `publicShape` |
| 设备回归判红但产品正常 | 采集失效口径（T-075）；先证通道再信报错 |