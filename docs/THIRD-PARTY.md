# 公开项目引用台账

> **元信息（手册 §6.1 八字段；清单模板 §15）**
> **创建日期**：2026-12-03
> **当前状态**：维护中
> **权威范围**：本项目引用的全部公开项目、引用部分与仓库地址（唯一清单）。
> **不是权威**：Android 依赖版本以 `android/gradle/libs.versions.toml` 为准；Web 依赖以 `web/package.json` 与 lock 为准；许可证全文以各上游仓库为准。
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2027-01-25（常用层 30 天；到期只提醒不阻断）
> **主导模式**：参考
> **上次复核**：2026-12-29
> **维护规则**：新增/升级依赖或引入上游代码、语料时同批更新本表；移除时删行，不留死行。

## 1. 直接依赖与运行时依赖

| 公开项目 | 仓库地址 | 引用类型 | 引用部分 | 本项目位置/用途 | 许可证 | 依据 |
|---|---|---|---|---|---|---|
| AndroidX（Compose BOM/UI/material3、Activity、Navigation、Lifecycle、core-ktx） | https://developer.android.com/jetpack/androidx | 直接依赖 | Compose UI、导航、生命周期 | 原生应用 | Apache-2.0 | libs.versions.toml；android/app/build.gradle |
| AndroidX Window（`window-core` 1.5.1） | https://developer.android.com/jetpack/androidx/releases/window | 直接依赖 | 官方 `WindowSizeClass` 自适应断点（600/840/1200dp） | `android/app/src/main/java/zcx/datainsight/ui/AppWindow.kt` | Apache-2.0 | `libs.versions.toml`；`android/app/build.gradle`；版本 1.5.1 本机 Gradle 缓存已有，离线可构建；未引 `material3-adaptive` |
| CameraX（core/camera2/lifecycle/view） | https://developer.android.com/media/camera/camerax | 直接依赖 | 拍纸面表格 → OCR 预览链 | 原生应用 | Apache-2.0 | libs.versions.toml |
| OkHttp + mockwebserver3 | https://github.com/square/okhttp | 直接依赖 | HTTP/SSE/WebSocket；mock 仅测试 | 网络层 | Apache-2.0 | libs.versions.toml |
| PDFBox Android 2.0.27.0 | https://github.com/TomRoush/PdfBox-Android | 直接依赖 | PDF 文本抽取（统一材料解析） | `android/app/build.gradle` | Apache-2.0 | libs.versions.toml；平台解析器 |
| Apache POI 5.4.1（poi-scratchpad） | https://poi.apache.org/ | 直接依赖 | 旧版 DOC/PPT 读取 | `android/app/build.gradle` | Apache-2.0 | libs.versions.toml；旧 Office 解析路径 |
| JUnit4 / JSON-java / Robolectric / androidx.test / benchmark / Compose UI Test | https://github.com/junit-team/junit4 | 直接依赖（测试） | JVM 单测、渲染测试、设备测试、宏基准 | 测试（不进 APK） | EPL-1.0 / JSON License / Apache-2.0 | libs.versions.toml；build.gradle |
| Roborazzi 1.84.0 | https://github.com/takahirom/roborazzi | 直接依赖（测试） | 设置页截图基线录制/校验（Robolectric 原生图形） | 测试（不进 APK） | Apache-2.0 | libs.versions.toml；SettingsScreenshotTest |
| detekt | https://github.com/detekt/detekt | 直接依赖 | Kotlin 静态检查 | 门禁 | Apache-2.0 | libs.versions.toml |
| React / React DOM / React Router | https://github.com/facebook/react | 直接依赖 | Web 的 UI 与路由 | `web/` | MIT | web/package.json |
| Supabase JS | https://github.com/supabase/supabase-js | 直接依赖 | 平台后端数据读写 | `web/src/shared/track.ts` | MIT | web/package.json |
| SheetJS（xlsx）/ mammoth / xgplayer | https://github.com/SheetJS/sheetjs | 直接依赖 | Excel 解析导出、Word→HTML、视频播放 | `web/` | Apache-2.0 / BSD-2 / MIT | web/package.json（2026-12-25：xlsx 升至官方 CDN tarball `0.20.3` 并钉 integrity，修 CVE-2023-30533 / CVE-2024-22363） |
| Lucide / clsx / tailwind-merge | https://github.com/lucide-icons/lucide | 直接依赖 | 图标与 className 组合 | `web/` | ISC / MIT | web/package.json |
| Vite / plugin-react / TypeScript / Tailwind / PostCSS / Autoprefixer | https://github.com/vitejs/vite | 直接依赖 | 构建、类型与 CSS 链 | `web/` | MIT | web/package.json |
| esbuild | https://github.com/evanw/esbuild | 直接依赖 | CJS 打包 `insight-lib.cjs` | `stepx/lib/build.mjs` | MIT | build.mjs |
| Node.js / npm | https://github.com/nodejs/node | 运行时 | PC 契约运行时、门禁、Web 安装 | 工具链（Node ≥20.19，README 要求 22+） | MIT | web/package.json；README |
| OpenJDK 17 | https://github.com/openjdk/jdk | 运行时 | 编译与运行 | 构建链 | GPL-2.0 + Classpath 例外 | README；open-source-tracking |
| Gradle / AGP / Kotlin | https://github.com/gradle/gradle | 运行时 | 构建、组合构建、R8 | Android 构建 | Apache-2.0 | libs.versions.toml |
| Kotlin Coroutines / Serialization | https://github.com/Kotlin/kotlinx.coroutines | 传递依赖（经 AndroidX/Compose 引入，未在版本目录直接声明） | 协程调度与 JSON 编解码 | 原生应用 | Apache-2.0 | libs.versions.toml（无直接声明）；`records/open-source-tracking.md` |
| Git / Gitea | https://github.com/git/git | 运行时 | 版本控制、自托管 CI/PR/Release | 工程链 | GPL-2.0 / MIT | open-source-tracking |

## 2. 代码 / 数据 / 模型级引用

| 公开项目 | 仓库地址 | 引用类型 | 引用部分 | 本项目位置/用途 | 许可证 | 依据 |
|---|---|---|---|---|---|---|
| str-agent（同族第一方上游） | https://github.com/Lanigelevent/str-agent | 代码·数据 | `com.stragent.core.*`（csv/dataset/brief/report/ai/ports/review/interaction）与 `com.stragent.agent.plugin.*`；组合构建消费上游核心与插件 | `android/build/upstream-pin-context-v4`；base `c839043…`（str-agent 1.4.2）+ 十二枚 DataInsight 补丁，pin `705668d…`；补丁重建后生产文件与 v3 最终内容逐字一致 | Apache-2.0 | android/settings.gradle；upstream-pin.json；prepare-context-pin.mjs；android/patches/str-agent-*.patch |
| AOSP Android SDK / Build Tools | https://android.googlesource.com/platform/build/ | 运行时 | `android.jar`、资源编译、APK 打包、adb | 构建与设备轮 | Apache-2.0 | open-source-tracking:181；build-apk.ps1 |
| Google ML Kit 文字识别（专有） | https://developers.google.com/ml-kit | 运行时 | text-recognition 16.0.1（捆绑模型） | 端侧 OCR（不计入开源表） | ML Kit 条款 | libs.versions.toml；open-source-tracking:188 |
| Material Symbols Rounded（Google Fonts） | https://fonts.google.com/icons | 素材·矢量图标 | 2026-12-26 从 `fonts.gstatic.com/s/i/short-term/release/materialsymbolsrounded/<name>/default/24px.svg` 按需下载 77 枚单路径 SVG，归一化为 Compose `ImageVector`；不打包图标字体/整库 | `android/app/src/main/java/zcx/datainsight/ui/AppIcons.kt`（全站图标单点映射；20/24dp 尺寸由调用方 token 控制） | Apache-2.0（上游许可：https://github.com/google/material-design-icons/blob/master/LICENSE） | 2026-12-26 视觉设计调研 D2；图标名清单见 `AppIcons.kt` |
| Open Doodles（Pablo Stanley） | https://www.opendoodles.com/ | 素材·空态插画 | 2026-12-26 从官方 AWS 资产下载 4 张 SVG（`reading-side` / `unboxing` / `clumsy` / `coffee`），按墨线层+强调色层转为 8 个 Android VectorDrawable；坐标取整到整数视口单位（1024×768）以控制资源字符串长度 | `android/app/src/main/res/drawable/doodle_*.xml`、`ui/Doodles.kt`、`EmptyState` / 引导页 / 用量空态 / 报告历史空态 / 会话历史空态 | CC0-1.0（无需署名；仍在本表登记来源与日期） | 2026-12-26 视觉设计调研 D3；`records/visual-design-execution-2026-12-26.md` |

`web/` 依赖闭包已于 2026-12-21 按 `web/package-lock.json` 逐项盘点：**251 个包**（MIT 207 / ISC 19 / Apache-2.0 13 / BSD 系 8 / 其他 3 / 无 license 字段 1），无强制 copyleft；完整清单见 `records/evidence/web-deps-2026-12-21/package-licenses.json`，审计记录见 `records/web-deps-audit-2026-12-21.md`。唯一无 license 字段的是 dev-only 私有 tarball `stepai-vite-config@0.1.0`（**2026-12-25 用户决定替换为自建配置**：`web/vite.config.ts` 改用 vite 自身 `defineConfig`，该依赖已从 `package.json`/`package-lock.json` 移除；现 241 包、无 license 字段 0 项（2026-12-25 xlsx 升级后 npm 包数 241）；自建配置在仓库内随源码审计）。完整 canonical 地址与历史记录见 `records/archive-2026-12-03-doc-restructure/07-tasks/open-source-tracking.md`。

## 3. 仅参考设计 / 接口（无代码引入）

- shudu（冻结 Web 前身）：仅作历史参考，代码未接入。
- Plutrol / AMOO（`com.stepos.ailauncher`）：仅参考版本口径与系统无障碍通道，代码未接入。
- MNN-LLM / ExecuTorch / llama.cpp：仅在“候选运行时”评估表中出现，未接入。
- 审计/设计参考（不入 APK、不是运行时依赖）：Material Color Utilities 0.3.0（Apache-2.0，https://github.com/material-foundation/material-color-utilities，仅用于以 `#005BBB` 生成对照色板并落盘 `records/evidence/visual-design-2026-12-26/theme-builder-audit.json`；未进入 Gradle/npm 依赖）；Material Theme Builder / Material 3 Expressive 指南（仅参考规范，不复制品牌资产）。
- 外部评测可选工具（不入 APK、不是运行时依赖）：promptfoo 0.128.0（MIT，https://github.com/promptfoo/promptfoo，`evals/promptfoo/` 接线；`evals/run-offline.mjs` 以 mock 跑 smoke/redteam/promptfooconfig 三套配置；真实模型需外部 Base URL/Key/Model）；garak 0.18.0（依赖/安装边界见 `records/decision-round-2026-12-26.md` 与 `evals/garak/README.md`，真实扫描需外部模型端点）。

## 4. ⚠ 待确认

| 项 | 现状 | 核实方法 |
|---|---|---|
| str-agent 公开地址 | **已决策（2026-12-23）**：公开镜像 `Lanigelevent/DataInsight` **不分发** str-agent 本体（组合构建依赖，不入公开树），在 README/本表明确「str-agent 为外部 pin 依赖」；内部 `upstream-pin.json` 保持内网地址（`ssh://git@<内网 Gitea 主机>:222/zcx/str-agent.git`，分支 `datainsight-pin-d65f6d1`（base `c839043…` + 十二枚补丁 → pin `705668d…`））；公开仓同步 pin 分支需跨仓单独授权，暂不执行 | 无需动作；跨仓推送若获授权再同步并更新本表与 upstream-pin.json |
| ML Kit 模型再分发 | **已核对（2026-12-23）**：ML Kit Terms of Service（developers.google.cn/ml-kit/terms，2025-05-14 版）第 1 条将模型视为「相关软件」、第 2 条禁止逆向工程/提取源码；未发现对捆绑模型随 APK 再分发的明确禁止条款。捆绑库 `com.google.mlkit:text-recognition` 经 Google Maven 标准 AAR 分发 | 无需改下载式；侧载分发不违反条款 |
| stepai-vite-config 私有 tarball | **已移除（2026-12-25 用户决定）**：替换为自建 `web/vite.config.ts`（`vite` 的 `defineConfig`）；依赖从 `package.json` / `package-lock.json` 删除，`node_modules/stepai-vite-config` 已删；`vite build` 与 `tsc --noEmit` 通过；历史核查证据留在 `records/evidence/stepai-vite-config-license-2026-12-24/` | 无需动作 |

内部参考项目（shudu / Plutrol / AMOO）目前无公开仓库，保持“仅参考、无代码引入”登记；如未来公开再补 URL。

## 5. 维护规则

- 引用范围：Gradle/npm 直接依赖、上游代码 vendor、构建链、专有 SDK、外部服务。
- 地址必须可点击；无法确认写 `⚠ 待确认` 并给核实方法，不得编造。
- 上游代码或依赖变更同批更新本表与 `upstream-pin.json`；本表与 [INDEX](INDEX.md) 同批登记。