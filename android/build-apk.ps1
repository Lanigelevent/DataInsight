# build-apk.ps1 —— 一键出包：随包资产就位 → gradle 打 APK → 落根目录 → 干净包审计
# 照搬 Plutrol mobile-src/app/build-apk.ps1 的形态（Plutrol 是 gradle → 落根 → 审计；
# DataInsight 多一步：先把插件声明与构建证据放进 assets）。
# 批 CU（2026-11-15）：app.zip / node.zip / payload-version.txt 三样退役，设备内不再有 Node
# 引擎，所以这里不再检查 runtime/node 在场，也不再分 ABI——一枚 APK 同时带 arm64-v8a 与
# x86_64 两份原生库（abiFilters），ABI 面由 audit-apk 对着声明核。
# EX-12 加的两道：① 全程占 assets 串行锁（两个出包入口共用 app/src/main/assets，并行出包会
# 互相覆盖）；② 构建前后各取一次输入指纹并对账——期间源码动过就判"本轮构建无效"，
# 因为随包的 build-info 记的是打包那一刻的树。审计通过后再落 sidecar（关联 APK 的 SHA-256）。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File build-apk.ps1
# 产物：..\DataInsight-<versionName>.apk（仓库根；产物不入库不入树）
#       android\artifacts\DataInsight-<versionName>.apk.build-info.json（sidecar 证据，同样不入库）
param()
$ErrorActionPreference = "Stop"
$Android = $PSScriptRoot
$Root = Split-Path -Parent $Android
$Toolchain = if ($env:ANDROID_TOOLCHAIN) { $env:ANDROID_TOOLCHAIN } else { Join-Path $HOME "toolchain" }
$Sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $Toolchain "android-sdk" }
# 上游 pin（2026-11-15，受跟踪配置 upstream-pin.json）：缺 pin / sha 不符 / 脏树 ⇒ 拒跑。
# 为什么必须：不带 pin 时 gradle 默认编对方活工作树，而指纹按 DI_STR_AGENT_DIR 记——
# 两侧口径分裂会产出"指纹说 pin、包里是活树"的包（本仓 2026-11-15 真踩过两次）。
$Pin = $env:DI_STR_AGENT_DIR
if (-not $Pin) { throw "未设置 DI_STR_AGENT_DIR（上游钉位）：拒绝出包——不带 pin 会编进对方活工作树且与指纹口径分裂" }
$PinSpec = Get-Content (Join-Path $Android "upstream-pin.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$PinHead = (& git -C $Pin rev-parse HEAD 2>$null)
if ($LASTEXITCODE -ne 0 -or $PinHead -ne $PinSpec.sha) { throw "上游 pin 身份不符：$Pin HEAD=$PinHead，配置要求 $($PinSpec.sha)——拒跑" }
$PinDirty = (& git -C $Pin status --porcelain 2>$null)
if ($PinDirty) { throw "上游 pin 工作树是脏的（$Pin）：拒跑——设备证据必须钉在提交过的那份上游上" }
Write-Host "[pin] 上游钉到 $Pin（HEAD=$PinHead，与 upstream-pin.json 一致、干净）"
if (-not $env:JAVA_HOME) { $env:JAVA_HOME = Join-Path $Toolchain "jdk-17" }
# 2026-12-25 P0：出包只打 release（非 debuggable、R8 优化真正生效），签名材料必须本机就位且 gitignored。
$ReleaseProps = Join-Path $Android "release-keystore.properties"
if (-not (Test-Path $ReleaseProps)) { throw "缺少 android\release-keystore.properties（发布签名配置，gitignored）——拒绝出包；配置方式见 docs/OPERATIONS.md" }
$ReleaseConfig = @{}
Get-Content $ReleaseProps -Encoding UTF8 | ForEach-Object { $i = $_.IndexOf('='); if ($i -gt 0) { $ReleaseConfig[$_.Substring(0, $i).Trim()] = $_.Substring($i + 1).Trim() } }
if (-not $ReleaseConfig.ContainsKey('storeFile') -or -not (Test-Path (Join-Path $Android $ReleaseConfig['storeFile']))) {
    throw "发布签名 keystore 不存在（release-keystore.properties 的 storeFile 读不到）——拒绝出包"
}
Write-Host "[release] 发布签名材料就位（keystore 路径仅本机，不入仓）"
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = $Sdk }
$Node = if ($env:NODE_EXE) { $env:NODE_EXE } else { (Get-Command node.exe -ErrorAction Stop).Source }
$Fingerprint = Join-Path $Android "build-fingerprint.mjs"
$SnapBefore = Join-Path $Android "build\snap-build-before.json"
$SnapAfter = Join-Path $Android "build\snap-build-after.json"
$Locked = $false

try {
    Write-Host "[1/6] 抢 assets 串行锁 + 保全上一轮证据 + 取构建前输入指纹（EX-12 第 3/8 步）..."
    # 锁由本脚本整程持有：--owner-pid 传 PowerShell 自己的 PID（$PID 是自动变量）。
    # 不传的话"acquire 的进程一退锁就被判陈旧回收"，互斥形同虚设（红②实测）。
    # DI_ASSETS_LOCK_OWNER 告诉 make-payload 父脚本已占锁，别重复占。
    $env:DI_ASSETS_LOCK_OWNER = "build-apk"
    & $Node $Fingerprint --lock acquire --owner build-apk --owner-pid $PID
    if ($LASTEXITCODE -ne 0) {
        throw "assets 串行锁没抢到——另一轮出包还在跑（等它跑完；确信它崩了才手动加 --force）"
    }
    $Locked = $true
    # 卡片第 8 步「出包前保存旧 XML/日志」：下面的 clean 会连上一轮的 C2 XML 一起删，
    # 同名 APK 与同名 sidecar 也会被这一轮覆盖——三处都在 gitignore 里，没人会提醒你旧证据没了。
    # 落在 android\build\evidence\（不参与指纹），所以放在取构建前快照之前之后都不影响判定。
    & $Node $Fingerprint --archive-previous
    if ($LASTEXITCODE -ne 0) { throw "上一轮证据保全失败（exit $LASTEXITCODE）：不许把旧 XML/证据洗掉再出包" }
    & $Node $Fingerprint --snapshot $SnapBefore
    if ($LASTEXITCODE -ne 0) { throw "构建前输入指纹取不出或不完整（exit $LASTEXITCODE）：本轮无法自证，禁止出包" }

    Write-Host "[2/6] 随包资产就位（插件声明 DataInsight.capability.json + 构建证据 build-info.json）..."
    & $Node (Join-Path $Android "make-payload.mjs")
    if ($LASTEXITCODE -ne 0) { throw "随包资产就位失败" }

    Write-Host "[3/6] gradle 打 release 包（Compose 原生 + R8/资源收缩真正生效；固定 clean，防增量资产残渣 D5-T-054）..."
    # -I：str-agent（组合构建）的输出改到本仓 android\build\str-agent\，不与对方工作树里并发的 gradle 抢同一个 build 目录（D3-D-062 补）。
    $Gradle = if ($env:GRADLE_BAT) { $env:GRADLE_BAT } else { Join-Path $Toolchain "gradle-9.8.1\bin\gradle.bat" }
    & $Gradle -p $Android "-PstrAgentDir=$Pin" -I "$Android\gradle\str-agent-out.init.gradle" clean assembleRelease --no-daemon -q
    if ($LASTEXITCODE -ne 0) { throw "gradle 构建失败" }

    Write-Host "[4/6] 取构建后输入指纹并与构建前对账（不一致 ⇒ 本轮构建无效）..."
    & $Node $Fingerprint --snapshot $SnapAfter
    if ($LASTEXITCODE -ne 0) { throw "构建后输入指纹取不出或不完整（exit $LASTEXITCODE）：本轮构建证据不成立" }
    & $Node $Fingerprint --compare $SnapBefore $SnapAfter
    if ($LASTEXITCODE -ne 0) {
        throw "构建期间输入变了——这个 APK 不能算当前源码的产物（重跑整轮出包，别只补打包）"
    }

    Write-Host "[5/6] 落根目录（产物不入库不入树）..."
    $Apk = Join-Path $Android "app\build\outputs\apk\release\app-release.apk"
    $Badging = & (Join-Path $Sdk "build-tools\34.0.0\aapt.exe") dump badging $Apk | Select-String "package:"
    if ($Badging -notmatch "versionName='([^']+)'") { throw "读不到 versionName" }
    $Version = $Matches[1]
    $Dest = Join-Path $Root "DataInsight-$Version.apk"
    Copy-Item $Apk $Dest -Force

    Write-Host "[6/6] 干净包审计（必带资产 / 禁止材料 / 构建证据与包内字节对账）+ sidecar 证据..."
    & $Node (Join-Path $Android "audit-apk.mjs") $Dest
    if ($LASTEXITCODE -ne 0) {
        throw "干净包审计未通过——产物缺必带资产、夹带禁止材料、构建证据与包内字节对不上，或原生库 ABI 面与声明不符，禁止分发"
    }
    # sidecar 只在审计通过之后写：给一个不合格的包留证据，等于把谎写得更像真的。
    & $Node $Fingerprint --write-build-info --sidecar $Dest
    if ($LASTEXITCODE -ne 0) { throw "sidecar 证据落盘失败（exit $LASTEXITCODE）：产物没有可核对的身份，禁止分发" }
    Write-Host "[provenance] 生成 SBOM 与 SLSA 来源证明..."
    & $Node (Join-Path $Android "supply-chain-audit.mjs")
    if ($LASTEXITCODE -ne 0) { throw "供应链审计/SBOM 生成失败（exit $LASTEXITCODE）：禁止分发" }
    $ProvKey = $env:DI_PROVENANCE_KEY
    if (-not $ProvKey) {
        $DefaultProvKey = Join-Path $HOME ".workbuddy\secrets\datainsight-provenance-ed25519.pem"
        if (Test-Path $DefaultProvKey) {
            $ProvKey = $DefaultProvKey
            Write-Host "[provenance] 使用本机默认签名密钥（$DefaultProvKey）"
        }
    }
    $ProvArgs = @((Join-Path $Android "slsa-provenance.mjs"), $Dest)
    if ($ProvKey) { $ProvArgs += @("--sign-key", $ProvKey) }
    & $Node @ProvArgs
    if ($LASTEXITCODE -ne 0) { throw "SLSA 来源证明生成失败（exit $LASTEXITCODE）：禁止分发" }
    Write-Host "完成：$Dest"
    Write-Host "证据：android\artifacts\$(Split-Path -Leaf $Dest).build-info.json"
} finally {
    if ($Locked) {
        & $Node $Fingerprint --lock release --owner build-apk
        if ($LASTEXITCODE -ne 0) {
            Write-Warning "assets 锁没释放（不是本轮占的？）：看一眼 android\build\assets.lock\owner.json"
        }
    }
}
