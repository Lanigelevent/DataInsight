# 模拟器复刻（D3-D-037）

把用户手机（StepX PZ261A）上**影响回归判据的那一层**复刻到电脑上，用来替代日常真机回归。真机仍然是生产口径，模拟器只替代"每天插着手机跑 17 步"这件事。

**最近一次已留档模拟器实绩（2026-12-25）**：`node android/emulator/run-check.mjs --serial emulator-5554 --build` → 日志 `runs/device-check-2026-12-25T15-18-47-455Z.log`，**127 / 132 通过、实跑 127 · 未跑 5 · 产品红 0**（未跑为真机清场三格、真机 prefs 许可、AMOO 桥接未授权；脚本因未跑项不计通过而退 1）。详见 `records/emulator-regression-2026-12-25.md`。

**历史实绩（2026-12-05，本轮审查优化前）**：`node android/emulator/run-check.mjs` → 日志 `runs/device-check-2026-12-05T10-03-31-451Z.log`，**126 / 135 通过、0 失败、9 条按授权与平台条件未跑**（脚本因未跑项不计通过而退 1）。更早的 104 / 107 与 100 / 100 都是当时判据集下的历史快照。

**这两个数字都是历史快照，不是现行口径**：判据集会随卡片增补涨（台账现取：`node android/judgment-registry.mjs --validate`），所以**别在本文件抄"当前多少条"**——要现在的数就看那一轮日志末行 `== 汇总：X / Y ==`，跨轮比数之前先确认两侧分母是同一版判据集（D5-T-099 一类坑就是这么来的）。更早的 `72 / 72`（2026-10-27，`runs/device-check-2026-10-27T07-02-21-575Z.log`）同理是当时那一版的数。

**〔2026-12-05 已上机复证〕** 身份闸、专用 AVD 登记、只删本轮造的、模型不许可就停等隔离行为已在 `PZ261A-API36` 实跑；真模型与 AMOO 桥接仍按当轮授权条件单独记账，不用模拟器结果冒充。

## 一条命令

```cmd
node android/emulator/run-check.mjs
```

它会依次：核验目标身份（`--serial` ↔ `adb emu avd name` ↔ `dedicated-avds.json` 三方对齐，不过就退出 2）→ 复用/启动 AVD → 安装 `android/artifacts/DataInsight-<version>-emu.apk` → 把 `fixtures/phone-data/` 的 4 份**合成**样本推进应用私有目录（仅限登记过的专用机，并记下推前清单）→ 跑 `device-check.mjs --emulator` 全 17 步 → `finally` 只删本轮推出来、推前不在场的那几个文件。输出同时留一份日志到 `runs/`。

分步执行（调试时用）：

```cmd
node android/emulator/build-emu.mjs        :: 出带独立 sidecar 的 -emu 包（固定 clean；与交付包同输入口径）
node android/emulator/launch-emulator.mjs  :: 启动/复用 PZ261A-API36（无窗口；--window 可看界面）
node android/emulator/run-check.mjs        :: 装包 + 复刻数据 + 跑回归（--build 先重出包）
node android/emulator/first-run-check.mjs  :: 清应用数据后走真正的新用户首启流程（仅专用 AVD；可选 --apk 安装新包）
```

### 首启体验回归（`first-run-check.mjs`）

常规 `run-check.mjs` 不清应用数据，应用已过引导时 `device-check` 的 `D-120` 会按“本轮未覆盖”记账而不是假绿。要验证真正的新用户首启路径，在**登记过的专用模拟器**上运行：

```cmd
node android/emulator/first-run-check.mjs --serial emulator-5554 --apk android/artifacts/DataInsight-<version>-emu.apk
```

脚本只接受 `emulator-<端口>`、`ro.kernel.qemu=1` 且 AVD 名在 `dedicated-avds.json` 的设备，会执行 `pm clear zcx.datainsight` 后检查：跳过引导 → 概览主按钮进入分析 → 底部「概览」返回；设置首屏可见模型入口且不暴露密码学参数；引导页点样例自动进入报告、执行体标注如实；返回列表后样例统计与格式一致（`表格 1 张 · CSV`）；空态一键样例到报告。日志落在 `runs/first-run-check-*.log`，结束会再次清理测试数据。真机永远拒绝。返回列表后若首屏看不到统计卡（小屏 + 200% 字体），脚本会先滚动再读「表格张数」，不把折叠线以下当数据缺陷。

跨 API / 大字体验证：`DI-API34`（Android 14 / API34，aosp_atd，1080×2400@420，端口 5558）已正式登记在 `dedicated-avds.json`（2026-12-30，D-5）。它按自身配置直接启动（不要用 `launch-emulator.mjs`，该启动器按 PZ261A 手机口径改配置）：

```cmd
node android/emulator/first-run-check.mjs --serial emulator-5558 --apk android/artifacts/DataInsight-<version>-emu.apk
:: 200% 字体档
adb -s emulator-5558 shell settings put system font_scale 2.0
node android/emulator/first-run-check.mjs --serial emulator-5558 --apk android/artifacts/DataInsight-<version>-emu.apk
adb -s emulator-5558 shell settings put system font_scale 1.0
```

若临时新增未登记的 AVD，仍可用 `DI_FIRST_RUN_REGISTRY` 指向临时登记簿；正式回归不再需要该环境变量。

完整 AVD 创建/启动命令见 `docs/TESTING.md` §4「跨 API / 200% 字体首启」。

前置：本机 Android SDK（`ANDROID_HOME`，缺省 `$HOME/toolchain/android-sdk`）、JDK 17、Gradle 9.8.1；工具链根可用 `ANDROID_TOOLCHAIN` 覆盖，Gradle 可用 `GRADLE_BAT` 覆盖。出包与回归还必须设置 `DI_STR_AGENT_DIR` 指向 `upstream-pin.json` 声明的干净副本。

## 复刻了什么

| 口径 | 真机 StepX PZ261A | 模拟器 PZ261A-API36 |
|---|---|---|
| 系统 | Android 16 / API 36 | Android 16 / API 36（google_apis） |
| 屏幕 | 1200×2670 @ 520dpi，挖孔 | 1200×2670 @ 520dpi（AVD 配置 + `wm size/density`） |
| 深色 / 语言 / 时区 | 深色、zh-CN、Asia/Shanghai | 同（`cmd uimode night yes` + settings） |
| 动画 / 息屏 | 1.0 / 600000ms | 同 |
| 内存 / 数据盘 | ~15.6GB / 213GB | 4GB / 16GB（回归够用；不是容量复刻） |
| 应用 | `zcx.datainsight` 1.2.1 (versionCode 4) | 同一份源码出的 `-emu.apk` |
| 能力面 | 以 `/search` 与 core 声明现读为准 | 同 |
| 数据集 | 4 份（手机实况） | 同形但换成 `fixtures/phone-data/` 的**合成样本**（假门店/假月份，推进私有目录；只在登记过的专用机上做） |
| 交互口径 | 无锁屏、屏幕常亮、系统栏深色 | 同（`locksettings set-disabled` + `svc power stayon`） |

**为什么还要单独出一枚 `-emu.apk`（批 CU 2026-11-15 改口径）**：原来的理由是"生产包的 payload 是
arm64 Termux Node，x86_64 模拟器的转译层不认 `LD_LIBRARY_PATH`（实测 `libz.so.1 not found`），
所以要换一份 x86_64 闭包"。**设备内 Node 引擎与 `node.zip` 已整体退役**，assets 里只剩插件声明与
构建证据，与 ABI 无关；一枚 APK 本来就同时带 `arm64-v8a` 与 `x86_64` 两份原生库
（`app/build.gradle` 的 `abiFilters`，由 `audit-apk` 对着包内 `lib/` 逐字核）。
所以**换 ABI、构建完恢复 arm64、单独留档 emu 标记这三件事都没有了**。
`build-emu.mjs` 仍在，理由只剩一条：模拟器台架要一份**自己那条链出的、带自己 sidecar 的**产物落在
`artifacts/` 下，与仓库根那枚交付包分开记账。两条链的输入口径完全相同。

## 不能复刻的（如实写，不装作一样）

- **ABI / SoC**：真机 arm64-v8a，模拟器 x86_64。**批 CU 之后同一枚 APK 两台都装得下**（带两份原生库），
  但 SoC 行为、指令集相关的性能与厂商实现仍不复刻；`device-check` 的 abilist 前置守卫仍按台架分级
  （真机轮要 arm64-v8a、模拟器轮要 x86_64），那一格量的是**设备**不是包。
- **刷新率**：真机默认 120Hz，模拟器 60Hz（`hw.lcd.vsync=60`）。滚动/动画的体感不能拿来评价。
- **GPU / 相机 / 传感器 / 基带 / 厂商 ROM**：模拟器是软件 GPU（swiftshader），无相机/传感器/基带；OEM 的调度、杀后台、Doze 细节也不在。
- **触摸延迟与误触**：adb `input` 是注入事件，不经过真实触控采样。
- 因此：**模拟器替代"回归覆盖"，不替代"生产 ABI 与 OEM 行为"**。上架/分发前的最后一轮仍要在真机上跑。

## 安全边界

`device-check.mjs` 的默认模式仍**只允许**用户那一台手机（`YOUR_DEVICE_HOST:5555`）。模拟器必须显式 `--emulator`，且脚本会自证 `ro.kernel.qemu=1`、序列号必须是 `emulator-<端口>`；两条不满足直接退出 2。**不要**为了省事把默认序列号改成 `emulator-5554`。

EX-01（2026-10-28）把这条边界从"记得住"变成"判据挡住"，判据全部住在 `android/device-guard.mjs` 里（零副作用，不 import `child_process`/`fs`/`net`/`process.env`，所以能被离线正反两试）：

- **许可只有一个来源**：`dedicated-avds.json` 里登记的 AVD 名。文件读不到 ⇒ 空名单 ⇒ 谁都不许清场、不许推样本。想加一台就改这个文件，别在命令行上找捷径。
- **动手前先过身份闸**：`launch-emulator.mjs` 在 `ensureAvd()`（第一处写 `config.ini`）之前问闸；`run-check.mjs` 在装机/推数据之前核 `--serial`、`adb emu avd name`、端口、登记簿四者是否同一台。不合格 ⇒ 退出 2，**零配置写入、零设备写入**。
- **读不到 ≠ 空**：数据集清单的 transport / HTTP / 坏 JSON / `ok:false` / 形状不符 / 半份（`limit=50` 只回 50 而 `total=58`）各有独立失败码，只有协议完整的 `total=0` 才叫"本来为空"。
- **只删本轮造的**：清理归属用"导入前清单"做集合差；内容寻址命中原有编号 ⇒ 不算自己创建。删除后重读做集合比对，误删与漏删分开报，计数相等不算绿。
- **模型不许可就停**：引擎 `/studio/status` 显示 Studio 已开启而本轮没给 `--allow-model` ⇒ 在第 ⑨ 步之前整轮停手。**不去翻用户的开关、不注销既有登录态**（那是改用户的数据）。
- **自动归档会长期增长**：`ReportArchive.remember` 不裁剪历史，只在达到 `WarningThreshold = 20` 时提醒；清理由用户显式执行。回归仍要在产报告前读 prefs 数条数：读不出 = 未知 = 不等于没满 ⇒ 该组按未覆盖记账。

`phone-profile/` 是从手机拉的设备档案（`getprop`、`dumpsys`、应用私有目录 tar），含设备标识与个人数据，**不入库**（见 `android/.gitignore`）。`fixtures/phone-data/` 只放回归用的 4 份样例表格（"真机冒烟""归因上机3"等），不含个人内容。

## 已知坑（本轮实际踩过）

- **`--emulator` 与真机守卫**：模拟器模式不是"放宽守卫"，而是"另一条守卫"（见上）。默认路径不变。
- **Gradle 增量 assets 会留孤儿**：换 assets 不 clean，APK 尾部会留着旧包数据（当年实测 39.9MB 胀到 80MB）。`build-emu.mjs` 固定 `clean assembleDebug`，`audit-apk` 的落位空隙判据仍在兜这一族。
- **版本凭据只认 sidecar**（批 CU 改口径）：`payload-version.txt` 与 `expected-payload-version.txt` 都已退役，`--expect-marker` 旗标一并摘除。"这枚包出自当前源码吗"由 `build-fingerprint` 的 `packageVerdictOf` 回答（D-119），身份只认 APK 的 SHA-256。
- **历史坑留档：ARM 转译不认 `LD_LIBRARY_PATH`**——当年在 x86_64 模拟器上跑 arm64 payload 会报 `CANNOT LINK EXECUTABLE ... "libz.so.1" not found`。设备内 Node 退役后这一形不再成立，留在这里是为了解释 `build-emu.mjs` 为什么曾经那么复杂。
- **追问按钮会被输入法盖住**：界面在 `adjustResize` 下键盘一弹，追问卡只剩输入框可见，按钮在屏外；回归脚本在点按钮前先确认键盘已收（`mInputShown=false`），否则点在键盘上（D5-T-048）。

## 产物与留档

| 路径 | 内容 | 入库 |
|---|---|---|
| `android/artifacts/DataInsight-<ver>-emu.apk` | 模拟器回归包（与交付包同输入口径） | 否（`artifacts/` 已忽略） |
| `android/artifacts/DataInsight-<ver>-emu.apk.build-info.json` | 这一枚的 sidecar 证据（含 APK SHA-256） | 否 |
| `android/emulator/fixtures/phone-data/` | 手机 4 份样例数据 | 是 |
| `android/emulator/runs/` | 回归与模拟器启动日志 | 否 |
| `android/emulator/phone-profile/` | 手机档案（getprop/dumpsys/应用目录） | 否 |
| `android/emulator/termux-x86_64/`、`android/deb-cache-x86_64/`、`android/deb-extract-x86_64/` | **历史遗留**：Termux 索引与 deb 缓存。批 CU 后不再被任何链读取（`fetch-runtime.mjs` 已退役），留在盘上作可回收归档 | 否 |
