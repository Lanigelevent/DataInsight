# 公开项目引用台账

> **元信息（手册 §6.1 八字段；清单模板 §15）**
> **创建日期**：2026-12-03
> **当前状态**：维护中
> **权威范围**：本项目引用的全部公开项目、引用部分与仓库地址（唯一清单）。
> **不是权威**：Android 依赖版本以 `android/gradle/libs.versions.toml` 为准；Web 依赖以 `web/package.json` 与 lock 为准；许可证全文以各上游仓库为准。
> **所有者**：宿主工程维护会话（单人项目 · 角色名）
> **复核期限**：2026-12-31（常用层 30 天；到期只提醒不阻断）
> **主导模式**：参考
> **上次复核**：2026-12-11
> **维护规则**：新增/升级依赖或引入上游代码、语料时同批更新本表；移除时删行，不留死行。

## 1. 直接依赖与运行时依赖

| 公开项目 | 仓库地址 | 引用类型 | 引用部分 | 本项目位置/用途 | 许可证 | 依据 |
|---|---|---|---|---|---|---|
| AndroidX（Compose BOM/UI/material3、Activity、Navigation、Lifecycle、core-ktx） | https://developer.android.com/jetpack/androidx | 直接依赖 | Compose UI、导航、生命周期 | 原生应用 | Apache-2.0 | libs.versions.toml；android/app/build.gradle |
| CameraX（core/camera2/lifecycle/view） | https://developer.android.com/media/camera/camerax | 直接依赖 | 拍纸面表格 → OCR 预览链 | 原生应用 | Apache-2.0 | libs.versions.toml |
| OkHttp + mockwebserver3 | https://github.com/square/okhttp | 直接依赖 | HTTP/SSE/WebSocket；mock 仅测试 | 网络层 | Apache-2.0 | libs.versions.toml |
| JUnit4 / JSON-java / Robolectric / androidx.test / benchmark / Compose UI Test | https://github.com/junit-team/junit4 | 直接依赖（测试） | JVM 单测、渲染测试、设备测试、宏基准 | 测试（不进 APK） | EPL-1.0 / JSON License / Apache-2.0 | libs.versions.toml；build.gradle |
| detekt | https://github.com/detekt/detekt | 直接依赖 | Kotlin 静态检查 | 门禁 | Apache-2.0 | libs.versions.toml |
| React / React DOM / React Router | https://github.com/facebook/react | 直接依赖 | 冻结 Web 的 UI 与路由 | `web/` | MIT | web/package.json |
| Supabase JS | https://github.com/supabase/supabase-js | 直接依赖 | 平台后端数据读写 | `web/src/shared/track.ts` | MIT | web/package.json |
| SheetJS（xlsx）/ mammoth / xgplayer | https://github.com/SheetJS/sheetjs | 直接依赖 | Excel 解析导出、Word→HTML、视频播放 | `web/` | Apache-2.0 / BSD-2 / MIT | web/package.json |
| Lucide / clsx / tailwind-merge | https://github.com/lucide-icons/lucide | 直接依赖 | 图标与 className 组合 | `web/` | ISC / MIT | web/package.json |
| Vite / plugin-react / TypeScript / Tailwind / PostCSS / Autoprefixer | https://github.com/vitejs/vite | 直接依赖 | 构建、类型与 CSS 链 | `web/` | MIT | web/package.json |
| esbuild | https://github.com/evanw/esbuild | 直接依赖 | CJS 打包 `insight-lib.cjs` | `stepx/lib/build.mjs` | MIT | build.mjs |
| Node.js / npm | https://github.com/nodejs/node | 运行时 | PC 契约运行时、门禁、Web 安装 | 工具链（Node ≥20.19，README 要求 22+） | MIT | web/package.json；README |
| OpenJDK 17 | https://github.com/openjdk/jdk | 运行时 | 编译与运行 | 构建链 | GPL-2.0 + Classpath 例外 | README；open-source-tracking |
| Gradle / AGP / Kotlin | https://github.com/gradle/gradle | 运行时 | 构建、组合构建、R8 | Android 构建 | Apache-2.0 | libs.versions.toml |
| Kotlin Coroutines / Serialization | https://github.com/Kotlin/kotlinx.coroutines | 直接依赖 | 协程调度与 JSON 编解码 | 原生应用 | Apache-2.0 | libs.versions.toml |
| Git / Gitea | https://github.com/git/git | 运行时 | 版本控制、自托管 CI/PR/Release | 工程链 | GPL-2.0 / MIT | open-source-tracking |

## 2. 代码 / 数据 / 模型级引用

| 公开项目 | 仓库地址 | 引用类型 | 引用部分 | 本项目位置/用途 | 许可证 | 依据 |
|---|---|---|---|---|---|---|
| str-agent（同族第一方上游） | https://github.com/Lanigelevent/str-agent | 代码·数据 | `com.stragent.core.*`（csv/dataset/brief/report/ai/ports/review/interaction）与 `com.stragent.agent.plugin.*`；组合构建消费上游核心与插件 | `android/build/upstream-pin-context-v4`；base `c839043…`（str-agent 1.4.2）+ 八枚 DataInsight 补丁，pin `2bbce2a…`；补丁重建后生产文件与 v3 最终内容逐字一致 | Apache-2.0 | android/settings.gradle；upstream-pin.json；prepare-context-pin.mjs；android/patches/str-agent-*.patch |
| AOSP Android SDK / Build Tools | https://android.googlesource.com/platform/build/ | 运行时 | `android.jar`、资源编译、APK 打包、adb | 构建与设备轮 | Apache-2.0 | open-source-tracking:181；build-apk.ps1 |
| Google ML Kit 文字识别（专有） | https://developers.google.com/ml-kit | 运行时 | text-recognition 16.0.1（捆绑模型） | 端侧 OCR（不计入开源表） | ML Kit 条款 | libs.versions.toml；open-source-tracking:188 |

冻结 Web 的传递闭包未逐项审计（tracking §9 自述）；完整 canonical 地址与历史记录见 `records/archive-2026-12-03-doc-restructure/07-tasks/open-source-tracking.md`。

## 3. 仅参考设计 / 接口（无代码引入）

- shudu（冻结 Web 前身）：仅作历史参考，代码未接入。
- Plutrol / AMOO（`com.stepos.ailauncher`）：仅参考版本口径与系统无障碍通道，代码未接入。
- MNN-LLM / ExecuTorch / llama.cpp：仅在“候选运行时”评估表中出现，未接入。

## 4. ⚠ 待确认

| 项 | 现状 | 核实方法 |
|---|---|---|
| str-agent 公开地址 | 本仓记录为内网 SSH，README 指向 GitHub `Lanigelevent/str-agent` | 确认公开仓与 pin commit 一致；必要时更新 upstream-pin |
| ML Kit 模型再分发 | 专有 SDK 捆绑模型随 APK | 查 ML Kit 条款；必要时改下载式 |
| 冻结 Web 传递依赖 | tracking §9 明示未逐项审计 | 以 `web/package-lock.json` 生成清单后补登 |
| 内部参考项目地址 | shudu/Plutrol/AMOO 无公开仓库 | 保持“仅参考”登记；如公开再补 URL |

## 5. 维护规则

- 引用范围：Gradle/npm 直接依赖、上游代码 vendor、构建链、专有 SDK、外部服务。
- 地址必须可点击；无法确认写 `⚠ 待确认` 并给核实方法，不得编造。
- 上游代码或依赖变更同批更新本表与 `upstream-pin.json`；本表与 [INDEX](INDEX.md) 同批登记。