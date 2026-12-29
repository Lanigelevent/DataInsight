#!/usr/bin/env node
/* =============================================================================
 * android/device-check.mjs —— 真机端到端回归（D3-D-032）
 *
 * 照搬 Plutrol desktop/runtime/real-device-full-test.mjs 的形态：每项独立进程、
 * 独立超时，单项失败不中断整体，最后给一张通过/失败汇总表。
 * 但判据是 DataInsight 自己的：**这个 APK 用进程内 Kotlin/str-agent core**，
 * 所以要验的是"装上去 → 本机能力目录能查 → 数据集能读 → 界面在屏上"。
 *
 * 十七步里有四步是**用手指点的**（[11] 能力/数据集页、[12] 智能体全流程、[14] 设置页诊断、
 * [15] 图片 OCR 端到端——那一步连系统文件选择器都是点出来的）：
 * HTTP 打得通不等于用户点得动——报告跑完却没滚进视野这种缺陷，只有点一遍才抓得到。
 *
 * 用法：
 *   真机：node android/device-check.mjs --serial YOUR_DEVICE_SERIAL [--apk <路径>] [--shots <目录>]
 *   模拟器：node android/device-check.mjs --emulator --serial emulator-5554 \
 *             --apk android/artifacts/DataInsight-1.2.1-emu.apk \
 *             [--shots <目录>]
 * 纪律（照搬 Plutrol 铁律）：
 *   ① 只碰 --serial 给的那台设备（默认写死 StepX PZ261A 的 **USB 硬件序列号** YOUR_DEVICE_SERIAL）；
 *   ② 默认不用模拟器（铁律 #11 仍在）——只有显式 --emulator 才放行
 *      emulator-*，且必须 ro.kernel.qemu=1；真机默认路径一个字节也不放宽（D3-D-037）；
 *   ③ 每项独立超时，单项失败不中断整体，最后汇总。
 * ============================================================================= */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
/* 解留证截图的 PNG（批 AB 的全黑帧检测）：zlib 是 node 自带的，不引第三方依赖。 */
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  parseInventory, planCleanup, verifyRemoval, resolveTarget, preflight,
  /* 批 CT-0a-D：权威换面之后"本机有几份"只准问私有目录 ⇒ 清单读数是 `parseSandboxListing`。
   * `parseInventory` 仍在名单里，但它现在只服务**引擎接口的协议对照**（D7 CT-0a-D 完成判据 ③），
   * 不再当产品清单的出处。 */
  parseSandboxListing,
  assertModelIsolation, reconcileModelObservation, foldRedsByLateFreeze,
  bindCardButton, selectFixtureCard, stateSafety, verifyBackup, parseHistoryCount,
  parseLatestArchivedReport, parseArchivedReportJson, judgeArchivedReportPurity, brief,
  markdownPreviewSnippet, judgeMarkdownPreview,
  judgeDestructivePreview, judgeRowDeleteConfirm,
  setDiff, judgeCleanupScope,
  judgePresence, coverList, sameFramePair, sourceDisposition, realDeviceAdmission, judgeVerifyReceipt,
  /* 批 BP（2026-11-06 的通道配置面）：名单解析要认「地址前缀格」——无线调试的序列号带的是会变的端口。 */
  resolveListedDevice,
  realWipeAdmission, judgeBackupReceipt, judgeRestoreByteEqual, pickWipeAllowance,
  judgeScreenshotProof, judgeWake,
  judgeCaptureAttribution,
  judgeCaptureBooking,
  judgeRedSourceDeclaration,
  judgeLedgerWindow,
  judgeFocusOwnership,
  judgeFocusCoverage,
  judgeNavTapLanding,
  judgeTapTargetProfile,
  judgeNavFrameEffect,
  /* T-TAP-EFFECT-COMMON-1：同节拍前后对帧——"这一下有没有改变界面树"（形状，不归因）。 */
  judgeTapEffectPair,
  /* 批 BI（D5-T-330）：APK 新鲜度粗筛的输入面从纯层取（测试源码不进包，与 GROUPS 同源）。 */
  filterApkFreshnessInputs,
  /* 批 BF（UI 走查 P0-① / 清单 B-3）：动作按钮的可点框不许被别的可点框整框包住。 */
  judgeClickableNesting,
  parseFrameNodes,
  FrameStabilityTracker, captureStableRef, relocateStaleRef,
  /* 属性取法只有一处（批 BF 的两种引号口径）：本文件的 `attr()` 委托它，不再自带一份只认双引号的读法。 */
  readFrameAttr,
  judgeDeviceWriteBackup,
  judgeDeviceWriteRestore,
  judgeModelCountReconciliation,
  judgeModelHeaderScope,
  judgeAbsence,
  judgeFollowupSameSource,
  chartCaptionOf,
  countFollowupEvidenceMarks,
  judgeFollowupArrival, judgeFollowupPurity,
  evidenceBelowQuestionOf,
  stageProgressOf,
  judgeInProcessRunReady,
  parseSelectedAccess,
  /* 批 AP：跨 App 面板（SAF / DocumentsUI）的归因层与取标器——接线那一天交出的只是读数，
   * "这一帧没找到该算谁"由纯层定（批 AF 立的那一层从今天起才有调用点）。 */
  judgeExternalPanelStep, mapPanelStepCause, pickPanelTarget,
  inputSafety, judgeTypedReadback, normalizeForTyping,
} from './device-guard.mjs';
/* 测试不许出声（2026-11-01 硬约束）：置静计划与还原核对是纯计算，住在 audio-guard.mjs，
 * 这样它能被离线闸门拿固定输入正反两试，不必等一次设备轮。 */
import { AUDIO_KEYS, parseReadings, planSilence, verifyRestore } from './audio-guard.mjs';
/* 判据的稳定 ID 台账（EX-11 第 1 步）。台账不住在本文件里：验台账的尺子要站在被验对象之外
 * （M3-C-023），而且 ci-probe 的变异自证得能在**不上设备**的情况下改台账就把它打红。 */
import {
  entryForTitle, reconcile, formatReconcile, validateLedger, extractJudgmentTitles,
} from './judgment-registry.mjs';
/* 界面文案锚点表（EX-11 第 2 步）：脚本里不另抄产品文案，改名只动一张表。 */
import { anchorText, anchorChunks, anchorRegex, failureAnchors } from './ui-anchors.mjs';
/* 构建来源对账（EX-12 第 6 步）：证据取法、五态判定、当前树指纹一律用 build-fingerprint 的
 * 权威实现，本文件不另写一套——两处各判各的话，「来源一致」就有了两个定义（C-036）。 */
import { evidenceForApk, fingerprint, packageVerdictOf } from './build-fingerprint.mjs';

const ANDROID_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(ANDROID_DIR, '..');
const TOOLCHAIN = process.env.ANDROID_TOOLCHAIN ?? path.join(os.homedir(), 'toolchain');
const SDK = process.env.ANDROID_HOME ?? path.join(TOOLCHAIN, 'android-sdk');
const ADB = process.env.ADB ?? path.join(SDK, 'platform-tools', 'adb.exe');
const PACKAGE = 'zcx.datainsight';
const SESSION_MAX = 50;
const SESSION_RESERVE = 3;
const EXPORT_MAX = 10;
const ACTIVITY = `${PACKAGE}/.MainActivity`;
/* 允许做真机回归的机器：**具名白名单**，不是"任意序列号都收"。每一格都写清是哪台、
 * 什么时候、按谁的授权进来的——这张表本身就是"换机器先问过用户"那条规矩的落地凭据。
 * 名单外一律退出码 2（不改判据、不降级、不"先跑跑看"）。
 * 注意这张表**只放开"可以在这台机器上跑回归"**，不放开破坏性动作：清数据集与回写 prefs
 * 的许可另由 `dedicated-avds.json` + 设备自证的 AVD 名决定，真机结构上进不了那张表。 */
const REAL_DEVICES = {
  /* 每一格都是 `{model, note}`：**序列号必须配设备自证的型号**（`realDeviceAdmission`）。
   * 只认序列号不够——`YOUR_DEVICE_HOST:5555` 是网络地址，不是设备身份。 */
  'YOUR_DEVICE_HOST:5555': { model: 'PZ261A', note: 'StepX PZ261A（无线 adb，历轮真机回归在用）' },
  /* 2026-11-26 第五轮：同一台手机走 LAN 无线调试（YOUR_DEVICE_HOST），端口每次重开都会变
   * ⇒ 与 tailnet 那一格同法，用地址前缀放行；型号仍要求设备自证。串号本体会随端口变，
   * 清场许可要一格对应本轮串号的记录（见 real-wipe-allowance.json）。 */
  'YOUR_DEVICE_HOST:': { model: 'PZ261A', note: 'StepX PZ261A（LAN 无线调试，YOUR_DEVICE_HOST）· 2026-11-26 用户授权第五轮 · 端口是会话产物' },
  YOUR_DEVICE_SERIAL: {
    model: 'PZ261A',
    note: 'StepX PZ261A（**USB 通道**，硬件序列号 YOUR_DEVICE_SERIAL）· 2026-11-01 用户原话'
      + '「真机已经上线」后按"同一台物理机换了通道"具名进来 · 与上一格是同一型号同一台机器，'
      + '换的只是 adb 走的传输',
  },
  /* **地址前缀格**（键以 `:` 结尾 ⇒ 这个地址、任意端口）。来历：2026-11-06 用户原话
   * 「直接走手机安装 tailscale 的连接路线并且授权你帮我直接配置好电脑端」——手机自己加入 tailnet
   * 后走「无线调试」，序列号形如 `100.120.205.126:<端口>`，而**端口每次重开无线调试都会换**。
   * 身份＝tailnet 节点地址（`tailscale status` 现读：pz261a / android）+ 设备自证型号 PZ261A；
   * 端口不在身份里，所以它进不了这一格的名字。解析在 `device-guard.resolveListedDevice`。 */
  '100.120.205.126:': {
    model: 'PZ261A',
    note: 'StepX PZ261A（**tailnet 无线调试通道**，地址 100.120.205.126）· 2026-11-06 用户选定'
      + '「手机自己上 tailnet」那条路并授权配置电脑端后具名进来 · 端口是会话产物、每次重开都会变，'
      + '所以这一格按地址前缀放行；型号仍要求设备自证',
  },
  HRBDFUN: {
    model: 'bd10square',
    note: '台架真机 bd10square（USB）· 2026-11-01 用户原话「授权真机窗口」后加入 · ' +
      '但实测是 **32 位系统**（zygote32 / abilist armeabi-v7a）⇒ 跑不动 arm64 包，见下方 ABI 前置',
  },
};
/* P4.1（D15 第 2 条）：缺省目标改成 **USB 硬件序列号**——网络地址不是设备身份。
 * 名单里仍由 `realDeviceAdmission` 要求设备自证型号 PZ261A；无线那两格是历史通道，同样过型号自证。 */
const ALLOWED_SERIAL = 'YOUR_DEVICE_SERIAL';

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const emulatorMode = process.argv.includes('--emulator');
const serial = arg('--serial', ALLOWED_SERIAL);
const apk = path.resolve(arg('--apk', path.join(ANDROID_DIR, 'app/build/outputs/apk/debug/app-debug.apk')));
/* 本轮台架要求这台设备是哪一类（批 CU 之后**不再是"包的 ABI"**）：一枚 APK 同时带
 * arm64-v8a 与 x86_64 两份原生库，包侧的 ABI 面由 audit-apk 对着 abiFilters 声明核。
 * 这里留的是**设备分级**：模拟器轮必须落在 x86_64 台架上，真机轮必须落在 arm64 真机上。
 * 不给命令行留口子：由 --emulator 决定，多一个可自说的参数就多一条能把自己判绿的路。 */
const wantedAbi = emulatorMode ? 'x86_64' : 'arm64-v8a';
const shotsDir = path.resolve(arg('--shots', path.join(ANDROID_DIR, 'artifacts')));
/* 三条许可（D12 EX-01）：动手之前先问"谁批的"，且每条都只买到它自己那件事。
 *   --allow-wipe      允许把本机数据集清空（只为跑空态动线）；**还要**目标是登记过的专用模拟器
 *   --allow-wipe-real 允许在**真机**上清空数据集（批 X / T-REALWIPE-1）；这一条自己不算许可，
 *                     它只是"本轮要问真机那一套闸"的意图——真正说话的是
 *                     android/real-wipe-allowance.json 那一格（型号自证 + 未过期 + 范围）
 *                     与清场前的全量备份回执，五件缺一件就零删除
 *   --allow-model     允许这一轮真的打模型（报告/追问走 Studio 真身）；不给就不许产报告
 *   --allow-amoo      允许这一轮读 AMOO 桥接的现场身份（D-064 租约 provider 现读）；
 *                     不给就不许读任何租约、不改任何设置（CY 前置②）
 *   --dedicated-avd   声明这台模拟器是专用测试机；名字必须在 dedicated-avds.json 里，
 *                     不是命令行上一句自说自话——自证走 adb，声明只做意图表达
 * 少任何一条，对应的判据按**未覆盖**记账（skipGroup），绝不"顺手放宽一档"。 */
const allowWipe = process.argv.includes('--allow-wipe');
const allowModel = process.argv.includes('--allow-model');
/* 5.3 / CY：AMOO 桥接的现场身份（D-064 租约 provider）是**只读**的，但"读不读"仍要一轮一授权：
 * 没给这条 ⇒ 那一格报 BLOCKED：没旗标，且不产生任何设备侧动作（不读租约、不改设置）。 */
const allowAmoo = process.argv.includes('--allow-amoo');
/* 5.3 / CY：启动探针的行只在进程创建时落一次；到收场时 logcat 环早把它轮掉了
 * （2026-12-05：30 分钟轮后 1 MiB 环已满，`logcat -d -s DataInsight` 读回为空）。
 * 第 ③ 步启动后立刻采、缓存给收场那格用；旗标给了才采（CY ②：没旗标零设备动作）。 */
let amooLeaseLineEarly = '';
const declaredAvd = arg('--dedicated-avd', '');
const DEDICATED_REGISTRY = path.join(ANDROID_DIR, 'emulator/dedicated-avds.json');
/* 批 X（T-REALWIPE-1）：真机上的全量清场是一条**独立的**许可，不借 `--allow-wipe` 那一条。
 * 分开写有两个理由：① 那条绑在登记的专用 AVD 上，把真机塞进同一条闸等于让一次授权当两次花；
 * ② 真机这一条要问的五件（在表 / 型号自证 / 到期 / 范围 / 备份齐）比模拟器那条多，
 *   混在一个开关里，产物上就分不出"这台是被哪套规矩放行的"。
 * 开关只是**意图**；真正说话的是 `real-wipe-allowance.json` 那一格与备份回执。 */
const allowWipeReal = process.argv.includes('--allow-wipe-real');
const REAL_WIPE_ALLOWANCE = path.join(ANDROID_DIR, 'real-wipe-allowance.json');

/** 真机清场许可表。读不到 / 形状不对 ⇒ 空表，等价于"谁都别想"（与登记簿同一口径）。 */
function readRealWipeAllowance() {
  try {
    const raw = JSON.parse(fs.readFileSync(REAL_WIPE_ALLOWANCE, 'utf8'));
    return {
      note: String(raw.note ?? ''),
      entries: Array.isArray(raw.entries) ? raw.entries : [],
    };
  } catch {
    return { note: '', entries: [] };
  }
}

/** 专用测试机登记簿（AVD 名清单）。读不到就交空表——空表意味着"谁都别想 wipe"。 */
function readDedicatedAvds() {
  try {
    const list = JSON.parse(fs.readFileSync(DEDICATED_REGISTRY, 'utf8'));
    return {
      avds: Array.isArray(list.avds) ? list.avds.filter((x) => typeof x === 'string' && x) : [],
      note: typeof list.note === 'string' ? list.note : '',
    };
  } catch {
    return { avds: [], note: `登记簿读不出（${path.relative(ROOT, DEDICATED_REGISTRY)} 不在场或不是 JSON）：本轮没有任何机器被登记为专用` };
  }
}

/* 留痕：整份回归自动落到 artifacts/（文件名用 UTC 时间戳，与模拟器 run-check 同形）。
 * 证据不靠人肉 `| tee`——2026-10-27 真机取证时才发现日志没落盘，只能再跑一遍。 */
const transcript = [];
const echoOut = console.log.bind(console);
const echoErr = console.error.bind(console);
console.log = (...a) => {
  transcript.push(a.map(String).join(' '));
  echoOut(...a);
};
console.error = (...a) => {
  transcript.push(a.map(String).join(' '));
  echoErr(...a);
};
const logStamp = new Date().toISOString().replace(/[:.]/g, '-');
process.on('exit', () => {
  try {
    fs.mkdirSync(shotsDir, { recursive: true });
    fs.writeFileSync(path.join(shotsDir, `device-check-${logStamp}.log`), transcript.join('\n') + '\n');
  } catch {
    /* 日志落盘失败不改判据结论；标准输出已经给过了 */
  }
});

/* ------------------------------ 断言台账 ------------------------------ */
const results = [];

/* 台账自检（EX-11 第 1 步的"不能只数 record()"）：本文件每个 record 标题、每条 skipGroup 名单，
 * 都必须追得到一个稳定 ID，台账里登记的每一条也必须真有调用点。对不上就**不开跑**——
 * 跑到一半才发现账本坏了，那一轮的通过/失败已经无从解释。 */
const ledgerBad = validateLedger(extractJudgmentTitles(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8')));
if (ledgerBad.length) {
  console.log(`== 判据台账自检：${ledgerBad.length} 处对不上，本轮不开跑 ==`);
  for (const b of ledgerBad) console.log(`  [FAIL] ${b}`);
  process.exit(1);
}

function record(name, ok, note, opts = {}) {
  /* 批 BB（**D5-T-307**）：两态进账道也要过"红之前先分辨谁在前台"——但只过**已登记为界面帧**的那些标题。
   * 立案的现场是真机第十七轮（作废件）：同一时刻焦点已经读出 `前台不是本应用（com.wanderingwhale.app）`，
   * `D-051` 这类"点没点上"的红照样落进台账——因为折叠只写在 `evidence()` 那一支里。
   * 协议 / 引擎侧 / adb 读数的红跟前台无关，所以**不登记就不折**：折它们就是替产品开脱。
   * `evidence()` 自己已经折过一次，用 `focusFolded` 免掉第二次 dumpsys。 */
  if (ok === false && !opts.focusFolded && frameEvidenceTitles.has(name)) {
    const fold = foldRedByFocus(name, note ?? '');
    if (fold.folded) return;
    note = fold.note;
  }
  const entry = entryForTitle(name);
  const known = Boolean(entry);
  const verdict = known ? ok : false;
  results.push({
    name,
    id: entry?.id ?? null,
    ok: verdict,
    note: known ? (note ?? '') : `台账外判据，先登记 ID 再让它计分${note ? '（原备注：' + note + '）' : ''}`,
  });
  console.log(`  ${verdict ? '[ok]' : '[FAIL]'} ${entry ? entry.id + ' ' : ''}${name}${(verdict ? note : '') ? '  —— ' + note : ''}`);
}

/** 一组"因为前一步没到所以无处可跑"的判据。
 *  它们不进 `results`，所以汇总的分母会**悄悄变小**：2026-10-27 真机那轮
 *  `== 汇总：60 / 68 ==` 看起来只坏了 8 条，其实还有 10 条根本没跑
 *  （模型后端页 5 条 + 提示词 1 条 + 追问 4 条），全部级联自同一个超时缺陷。
 *  分母会自己缩水的闸门，等于把一次故障读轻一档——所以这里显式记一笔。
 *
 *  传的是**判据名清单**而不是一个数字：名字要在台账里查得到 ID（台账自检那一关会验），汇总时
 *  拿 ID 和真跑过的判据对账。写死数字的话，块里增减一条判据，这个数就悄悄失真了
 *  （正是我们要抓的那种失真）；按 ID 对账则自动跟得上，还能反过来发现"宣布跳过
 *  的那几条其实跑了"——那是守卫条件与代码块不一致。 */
const skippedGroups = [];
/** 宣布"这一组没跑"。第四参数 `cause` 是**来历标签**，从批 AM 起**每一处调用点都必须给**：
 *  合法值只有 `device-guard` 的 `SKIP_CAUSES` 里那四个（词表只住那一处，本文件不抄第二份）——
 *   · `'capture'`      被"本轮采不到"那道闸门折掉：由 `judgePresence` / `coverList` / `judgeAbsence`
 *                      的 invalid 分支自动带上来，不许手写去冒充（手写会被帧计数那条红线抓住）；
 *   · `'not-run'`      那一步没做成：按钮没滑进屏、上游没跑到 ⇒ 这一格没有可继续的对象；
 *   · `'no-permission'`没有这一格的许可：本轮没请求开关，或许可表那一格被拒 / 已过期；
 *   · `'no-basis'`     没有可比基准：该读的另一侧本轮没读到，或本来就没有期望值可比对。
 *  不给标签的那一格在汇总里只能算"来历不明"，而分档读数一旦掺进来历不明就没人能核对——
 *  所以这一格既由运行时判红（`judgeCaptureAttribution`），也由静态判红（`judgeSkipCauseLabels`）：
 *  后者不上设备就能数出漏了几处，真机轮不是用来发现尺子没接线的。 */
function skipGroup(name, judgments, why, cause) {
  skippedGroups.push({ name, judgments, why, cause: cause ?? '' });
  console.log(`  [skip-group] ${name}：${judgments.length} 条未跑（${why}）`);
}

/**
 * 一条**取自界面帧**的判据要落成"产品红"之前，先看一眼谁在前台（批 AZ `T-FOCUS-READ-1` ·
 * 批 BB 把它从 `evidence()` 里抽出来给两条进账道共用，立案 **D5-T-307**）。
 *
 * 为什么必须只有一处：这段判断同时决定"折不折成采集失效"和"红话里带哪半句归因"，
 * 两处各写一遍就是同一件事两处权威——批 BA 那条 `本轮口径` 的教训（C-121）在这里的形状是
 * "两条进账道各自决定怎么折"，早晚会一条折、一条不折。
 *
 * 三种走法：读到不是我们 ⇒ 这一格按**采集失效**入账（不折绿，改成"这一轮没观察过"）；
 * 读到是我们 ⇒ 红照旧，但归因里从此带着这一句；读不到 ⇒ 红照旧、**不归因也不折成"在我们这一侧"**。
 * 只有红才付这一次 `dumpsys window`——绿的次数多、红的次数个位数。
 *
 * @returns {{folded:boolean, note:string}} `folded=true` 时调用方**不要再进账**（已按未跑入账）
 */
function foldRedByFocus(title, note) {
  const j = focusProbe(`红之前·${title}`, { expectForeign: expectForeignFocus });
  if (j.state === 'foreign') {
    skipGroup('红之前复查：前台不是本应用', [title],
      `判据「${title}」本来要报"界面上没有"，但同一时刻复查读到：${j.note} ⇒ 分不清"没有"与"没在那一屏上"，按采集失效入账`, 'capture');
    return { folded: true, note: '' };
  }
  return {
    folded: false,
    note: `${note}｜红之前复查：${j.state === 'ours' ? '前台确实是本应用 ⇒ 这条红可归产品' : '焦点那一行读不到 ⇒ 本条不归因，也不折成"在我们这一侧"'}`,
  };
}

/**
 * 一项"各自成像"的证据进账（EX-11 第 4 步：`judgeCleanupScope` 等判定函数的每个 item）。
 *
 * 三态各有各的去向：`passed` / `failed` 走 `record`（红就是产品缺陷那一侧的事），
 * `invalid` 走单条 `skipGroup`——这台设备这一轮没观察到，既不是缺陷也不许记通过，
 * 它按未覆盖进汇总，分母不缩。
 *
 * 标题必须写在**调用点的字面量**里：台账的静态对账认 `record('…')` 与 `evidence('…')` 两种形状
 * （`extractJudgmentTitles`），把标题塞进变量再从循环里喂，等于让这条判据绕开台账自己——
 * 那正是第 1 步立规矩要堵的"台账外的人领工资"。
 */
function evidence(title, item, why) {
  /* 批 CT-1-pre 补口（2026-11-12 模拟器第二轮实证）：这一支也是**界面帧判据**的入口，
   * 但它此前不登记 frameEvidenceTitles ⇒ 晚到的冻结帧折不动它（D-066/D-067 那两条就是这么留在红里的）。
   * 标记由三个帧判据自己带（judgePresence / coverList / judgeAbsence 的 fromFrame），
   * 非帧证据不带 ⇒ 不会被误折成"采不到"。 */
  if (item && item.fromFrame) frameEvidenceTitles.add(title)
  if (!item || item.state === 'invalid') {
    // 来历随 item 一起下去（批 AL）：`judgePresence` / `coverList` / `judgeAbsence` 的 invalid
    // 分支自带 `cause: 'capture'`；没有 item（读都没读到）时不贴标签——那不是采集的事。
    skipGroup(why ?? `证据「${title}」这一侧没读到`, [title], item?.note ?? '没有这一项的观察值', item?.cause);
    return;
  }
  /* 批 AZ（`T-FOCUS-READ-1` / **D5-T-293**）：一条**取自界面帧**的判据要落成"产品红"之前，
   * 先看一眼谁在前台。第十六轮那三条红（`D-098`/`D-104`/`D-105`）报的是"入口没滑进屏"，
   * 而同轮别处读到 `焦点=…NotificationShade`——前台被系统面板占走时，滑动与 dump 都不作用于我们，
   * "界面上没有"与"我们根本没在那一屏上"写得一模一样。
   * 三种走法：读到不是我们 ⇒ 这一格按**采集失效**入账（不折绿，改成"这一轮没观察过"）；
   * 读到是我们 ⇒ 红照旧，但归因里从此带着这一句；读不到 ⇒ 红照旧、**不归因也不折成"在我们这一侧"**。
   * 只有红才付这一次 `dumpsys window`——绿的次数多、红的次数个位数。 */
  if (item.state === 'failed' && frameEvidenceTitles.has(title)) {
    /* 批 BB：这一支不再自己写折叠逻辑，改调 `foldRedByFocus`（与 `record()` 共用一处权威）。
     * 传 `focusFolded` 是因为焦点已经在这里读过了——`record()` 再读一次就是每条红多一发 dumpsys。 */
    const fold = foldRedByFocus(title, item.note);
    if (fold.folded) return;
    record(title, false, fold.note, { focusFolded: true });
    return;
  }
  record(title, item.ok, item.note);
}

/**
 * 界面帧上"**该在场**"的判据进账（批 AK · T-CAPTURE-FOLD-2）。
 *
 * 为什么要有这一支：`record()` 是两态的——它只能回答"过 / 没过"。可界面判据的"没过"有两种来历：
 * 界面上真没有，与**这一帧根本没采到**（无障碍树冻住、前台被别的应用抢走、息屏）。第十一轮把后者
 * 写成了四条产品缺陷（D-084 / D-089 / D-093 / D-095），而同一轮里另有 8 条同一形状的判据正确折成了
 * 未跑——差别只在有没有走三态判定。批 AJ 逐条修的是**先响**的那几条；这一支把整族收口：
 * **凡取值来自界面帧的观察，一律经这两个入口**，`judgeFrameEvidence` 那把尺子每天数一遍还剩几条漏网。
 *
 * 三条去向（与 `judgePresence` 同口径，不改任何断言内容，只改状态的走法）：
 *   读到 ⇒ 绿；没读到 + 本轮采证失效 ⇒ 单条未跑（分母不缩）；没读到 + 树是活的 ⇒ 红（产品缺陷）。
 *
 * 标题必须还是**字面量**：台账靠 `recordSeen('…')` 这个形状数调用点（`extractJudgmentTitles`），
 * 把标题塞进变量喂进来等于让这条判据绕开台账自己。
 *
 * @param {string} title 判据标题（字面量）
 * @param {*} found 界面上读到没有（任何真值形状，与旧 `record` 的第二参数逐字等价）
 * @param {string} note 备注：绿时念"读到了什么"，红时念"界面上没有"
 * @param {string} [staleNote] 采证失效那一支的说法（不写就用通用说法）
 */
/** 取自界面帧的判据标题（批 AY `T-CAPTURE-BOOKING-1`）：收场的一致性判据按这张表点名。 */
const frameEvidenceTitles = new Set();

function recordSeen(title, found, note, staleNote) {
  /* 批 AY（`T-CAPTURE-BOOKING-1`）：走过三态出口的标题登记在这里，收场那条一致性判据
   * 才知道"哪些格的红是取自界面帧"——没有这张表，同一现场两种记账就只能靠人翻日志比对。 */
  frameEvidenceTitles.add(title)
  evidence(title,
    judgePresence({
      found: Boolean(found),
      captureFailed: captureFailed(),
      note,
      staleNote: staleNote ?? '这一帧没把它采进树，而本轮出现过"屏在变、树不变"——采不到不等于界面上没有',
    }),
    `${title}（本轮采集失效）`);
}

/**
 * 界面帧上"**该不在场**"的判据进账（批 AK）。
 *
 * 这一支的方向与 `recordSeen` 相反，也更容易出事：它的**绿**建立在"某样东西不在树里"上
 * （折叠掉的内置能力不该露在目录里、"还差第 N 步"那句提示该消失、收起的卡内明细不该在场）。
 * 冻结的一帧照样能给出这种"不在"——那一帧本来就可能滚过了那一块。所以这里把信任规则写成镜像：
 * **在场可信，缺席不可信**（`judgeAbsence`）：真不在 + 树是活的 ⇒ 绿；真不在 + 采证失效 ⇒ 未跑；
 * 还在 ⇒ 红。`judgePresence` 替不了它，因为后者在"读到"时先返回通过、根本不看采集状态。
 *
 * @param {string} title 判据标题（字面量）
 * @param {*} absent 该不见的东西确实不见了吗（与旧 `record` 的第二参数逐字等价）
 * @param {string} note 备注：绿时念"它不在场"，红时念"它还露着"
 * @param {string} [staleNote] 采证失效那一支的说法
 */
function recordGone(title, absent, note, staleNote, opts = {}) {
  frameEvidenceTitles.add(title)
  /* 批 AY：`staleFrameRisk` 给"镜像那一侧"漏网的一形用——冻结的一帧不只伪造"不在"，
   * 它也照样显示**动手之前**那句"还差第 N 步"：那一刻的"还在"不能归因成"现在还在"。
   * 调用方把"这一帧与动手前那一帧逐字相同"这件事交进来，判据就按采不到重记（**D5-T-289**）。 */
  evidence(title,
    judgeAbsence({
      absent: Boolean(absent),
      captureFailed: captureFailed() || opts.captureFailedOverride === true,
      staleFrameRisk: opts.staleFrameRisk === true,
      note,
      staleNote: staleNote ?? '这一帧里它确实不在，但本轮出现过"屏在变、树不变"——没采到不能当成"已消失"',
    }),
    `${title}（本轮采集失效）`);
}

/** 提前收场也走同一张账：分母仍是期望集，没跑到的那些一律记"未跑"，不记通过。
 *  原来这里各写一句 `通过 0 / ${results.length}`——那一行等于把"整轮没跑完"重新说成
 *  "跑了 results.length 条"，正是本卡要抓的分母失真。 */
/* 静音状态与还原动作（2026-11-01 真机第一轮之后补的一格）。
 *
 * 那一天真机轮在模型后端隔离那一步提前收场，而**还原只写在正常收场那条路上**——于是六个
 * `settings` 键全留在 0、铃声模式留在 1，判据 D-127 一次都没跑到，产物里也没有任何一行说
 * "这台手机现在还是测试状态"。只置静不还原，等于把用户的设备留在测试状态；而它**不响**，
 * 所以没人会去查——这正是"测试不许出声"那条硬约束最容易被自己违反的方式。
 *
 * 所以还原抽成函数，`finishEarly` 与正常收场**共用同一条**；状态放在模块作用域，
 * 前面四处提前收场（设备不在线 / APK 不在场 / 包比源码旧 / 来源不配对）发生在置静之前，
 * 那时 `audioState` 还是 `null` ⇒ 还原是空操作，不会去写任何键。 */
let audioState = null;

/** 把开跑前压掉的每一格写回原值；`before` 是 `null`（这台机器当时没写过这个键）就 `delete` 退回"没写过"。
 *  @returns {{ok:boolean, note:string}|null} 没置过静 ⇒ `null`（这一轮没什么可还原） */
function restoreAudio() {
  if (!audioState) return null;
  for (const w of audioState.plan.writes) {
    if (w.before === null) adb(['shell', 'settings', 'delete', w.table, w.key], 30000); // WRITE:audio
    else adb(['shell', 'settings', 'put', w.table, w.key, String(w.before)], 30000); // WRITE:audio
  }
  const after = readAudio();
  return verifyRestore({ before: audioState.before.readings, after: after.readings });
}

/* 批 X · 真机清场的状态（D7-T-REALWIPE-1）。
 *
 * 与静音那一格同族，但更重：静音不还原是"把手机留在测试状态"（它不响，没人会去查）；
 * 数据集不还原是**用户的表没了**。所以三件事各自成闸、各自留回执：
 *   ① 备份齐不齐 —— 不齐就不许删（`judgeBackupReceipt`：逐份取到 + 逐份哈希与设备侧同一枚）；
 *   ② 许可五件齐不齐 —— `realWipeAdmission`：在表 / 型号自证对得上 / 有到期时刻且未过期 /
 *      本轮范围全被覆盖 / 备份齐，缺一件整单拒掉（不"只删覆盖得到的那部分"）；
 *   ③ 还原回没回原样 —— `judgeRestoreByteEqual`：**逐字节**（sha256），长度相同而字节不同
 *      那种必须红并点名（D-121 立的正是这条，`verifyBackup()` 至今只比字节数）。
 * 状态放模块作用域 ⇒ 清场之前任何一处提前收场都是 `null`，还原是空操作，不往设备上写任何东西。 */
let wipeState = null;
let datasetBackup = null;
let uiRestoreState = null;
let exportsBaseline = null;
const createdExportNames = new Set();
let inProcessFixtureId = null;
let sessionBaseline = null;

/** 备份要吃**两个目录**（批 CT-0a-D 完成判据 ②）：真机上用户权威在 `files/datasets`，
 *  而 `files/data` 可能还留着未迁移的遗留件——只备一侧的"回归前备份"这句话仍然不实话。
 *  台账每行带 `store`，键用 `datasets/<名>` 这种复合名：同名不同目录是两枚不同的件，
 *  拿裸名当键会让一侧覆盖另一侧（备份还在，回执却是同一枚哈希）。
 *  字节仍走 `adbCat` 那条 raw 通道（`exec-out`）——`shell cat` 会把 `\n` 翻成 `\r\n`，
 *  那样"备份"从一开始就不是原件（D5-T-216 实测过 5 枚 CR 的那次）。 */
function inventoryDataFiles() {
  const stores = [{ dir: 'files/datasets', tag: 'datasets' }, { dir: 'files/data', tag: 'data' }];
  const rows = [];
  const keys = [];
  const unreadable = [];
  for (const { dir, tag } of stores) {
    const listed = adb(['shell', 'run-as', PACKAGE, 'ls', dir], 30000);
    if (listed.code !== 0) {
      /* 目录没建（新装机器上 `files/datasets` 本来就还没有）不等于读不出权威：
       * 先探父目录，认不到这一层就按"这一侧没有件"结，另一侧照读。 */
      const parent = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files 2>/dev/null'`], 30000);
      const absent = parent.code === 0
        && !String(parent.out).split(/\r?\n/).map((s) => s.trim()).includes(tag);
      if (!absent) { unreadable.push(`${dir}（exit=${listed.code}）`); continue }
      continue;
    }
    const names = String(listed.out).split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.endsWith('/'));
    for (const name of names) {
      const rel = `${dir}/${name}`;
      const key = `${tag}/${name}`;
      const pulled = adbCat(rel, 60000);
      const dev = adb(['shell', `run-as ${PACKAGE} sha256sum ${rel}`], 30000);
      rows.push({
        key, store: tag, name, rel,
        bytes: pulled.code === 0 ? pulled.buf : null,
        size: pulled.code === 0 ? pulled.buf.length : null,
        deviceHash: dev.code === 0 ? (String(dev.out).trim().split(/\s+/)[0] || '').toLowerCase() : '',
        hostHash: pulled.code === 0 ? crypto.createHash('sha256').update(pulled.buf).digest('hex') : '',
      });
      keys.push(key);
    }
  }
  if (unreadable.length) {
    return { readable: false, names: keys, rows, note: `${unreadable.join('、')} 读不到：说不出要备份谁，等于没备份` };
  }
  return { readable: true, names: keys, rows, note: `${keys.length} 件（datasets ${rows.filter((r) => r.store === 'datasets').length} / data ${rows.filter((r) => r.store === 'data').length}）` };
}

/** 沙箱权威清单（批 CT-0a-D）：本机有几份**只准问私有目录**。
 *  `files/datasets` 是第一次写入时才建的（`DatasetSandbox.kt:143`）⇒ 先探父目录，
 *  认不到 `datasets` 就按空库结；其余 `ls` 失败一律 transport——"读不出"不许念成"本机没有"。 */
function sandboxInventory() {
  const parent = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files 2>/dev/null'`], 30000);
  const dirExists = parent.code === 0
    ? String(parent.out).split(/\r?\n/).map((s) => s.trim()).includes('datasets')
    : null;
  const listed = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files/datasets 2>/dev/null'`], 30000);
  return parseSandboxListing({ code: listed.code, out: String(listed.out ?? '') }, { dirExists });
}

function sessionInventory() {
  const parent = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files 2>/dev/null'`], 30000);
  const dirExists = parent.code === 0
    ? String(parent.out).split(/\r?\n/).map((s) => s.trim()).includes('sessions')
    : null;
  const listed = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files/sessions 2>/dev/null'`], 30000);
  if (listed.code === 0) {
    const names = String(listed.out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    const ids = names.filter((n) => /^sess_[0-9a-f]{12}\.json$/.test(n)).map((n) => n.slice(0, -5));
    return { safe: true, ids, unknown: names.length - ids.length, note: `${ids.length} 个会话文件${names.length - ids.length ? ` · 另保留 ${names.length - ids.length} 个非会话文件` : ''}` };
  }
  if (dirExists === false) return { safe: true, ids: [], unknown: 0, note: '本机还没有 sessions 目录（按空基线结）' };
  return { safe: false, ids: [], unknown: 0, note: `读不回 files/sessions（父目录=${dirExists === null ? '读不到' : dirExists ? '在场' : '不在场'}）：不把读不出当空清单` };
}

function cleanupNewSessions() {
  if (!sessionBaseline) return { ok: false, state: 'no-basis', note: '本轮尚未建立会话基线，不能据此删任何文件' };
  if (!sessionBaseline.safe) return { ok: false, state: 'gap', note: `轮前会话基线不可读：${sessionBaseline.note}` };
  const current = sessionInventory();
  if (!current.safe) return { ok: false, state: 'gap', note: `收场读不回会话清单：${current.note}` };
  const created = current.ids.filter((id) => !sessionBaseline.ids.includes(id));
  if (created.length) {
    adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
    sleepSync(500);
  }
  const removed = created.filter((id) => adb(['shell', 'run-as', PACKAGE, 'rm', '-f', `files/sessions/${id}.json`], 30000).code === 0);
  const after = sessionInventory();
  const left = after.safe ? after.ids.filter((id) => !sessionBaseline.ids.includes(id)) : [];
  const ok = after.safe && left.length === 0 && removed.length === created.length;
  return {
    ok, state: ok ? 'clean' : after.safe ? 'invalid' : 'gap',
    note: `轮前 ${sessionBaseline.ids.length} 个 · 收场 ${current.ids.length} 个 · 本轮新建 ${created.length} 个 · 删掉 ${removed.length} 个 · 读完还剩 ${left.length} 个${after.unknown ? ` · 非会话文件保留 ${after.unknown} 个` : ''}`,
  };
}

/** 删一枚沙箱数据集：主记录三件与保留原件两件一起删，口径等于产品的 `remove()`。
 *  上一批的 glob 只 `rm -f ds_*.json`——顺带吃掉 `.meta.json` 却**漏下 `.csv`**，
 *  于是清场之后留下的正是 `T-SANDBOX-ORPHAN-DEADEND-1` 那枚"清单里看不见、界面上删不掉"的现场。
 *  删完**重新列目录**核对这枚 id 的五件都不在，而不是只看清单空不空。 */
function deleteSandboxDataset(id) {
  if (!/^ds_[0-9a-f]{6,}$/i.test(String(id ?? ''))) {
    return { ok: false, listed: true, note: `编号形状不像数据集（${brief(String(id), 40) || '空'}）：不动盘` };
  }
  const parts = ['.json', '.csv', '.meta.json', '.source', '.source.name'].map((s) => `files/datasets/${id}${s}`).join(' ');
  const rm = adb(['shell', `run-as ${PACKAGE} sh -c 'rm -f ${parts}'`], 30000);
  if (rm.code !== 0) {
    return { ok: false, listed: false, note: `删除命令本身没跑成（exit=${rm.code}）：${brief(String(rm.out ?? ''), 60) || '无输出'}` };
  }
  const listed = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files/datasets 2>/dev/null'`], 30000);
  if (listed.code !== 0) return { ok: false, listed: false, note: '删完读不回目录：说不出还剩什么，不许报"已删清"' };
  const left = String(listed.out).split(/\r?\n/).map((s) => s.trim()).filter((s) => s.startsWith(`${id}.`));
  return { ok: left.length === 0, listed: true, note: left.length ? `删完还剩 ${left.join(' / ')}` : '主记录与原件都不在了（读回过目录）' };
}

/** 清场前的全量备份：逐份落到 `android/build/wipe-backup-<机>-<时刻>/`，回执交纯层判。
 *  台账（不含字节）也写一份进那个目录，事后能回答"当时到底备份了谁、哈希是哪枚"。 */
function backupDatasets(baselineIds = null) {
  const inv = inventoryDataFiles();
  const dir = path.join(ANDROID_DIR, 'build',
    `wipe-backup-${serial.replace(/[^A-Za-z0-9]/g, '_')}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  if (!inv.readable || !Array.isArray(baselineIds)) {
    return { receipt: judgeBackupReceipt({ listed: undefined }), dir: '', inventory: inv, rows: [] };
  }
  const datasetIdOf = (name) => String(name).replace(/(?:\.meta)?\.json$|\.csv$/, '');
  const rows = inv.rows;
  const backedDatasetIds = new Set(rows.filter((r) => r.store === 'datasets').map((r) => datasetIdOf(r.name)));
  const missingBaselineIds = baselineIds.filter((id) => !backedDatasetIds.has(id));
  fs.mkdirSync(dir, { recursive: true });
  const fetched = [];
  const deviceHashes = [];
  const hostHashes = [];
  for (const r of rows) {
    if (!r.bytes) continue;
    /* 落盘名把 `store/name` 拍平成 `store--name`：备份目录是一层扁平目录，
       直接用 `datasets/x.json` 当文件名会去建子目录、用裸名则两侧互相覆盖。 */
    fs.writeFileSync(path.join(dir, r.key.replace('/', '--')), r.bytes);
    fetched.push(r.key);
    deviceHashes.push([r.key, r.deviceHash]);
    hostHashes.push([r.key, r.hostHash]);
  }
  let receipt = judgeBackupReceipt({ listed: rows.map((r) => r.key), fetched, deviceHashes, hostHashes });
  if (missingBaselineIds.length) receipt = {
    ...receipt, complete: false, code: 'missing', missing: missingBaselineIds,
    note: `${receipt.note} · 轮前基线有 ${missingBaselineIds.length} 枚没进备份（${missingBaselineIds.join('、')}）：放弃清场`,
  };
  fs.writeFileSync(path.join(dir, 'backup-receipt.json'), JSON.stringify({
    serial, at: new Date().toISOString(), receipt,
    baselineIds, missingBaselineIds,
    rows: rows.map(({ bytes, ...rest }) => rest),
  }, null, 2), 'utf8');
  return { receipt, dir, inventory: inv, rows };
}

/** 同步等待（`finishEarly` 是同步路径，不能用 await；1.5s 与 prefs 那一格同一口径）。 */
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** 把备份逐字节写回 `files/data`，再让设备自己报哈希，与备份台账逐枚比。
 *  与 prefs 那一格同一个坑（D5-T-192 / D-121）：写完到停机之间，活着的引擎会把内存里
 *  那一份刷回盘上，正好盖在我们刚写的这份之上 ⇒ 第一轮没回到原样时停机补写一次。
 *  @returns {null|{ok:boolean,note:string,state:string}} 没清过场 ⇒ `null`（本轮没什么可还原） */
function restoreDatasets() {
  if (!wipeState) return null;
  const rows = wipeState.rows || [];
  const ledger = rows.map((r) => ({ path: r.key, sha256: r.hostHash, bytes: r.size }));
  adb(['shell', `run-as ${PACKAGE} sh -c 'mkdir -p files/data files/datasets'`], 30000);
  const writeAll = () => {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r.bytes) continue;
      const local = path.join(wipeState.dir, r.key.replace('/', '--'));
      const tmp = `/data/local/tmp/di-restore-${process.pid}-${i}`;
      /* 二进制原件不能走 `adb shell` 的 stdin：真机实测会把 2.38MB DOCX 截成 1,986B。
       * push 到设备临时区再让 run-as cp，才能保证逐字节；临时件无论成败都删掉。 */
      adb(['push', local, tmp], 60000);
      adb(['shell', 'run-as', PACKAGE, 'cp', tmp, r.rel], 60000);
      adb(['shell', 'rm', '-f', tmp], 30000);
    }
  };
  const readBack = () => rows.map((r) => {
    const dev = adb(['shell', `run-as ${PACKAGE} sha256sum ${r.rel}`], 30000);
    const st = adb(['shell', `run-as ${PACKAGE} ls -l ${r.rel}`], 30000);
    const size = st.code === 0 ? Number(String(st.out).split(/\s+/)[4]) : NaN;
    return {
      path: r.key,
      readable: dev.code === 0 && st.code === 0,
      sha256: dev.code === 0 ? (String(dev.out).trim().split(/\s+/)[0] || '').toLowerCase() : '',
      bytes: Number.isFinite(size) ? size : undefined,
    };
  });
  writeAll();
  await0();
  /* 还原不只是"把备份写回去"，还要**把这一轮造出来的拿走**：空态那组会用界面一键导入样例，
   * 那些份不在备份里，留在盘上就是"用户的目录被我们加了东西"——那与没还原一样。
   * 两个目录都要扫（CT-0a-D 之后样例与导入落的是 `files/datasets`，只扫 `files/data`
   * 等于把权威那一侧的添加物留在用户机上）。只删备份清单之外的名字，且只在这一层里删。 */
  const scanExtras = () => {
    const found = [];
    let readable = true;
    for (const { dir, tag } of [{ dir: 'files/datasets', tag: 'datasets' }, { dir: 'files/data', tag: 'data' }]) {
      const listed = adb(['shell', 'run-as', PACKAGE, 'ls', dir], 30000);
      if (listed.code !== 0) {
        const parent = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files 2>/dev/null'`], 30000);
        const absent = parent.code === 0
          && !String(parent.out).split(/\r?\n/).map((s) => s.trim()).includes(tag);
        if (!absent) readable = false;
        continue;
      }
      const owned = new Set(rows.filter((r) => r.store === tag).map((r) => r.name));
      for (const n of String(listed.out).split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.endsWith('/') && !owned.has(s))) {
        found.push({ key: `${tag}/${n}`, rel: `${dir}/${n}` });
      }
    }
    return { rows: found, readable };
  };
  const beforeExtras = scanExtras();
  const extras = beforeExtras.rows;
  if (beforeExtras.readable && extras.length) {
    adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
    sleepSync(500);
  }
  const removedExtras = beforeExtras.readable
    ? extras.filter((e) => adb(['shell', 'run-as', PACKAGE, 'rm', '-f', e.rel], 30000).code === 0)
    : [];
  const afterExtras = scanExtras();
  const leftExtras = afterExtras.rows;
  const extrasOk = beforeExtras.readable && afterExtras.readable && leftExtras.length === 0
    && extras.length === removedExtras.length;
  let verdict = judgeRestoreByteEqual({ backup: ledger, restored: readBack() });
  if (!beforeExtras.readable || !afterExtras.readable) verdict = { ...verdict, ok: false, state: 'gap', note: `${verdict.note} · 收场读不回数据目录：说不出本轮新增件是否已清` };
  else if (extras.length || leftExtras.length) verdict = { ...verdict, note: `${verdict.note} · 本轮造的 ${extras.length} 份里删掉 ${removedExtras.length} 份 · 删后重读还剩 ${leftExtras.length} 份${leftExtras.length ? `（${leftExtras.map((e) => e.key).join('、')}）` : ''}` };
  if (leftExtras.length || extras.length !== removedExtras.length) verdict = { ...verdict, ok: false, state: verdict.state === 'gap' ? 'gap' : 'invalid' };
  if (!verdict.ok && verdict.state === 'invalid' && extrasOk) {
    adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
    sleepSync(1500);
    writeAll();
    verdict = judgeRestoreByteEqual({ backup: ledger, restored: readBack() });
    verdict = { ...verdict, note: `${verdict.note}（停机补写后的第二次核对）` };
  }
  return verdict;
}
/** 写完之后给设备一点落盘时间（同步路径上唯一能用的等待）。 */
function await0() { sleepSync(800); }

function restoreUiState() {
  if (!uiRestoreState || !uiRestoreState.canRestore) return null;
  const backupBytes = uiRestoreState.bytes;
  const localHash = uiRestoreState.localHash;
  const writeBack = () =>
    adb(['shell', `run-as ${PACKAGE} sh -c 'cat > shared_prefs/datainsight.ui.xml'`], 60000, backupBytes);
  const deviceHash = () => {
    const r = adb(['shell', `run-as ${PACKAGE} sha256sum shared_prefs/datainsight.ui.xml`], 30000);
    return r.code === 0 ? (String(r.out).trim().split(/\s+/)[0] || '').toLowerCase() : '';
  };
  adb(['shell', `run-as ${PACKAGE} sh -c 'mkdir -p shared_prefs'`], 30000);
  const first = writeBack();
  adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
  sleepSync(1500);
  const afterStop = deviceHash();
  const second = afterStop === localHash ? null : writeBack();
  const devHash = afterStop === localHash ? afterStop : deviceHash();
  const hashRestored = devHash !== '' && devHash === localHash;
  const nowBytes = adbCat('shared_prefs/datainsight.ui.xml');
  const restoreCheck = verifyBackup({
    originalBytes: backupBytes.length,
    backupBytes: backupBytes.length,
    restoredBytes: nowBytes.code === 0 ? nowBytes.buf.length : NaN,
  });
  const writesOk = first.code === 0 && (second === null || second.code === 0);
  const ok = writesOk && restoreCheck.ok && hashRestored;
  return {
    ok, state: devHash === '' || nowBytes.code !== 0 ? 'gap' : ok ? 'ok' : 'invalid',
    writesOk, hashRestored, localHash, devHash, backupBytes, restoreCheck, second,
  };
}

/* 批 AI：来源凭据与那句"未接线"的宣告**两条退出路径都要打印**。
 * 声明放在 `finishEarly` 之前并用 `let`：第 ①② 步就有 `finishEarly` 的调用点比赋值更早，
 * 若沿用原来的 `const`（在第 ② 步之后才赋值），提前收场那条路一旦读它就会踩进暂时性死区
 * ——正是批 AB 那次 `wakeGuard` 的同一形（`Cannot access 'x' before initialization`）。
 * 所以这里先置 null，函数里再按"没取到"说，绝不拿上一轮的数凑。 */
let sourceEvidence = null;

/** 本轮的"读数之外还要说的话"：APK 来源凭据（含批 AH 的配对方式）+ 外部面板动线未接线的宣告
 *  + 未跑按来历分档。
 *  抽成一支是因为第十轮短轮暴露了一件事：`[来源]` 那行长在正常收场段，走 `finishEarly` 的轮次
 *  根本不打印——于是"提前收场的那一轮到底装的是哪枚包、证据是怎么配上的"在日志里查不到。
 *  `verdict`（台账对账的结果）现在也传进来：分档那句"未跑共 M 格"数的是**有人宣布过**的格子，
 *  末行那句"未跑 N"数的是**期望集里没跑到**的格子，两个数不等时差额本身就是一条信息
 *  （w28 那轮差的那一条正是没人宣布的 `D-135`，批 AO）。 */
function printRoundNotices(verdict, opts = {}) {
  if (!sourceEvidence) {
    console.log('  [来源] 本轮 APK：（还没取到来源读数就在第 ② 步之前收场了——不是"来源没问题"，是没看过）');
  } else {
    console.log('  [来源] 本轮 APK：' + sourceEvidence.state +
      `｜包侧聚合 ${sourceEvidence.sourceFingerprint ? sourceEvidence.sourceFingerprint.slice(0, 12) + '…' : '（无证据）'}` +
      `｜包字节 ${sourceEvidence.apkSha256 ? sourceEvidence.apkSha256.slice(0, 12) + '…' : '（读不出）'}` +
      `｜本轮尺子 ${sourceEvidence.criteriaFingerprint ? sourceEvidence.criteriaFingerprint.slice(0, 12) + '…' : '（未取到）'}` +
      (sourceEvidence.criteriaDrift ? '（自出包后变过，不进 APK）' : '') +
      // 批 AH：证据是**按名字**找到的还是**按包字节哈希**配上的，得看得见——两者都算核对上，
      // 但只有后者能说明"改名那天证据不会凭空消失"这件事真的在起作用。
      (sourceEvidence.matchedBy === 'by-hash' ? '｜证据按包字节哈希配对（不是按文件名）' : '') +
      (sourceEvidence.state === 'current' ? '' : ' —— 这枚包不能当作当前源码的产物'));
  }
  /* 批 AF：把"没接线"这件事在**每一轮的日志里**宣布一次，而不是等人想起来查。归因层已经在
   * `device-guard.judgeExternalPanelStep` 立好（离线可证伪），缺的是能驱动别的 App 界面的那一轮
   * 设备窗口（`T-PICKER-1`）。它是 `judgePanelWiring` 的输入之一：**未接线必须是被宣布过的状态**。 */
  /* 批 AP 之后这一句要跟着**改口**：图片那一路已经接线（第 ⑮ 段驱动 PickActivity 选夹具），
   * PDF 中文渲染那一路仍未驱动。仍然留一句宣布，是因为"带开关的判据不许静默跳过"——
   * 只不过现在说的是**还剩哪一路没跑**，而不是整条动线。 */
  console.log('  · [宣布] 外部面板动线（SAF / DocumentsUI / OEM 文件管理器）：**图片选择器已接线**（第 ⑮ 段驱动 PickActivity / ExternalFilePickerActivity 选本轮夹具，失败落点由 judgeExternalPanelStep 定）；PDF 中文渲染那一路**仍未驱动**——这不是通过，是宣布过的未跑');
  if (frameObservations.length) {
    const counts = {};
    for (const item of frameObservations) counts[item.state] = (counts[item.state] ?? 0) + 1;
    const last = frameObservations[frameObservations.length - 1];
    console.log(`  · [帧稳定] 观测 ${frameObservations.length} 次：${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' / ')}；最后 ${last.where}=${last.state}`);
  }
  if (lastShotStability) {
    console.log(`  · [黑帧宽限] 最后快门=${lastShotStability.state}；连续黑帧=${lastShotStability.blackRun}`);
  }
  /* 批 AL：未跑还要说清是**哪一种**没跑。`captureFailed()` 是整轮一次性的开关——第十一轮
   * 1 帧冻结带出 8 格未跑，读汇总的人只知道"未跑 23"，不知道哪几格是被那一帧折掉的、
   * 哪几格是"没许可 / 那一步没做过 / 没有可比基准"。这里**不动**那个开关（保守方向留着），
   * 只把已经发生的分档打出来：来历标签由三态判定的 invalid 分支自带（`cause: 'capture'`），
   * 不是从文案里猜的，归因那半句也全部由观测值算出来（C-045）。 */
  /* 批 CF（**D5-T-317** 修法①）：提前收场那条路把"后面整段没走到"作为**一条回合级事实**传进来——
   * 条数由这里从 `reconcile` 的 `undeclaredNotRun` 现算（不是另数一遍），分档那边只负责把它
   * 归成一格并计入同一个分母。正常收场不传 ⇒ 那一格为 0，与从前同形。 */
  const earlyExit = opts.early
    ? { stopReason: String(verdict?.stopReason ?? ''), count: Array.isArray(verdict?.undeclaredNotRun) ? verdict.undeclaredNotRun.length : 0 }
    : null;
  const attr = judgeCaptureAttribution({ staleFrames: staleTreeFrames, focusForeign: captureSeq === 0 ? null : focusReadings.filter((f) => f.state === 'foreign' && f.expected !== true).length, groups: skippedGroups, skippedTotal: verdict?.notRun?.length ?? null, earlyExit });
  console.log(`  · [采证分档] ${attr.note}`);
  /* 逐档点名（批 AM）：以前只念"被采集闸门折掉的 N 格"，另外那些没跑的人连编号都不露——
   * 读的人要想知道"没许可那几格是哪几格"还得翻未跑清单自己认领。标签文案直接念词表里的值，
   * 本文件不另抄一份中文（C-036 / C-045：数与说法都由读数算出来）。 */
  for (const bucket of attr.buckets.filter((b) => b.titles.length)) {
    const ids = bucket.titles.map((t) => entryForTitle(t)?.id ?? '(台账外)');
    console.log(`         ${bucket.label} ${ids.length} 格：${ids.slice(0, 12).join('、')}${ids.length > 12 ? ` 等 ${ids.length} 格` : ''}`);
  }
  if (attr.untagged.length) {
    const ids = attr.untagged.map((t) => entryForTitle(t)?.id ?? '(台账外)');
    console.log(`         来历不明 ${ids.length} 格：${ids.slice(0, 12).join('、')}${ids.length > 12 ? ` 等 ${ids.length} 格` : ''}`);
  }
  if (!attr.ok) console.log(`    [!] 采证分档读数不可信：${attr.reasons.join('；')}`);
}

/*
 * 焦点读数（批 AZ · `T-FOCUS-READ-1` / **D5-T-293**）：每段界面判据的现场复查都交出"谁在前台"。
 *
 * 第十六轮的形状是：`D-098`/`D-104`/`D-105` 三条红写着"没滑进屏"，而**产物里没有任何一行焦点**；
 * 同轮面板段末了却写着 `焦点=…NotificationShade`。采集失效的三种因里，第三种（前台被别的窗口换走：
 * 滑动与 dump 都不作用于我们）此前没有任何一处登记。这一格把它做成**读数 + 一个开关的第三个因**，
 * 不新增第二个开关——`captureFailed()` 仍然只回答"这一帧可信吗"，为什么不可信由 `[采证]` 那行逐因点名。
 *
 * 三条不走运的口径写在这里，不是因为它们可能发生，是因为批 AX/AY 每一批都被其中一条抓过：
 * ① **焦点读不到 ⇒ `unreadable`，既不折成"在我们这一侧"，也不因此把这一轮的判据折绿**；
 * ② **第 ⑮ 段的离席是预期内的**（系统文件选择器本来就在别的 App 里），所以那一段的读数
 *    标 `expected: true`，不参与"采集失效"——把预期内的离席也算成外来前台，等于让那六格自己把自己折掉；
 * ③ 段名单是**声明**出来的（`FOCUS_SEGMENTS`），覆盖判据按声明数实到——"每段都读了"由读数证明，
 *    不由作者的意图证明。
 */
const FOCUS_SEGMENTS = [
  '第 ⑪ 步（界面走查开始）',
  '第 ⑫ 步（报告卡那一簇之前）',
  '第 ⑭ 步（设置页那一簇之前）',
  '第 ⑮ 段（驱动系统文件选择器之前）',
  '第 ⑮ 段（清场与空态动线之前）',
];
const focusReadings = [];
let captureFocusForeign = false;
let expectForeignFocus = false;

/**
 * 取一次焦点、归类、留一行读数。`opts.expectForeign` 用来标记"这一段本来就在别人的 App 里"。
 * 读到不是我们且不在预期内 ⇒ `captureFocusForeign` 置起（第三个因），后续"没读到"就按采集失效走。
 */
function focusProbe(where, opts = {}) {
  const j = judgeFocusOwnership({ focusLine: focusLine(), ourPackages: [PACKAGE] });
  const expected = opts.expectForeign === true || expectForeignFocus === true;
  focusReadings.push({ segment: where, state: j.state, expected });
  /* 这是**当下**的状态，不是本轮的履历：读到不是我们 ⇒ 立起第三个因；读回我们自己 ⇒ 落下去。
   * 折成整轮履历就是批 AL 点过名的那个毛病（"整轮一次性的开关"会把后来那些可信的帧一起折掉）。
   * 预期内的离席（第 ⑮ 段在系统文件选择器那个 App 里）既不立也不落——它不是采集失效。 */
  if (j.state === 'foreign' && !expected) captureFocusForeign = true;
  else if (j.state === 'ours') captureFocusForeign = false;
  console.log(`  · [焦点] ${where}：${j.state === 'unreadable' ? '读不到那一行（按没观察过，不折成"在我们这一侧"）' : j.note}${j.state === 'foreign' && expected ? '（预期内离席：这一段本来就在别的 App 里）' : ''}`);
  return j;
}

/**
 * 焦点覆盖那一格的**进账**（批 AZ）。位置与 `bookCaptureBooking` 同一条规矩：
 * **必须在两条收场路径各自的 `reconcile()` 之前**，否则这一格自己就是一条永久欠账（**D5-T-292** 的教训）。
 *
 * 走法按调用方交进来的**路径标签**分两种（与 `restoreDeviceWrites('normal'|'early'|…)` 同一族写法）：
 * ① `normal`——整轮走完了，"每段界面判据都交出焦点"这才是一条可以判红的判据；
 * ② `early`——本轮提前收场，后半程那些段**根本没走到**。这时候把它报成红，就是把本轮的环境形状
 *    写成无条件禁令，也正是 D5-T-292 那一族的变体（新格自己成永久欠账）——所以这一路只宣布不判：
 *    同一份读数留在产物里，格子按 `not-run` 进账，分母不缩。
 */
let focusBooked = false;
function bookFocusCoverage(mode) {
  if (focusBooked) return;
  focusBooked = true;
  const cov = judgeFocusCoverage({ segments: FOCUS_SEGMENTS, readings: focusReadings });
  /* 逐因点名这一行必须在**汇总之前**打出来（与 `bookCaptureBooking` 同一条规矩，**D5-T-292**）：
   * 采集失效从此有两种可折的因（树冻结 / 前台不是我们），而 `[采证]` 那句只讲得动前者。 */
  console.log(`  · [采证·因] 树冻结 ${staleTreeFrames} 帧 · 焦点复查共 ${focusReadings.length} 次 · ${cov.note}`);
  /* 标题在两个去向里都写成**字面量**：台账靠 `record('…')` 与 `skipGroup(name, ['…'])` 这两种形状数调用点
   * （D5-T-263 同一族——把标题提成变量喂进来，等于让这条判据绕开台账自己领工资）。
   * 第一版这里写成 `const title = …; record(title, …)`，`az-probe-full-1.txt` 的 judgment-ids 当场报
   * 「登记在台账里却没有 record 调用点」，并把整批变异读数一起带下水（基线红 ⇒ 那一号作废）。 */
  if (mode !== 'normal') {
    skipGroup('界面段焦点覆盖（本轮提前收场，后半程的段没走到）',
      ['每段界面判据的现场复查都交出焦点，且红之前先分辨谁在前台'],
      `提前收场那一路：${cov.note}`, 'not-run');
    return;
  }
  record('每段界面判据的现场复查都交出焦点，且红之前先分辨谁在前台', cov.ok, cov.note);
}

/**
 * 记账一致性那一格的**进账**（批 AY `T-CAPTURE-BOOKING-1` / **D5-T-289**）：
 * 第十五轮同轮里 21 格按"采不到"入账、5 格却记成产品红 ⇒ 这一格要求同一现场只有一种记账。
 *
 * 位置有讲究：必须**在 `reconcile()` 之前**进账。第十六轮第一次跑时它写在 `printRoundNotices()` 里，
 * 而那个函数在汇总之后才跑 ⇒ 台账当场报「有 1 条既没跑也没人宣布跳过：D-146」——
 * **新格自己成了永久欠账**，而且是账本自己抓到的（**D5-T-292**）。两条收场路径各自在汇总前调一次。
 */
/**
 * 收场回灌的**执行侧**（批 CT-1-pre · A2）：判据在纯层 `foldRedsByLateFreeze`，这里只负责动手。
 *
 * 位置有讲究：放在 `bookCaptureBooking()` 的最前面，而不是另找一处调用——
 * 那个函数已经由"两条收场路径各调一次、且都早于各自 `reconcile()`"这套时机保证守着
 * （**D5-T-292**：新格自己变成永久欠账那一形，本仓欠过一次）。折叠发生在 D-146 那格
 * 进账**之前**，所以它读到的是回灌之后的现场，"同一现场两种记账"从源头就不会同时成立。
 */
function foldLateFreezeReds() {
  const reds = results.filter((r) => r.ok === false);
  const fold = foldRedsByLateFreeze({
    reds,
    staleFrames: staleTreeFrames,
    frameTitles: [...frameEvidenceTitles],
  });
  if (!fold.toFold.length) {
    if (staleTreeFrames > 0) console.log(`  · [采证·回灌] ${fold.note}`);
    return fold;
  }
  const doomed = new Set(fold.toFold);
  const moved = results.filter((r) => doomed.has(r.name) && r.ok === false);
  for (let i = results.length - 1; i >= 0; i -= 1) {
    if (doomed.has(results[i].name) && results[i].ok === false) results.splice(i, 1);
  }
  /* 名单**逐条**传，形状照 `evidence()` 里那一支动态跳过：抽取器认 `skipGroup(名, [字面或单条变量])`，
   * 不认整表 `.map()`——传整表它会报"名单抠不出来、跳过账目只对上一半"（本轮实测被台账自检逮到一次）。
   * 标题的进账侧本来就在 `recordSeen` 那一边，这里只宣布"这一格本轮不算"。 */
  for (const r of moved) {
    lateFreezeFolded.push(r.name);
    skipGroup('红的来历：收场回灌（本轮后来出现冻结帧 ⇒ 这些帧判据按未跑入账）',
      [r.name], fold.note, 'capture');
  }
  console.log(`  · [采证·回灌] 折掉 ${moved.length} 格：${moved.map((r) => r.id ?? '(台账外)').join('、')}`);
  console.log(`  · [采证·回灌] ${fold.note}`);
  return fold;
}
// 收场回灌折掉了哪些格；由 foldLateFreezeReds() 填，供 D-146 的正向锁读（不读它就恒绿）
const lateFreezeFolded = []
let bookingBooked = false
function bookCaptureBooking() {
  if (bookingBooked) return
  bookingBooked = true
  foldLateFreezeReds()   // A2：回灌要早于下面那格进账
  const booking = judgeCaptureBooking({
    staleFrames: staleTreeFrames,
    frameTitles: [...frameEvidenceTitles],
    failedTitles: results.filter((r) => r.ok === false).map((r) => r.name),
    // A2 正向锁：折叠真的发生过吗、折的是不是名册内的格
    foldedTitles: lateFreezeFolded,
  });
  record('同一轮的界面帧判据在冻结帧在场时不混用两种记账', booking.ok, booking.note);
  /* 批 BC（**D5-T-310** / D7 `T-FOCUS-FOLD-2` 的余集）：上面那一格只能管**名册上有的**标题——
   * 名册靠 `recordSeen` / `recordGone` / `shotRecord` 自动填，而一条新的两态 `record` 如果走的是
   * "分支里被置位的旗标"那一形（第十七轮作废件里的 `D-051`），静态解析看不见它，它就永远不在名册上，
   * 于是"零漏网"的绿灯与"红在别的时刻"可以同时成立。这里不再试图把解析器写得更聪明（那是无边界的活），
   * 而是让本轮自己交一次账：**既然承认过采集失效，所有红话写着"屏幕上没看到"的格都必须有来历**。
   * 放在 `bookCaptureBooking()` 里而不是别处，是为了继承同一套时机保证——两条收场路径各调一次、
   * 且都早于各自的 `reconcile()`（**D5-T-292**：新格自己成永久欠账那一形，本仓已经欠过一次）。 */
  const decl = judgeRedSourceDeclaration({
    reds: results.filter((r) => r.ok === false).map((r) => ({ title: r.name, note: r.note })),
    declared: [...frameEvidenceTitles],
    causes: {
      /* 一次帧都没采过时，两个因都交回 `null` 而不是 0——"没采过"与"采过且没冻"是两种读数，
       * 把前者写成后者就是 `Number(null)===0` 那一族在本格的可达路径（第三态要能由真树走到）。 */
      staleFrames: captureSeq === 0 ? null : staleTreeFrames,
      focusForeign: captureSeq === 0 ? null : focusReadings.filter((f) => f.state === 'foreign' && f.expected !== true).length,
    },
  });
  console.log(`  · [红的来历] ${decl.note}`);
  /* 批 CF（**D5-T-316** / D7 `T-RED-SOURCE-TRIAD-1`）：这条判据自己会返回"读不出 ⇒ 不下结论"，
   * 而调用点原来是两态 `record(标题, decl.ok, …)` ⇒ `ok:false` 在台账上被落成**产品 FAIL**，
   * 于是"不下结论"与"一条红"同时成立。现在 `unreadable` 那一档按 `not-run` 宣布，
   * 理由里写清"为什么读不出"（本轮在第 ⑨ 步前收场，一次界面帧都没采过）；绿 / 红 / 不作数三档互斥。
   * **禁止的顺手修法**是把 ok 改 true 把它洗绿——读不出既不是通过也不是缺陷（**C-040**）。 */
  if (decl.state === 'unreadable') {
    skipGroup('红的来历（本轮一次界面帧都没采过，这一格判不了）',
      ['采集失效在场时，红话像界面观察的格子都已声明来历'],
      `${decl.note}｜captureSeq=0 ⇒ 按未跑宣布：读不出既不是通过也不是缺陷（C-040）`, 'not-run');
  } else {
    record('采集失效在场时，红话像界面观察的格子都已声明来历', decl.ok, decl.note);
  }
}

/**
 * 5.3 AMOO 桥接（D-064 / CY）的现场身份判据：**只读**，一轮一授权。
 *
 * CY 前置三条的落点：
 *  ① 现场身份：应用在旗标开着的包里启动时，用自己的权限现读两端租约 provider 与闸态，
 *     落一行 `[amoo-lease] v1 gate=… self=… peer=…`；这里读那一行。**没有读数 ⇒ NOT_RUN**
 *     （"没测到"），不折成通过，也不折成缺陷；
 *  ② 不授权就早退：没 `--allow-amoo` ⇒ 这条**一个 adb 读数都不取**，按 BLOCKED（no-permission）入账；
 *  ③ 成败落账：本格登记在 judgment-registry（D-172），`--validate` 会核对标题与调用点。
 *
 * 两种"读不到"再分一档：`self=unreadable` 是本方 provider 没注册/不可读（产品缺陷，判红）；
 * `peer=unreadable` 是对端端点这一轮读不出（CY ① 明写按 NOT_RUN，不冒充红绿）。
 */
let amooBooked = false;
function bookAmooBridge() {
  if (amooBooked) return;
  amooBooked = true;
  if (!allowAmoo) {
    skipGroup('AMOO 桥接（没旗标）',
      ['AMOO 桥接租约现场身份可读（本方 provider + 对端四列 + 闸态）'],
      '未请求 --allow-amoo：本格不产生任何设备侧动作（不读租约、不改设置）', 'no-permission');
    return;
  }
  /* 启动探针在应用的后台线程里落行，且本轮可能在第 ⑨ 步前就提前收场——
   * 读一次会撞上"应用刚起、行还没刷出来"的竞态（2026-12-05 实测：行在 03:08:52.020，
   * 当次读在它前面几毫秒 ⇒ 被记成"没有读数"）。最多等 8 秒，每 1 秒现读一次。 */
  const readAmooLine = () => {
    const logs = adb(['logcat', '-d', '-s', 'DataInsight:I', '*:S'], 60000);
    return String(logs.out ?? '').split('\n').reverse().find((l) => l.includes('[amoo-lease] v1')) ?? '';
  };
  const waitOneSecond = () => {
    // sleepMs 只活在 main() 的作用域里；这里用一次性 node 进程等 1 秒（同 device-lease 的等法）。
    try { execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},1000)']); } catch (e) { /* 等不到就继续下一次现读 */ }
  };
  let line = amooLeaseLineEarly;
  for (let attempt = 0; attempt < 8 && !line; attempt += 1) {
    line = readAmooLine();
    if (!line) waitOneSecond();
  }
  if (!line) {
    /* 一整轮 30 分钟跑完后，1 MiB 的 logcat 环早把开头的启动行轮掉了（2026-12-05 实测：
     * 收场时 `logcat -d -s DataInsight` 已空、应用也被收场流程停了）。这里现拉一次自己上屏，
     * 等探针线程落行再读；读完把应用停回"不在跑"的收场状态——只动本应用，不碰别的租约。 */
    adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
    adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);
    for (let attempt = 0; attempt < 8 && !line; attempt += 1) {
      waitOneSecond();
      line = readAmooLine();
    }
    adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
  }
  if (!line) {
    skipGroup('AMOO 桥接（现场身份读不到）',
      ['AMOO 桥接租约现场身份可读（本方 provider + 对端四列 + 闸态）'],
      '本轮没有 [amoo-lease] 读数：装的包旗标未启用，或应用没有启动过', 'not-run');
    return;
  }
  const note = line.trim().slice(0, 240);
  if (/self=unreadable/.test(line)) {
    record('AMOO 桥接租约现场身份可读（本方 provider + 对端四列 + 闸态）', false, note);
    return;
  }
  if (/peer=unreadable/.test(line)) {
    skipGroup('AMOO 桥接（对端四列读不到）',
      ['AMOO 桥接租约现场身份可读（本方 provider + 对端四列 + 闸态）'],
      `应用现读对端失败（CY ①：读不出按 NOT_RUN）· ${note}`, 'not-run');
    return;
  }
  record('AMOO 桥接租约现场身份可读（本方 provider + 对端四列 + 闸态）', true, note);
}

function finishEarly(stopReason) {
  /* 提前收场也必须还原，而且**记进台账**：那一格如果不记，分母上就像"没来得及跑"，
   * 而实际上是我们把用户的手机留在静音状态走了。 */
  const restored = restoreAudio();
  if (restored) {
    record('跑完音量与铃声模式已逐格还原成备份', restored.ok,
      `提前收场路径补做的还原（${stopReason.slice(0, 24)}…）· ${restored.note}`);
  }
  /* 批 X：真机清场走的是同一族规矩——**改了外部状态就要在每条退出路径上还原**。
   * 静音不还原只是让手机留在测试状态（它不响，没人会去查）；数据集不还原是**用户的表没了**，
   * 所以这一条比上面那条更不容"来不及"：清过场而没回到原样，就要在台账上留下名字。 */
  const datasets = restoreDatasets();
  if (datasets) {
    if (datasets.state === 'gap') {
      skipGroup('数据集还原读不回（提前收场）',
        ['真机清场后数据集逐字节还原成备份（不只看长度）'],
        `提前收场路径：${datasets.note}`, 'no-basis');
    } else {
      record('真机清场后数据集逐字节还原成备份（不只看长度）', datasets.ok,
        `提前收场路径补做的还原（${stopReason.slice(0, 24)}…）· ${datasets.note}`);
    }
  }
  const uiEarly = restoreUiState();
  if (uiEarly) {
    if (uiEarly.state === 'gap') {
      skipGroup('prefs 还原读不回（提前收场）',
        ['本轮的 UI 状态写入已还原成备份（专用模拟器）', '还原写回的 prefs 与备份同哈希（逐字节，不只看长度）'],
        `提前收场路径：${uiEarly.restoreCheck.note}；设备侧哈希=${uiEarly.devHash || '读不到'}`, 'no-basis');
    } else {
      record('本轮的 UI 状态写入已还原成备份（专用模拟器）', uiEarly.writesOk && uiEarly.restoreCheck.ok,
        `提前收场路径补做的还原（${stopReason.slice(0, 24)}…）· ${uiEarly.restoreCheck.note}${uiEarly.second === null ? '' : ' · 停机时被 flush 盖掉，已补写一次'}`);
      record('还原写回的 prefs 与备份同哈希（逐字节，不只看长度）', uiEarly.hashRestored,
        uiEarly.hashRestored ? `提前收场路径：两侧同为 ${uiEarly.localHash.slice(0, 16)}…（${uiEarly.backupBytes.length} 字节）`
          : `提前收场路径：设备侧 ${uiEarly.devHash.slice(0, 16) || '读不到'} · 本地 ${uiEarly.localHash.slice(0, 16)}…`);
    }
  }
  if (sessionBaseline === null) {
    skipGroup('会话清理（提前收场发生在轮前基线之前）',
      ['本轮新建会话按轮前基线清理（不删轮前已有会话）'],
      '提前收场发生在第 ⑦ 步会话基线之前：本轮还没有可据以清理的新增会话', 'no-basis');
  } else {
    const sessions = cleanupNewSessions();
    if (sessions.state === 'gap' || sessions.state === 'no-basis') {
      skipGroup('会话清理读不回（提前收场）',
        ['本轮新建会话按轮前基线清理（不删轮前已有会话）'], sessions.note, 'no-basis');
    } else {
      record('本轮新建会话按轮前基线清理（不删轮前已有会话）', sessions.ok,
        `提前收场路径补做的清理（${stopReason.slice(0, 24)}…）· ${sessions.note}`);
    }
  }
  const exportsEarly = cleanupExports();
  if (exportsEarly) {
    if (exportsEarly.state === 'gap') {
      skipGroup('回归导出包清理读不回（提前收场）', ['清理回归导出的诊断包'], exportsEarly.note, 'no-basis');
    } else {
      record('清理回归导出的诊断包', exportsEarly.ok, exportsEarly.note);
    }
  }
  /* 批 AX（`T-STAYON-1`）：设备设置那一格也走同一条规矩——提前收场也要还原，并说出是哪条路径。 */
  const writesEarly = restoreDeviceWrites('early');
  if (writesEarly) {
    record('本轮写过的设备设置都还原成动笔前的原值（读回逐字相等）', writesEarly.ok,
      `提前收场路径补做的还原（${stopReason.slice(0, 24)}…）· ${writesEarly.note}`);
  }
  const imeEarly = restoreIme();
  if (imeEarly) console.log(`  · [还原·输入法] ${imeEarly.note}`);
  /* 批 AP：往 `/sdcard/Download/` 推的那枚 OCR 夹具也是**改过的外部状态**——提前收场同样要还原，
   * 而且只删本轮推上去的那一枚（原来就在场的不算我们造的，一条都不动）。 */
  const fixture = removeSafFixture();
  if (fixture.ran) console.log(`  · [还原·夹具] ${fixture.note}`);
  /* 批 AY：一致性那一格要在**汇总之前**进账，否则它自己会变成一条永久欠账（D5-T-292）。 */
  /* 批 AZ：焦点覆盖那一格同一条规矩（提前收场时只跑了半程的段名单照样要如实说"没读到"）。
   * 顺序按"后进账的先写"排：两格都必须在 `reconcile()` 之前，而锁各自钉自己那一对相邻行。 */
  bookAmooBridge();
  bookFocusCoverage('early');
  bookCaptureBooking();
  const v = reconcile({
    ran: results.map((r) => ({ title: r.name, ok: r.ok })),
    skippedDeclared: skippedGroups.flatMap((g) => g.judgments),
    stopReason,
  });
  /* 批 CF（**D5-T-317** 修法① / D7 `T-EARLY-CAUSE-BULK-1`）：提前收场时，后面那些格的代码根本没执行到，
   * 它们只会由 `reconcile()` 倒推成"未跑"——第十九轮的分档只数到 1 格、末行却是 123 条，差的 122 条
   * 谁也没宣布过。这里不逐格伪造宣布（那一批标题只能运行时算，台账的静态名单抠不出来——
   * 第一版那样写，`judgment-ids` 当场报"名单「v」抠不出来"，`cf-chain-ci-probe-full-1.txt` 有现场），
   * 而是把**一条回合级事实**交给分档：`{ early: true }` ⇒ `judgeCaptureAttribution` 把
   * `undeclaredNotRun` 的数归成一格「提前收场后整段未走」并报条数，于是分档与末行同数。
   * **不折进"那一步没做成"**：那是给没验证过的东西贴一个看起来像原因的标签。 */
  printRoundNotices(v, { early: true });
  console.log(`\n== 汇总（提前收场）==`);
  for (const l of formatReconcile(v, skippedGroups)) console.log(l.replace(/^== /, ''));
  process.exit(1);
}

/** 诊断包 zip 的唯一读器：**走中央目录（EOCD）**，并交出"读全了没有"。
 *  · **独立实现**，不 import `stepx/lib/diagnostics.js`——写包的人和验包的人共用一把尺子，
 *    就等于让它自己量自己（D3-D-045 给门禁定的同一条口径）；
 *  · 为什么不再顺序走本地文件头：`exec-out run-as cat` 在**非 root 真机**上会把大二进制**截短**
 *    （2026-11-13 真机轮实测：回执那枚包 35093 字节，拉回只有 9351），本地头走法在截断的缓冲上
 *    照样能解出**前几条**，于是"我这一侧没读全"被读成"包里少了一份"⇒ **产品假红**。
 *    中央目录在文件尾部，截断时必然读不到 ⇒ 这一侧的失效第一次有了自己的信号（`ok:false`）。
 *  · deflated 条目也解得开（`inflateRawSync`），不再默认引擎只写 STORED。
 */
function readZipCentral(buf) {
  const EOCD = 0x06054b50;
  let eocd = -1;
  const floor = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (i >= 0 && buf.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) {
    return { ok: false, reason: `前 ${buf.length} 字节里找不到中央目录结尾（EOCD）`, entries: [] };
  }
  const count = buf.readUInt16LE(eocd + 10);
  const cdOff = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let off = cdOff;
  for (let n = 0; n < count; n++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) {
      return { ok: false, reason: `第 ${n + 1} 条中央目录记录读不出（缓冲 ${buf.length} 字节）`, entries: [] };
    }
    const method = buf.readUInt16LE(off + 10);
    const size = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04034b50) {
      return { ok: false, reason: `${name} 的本地头不在缓冲内`, entries: [] };
    }
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    if (dataStart + size > buf.length) {
      return { ok: false, reason: `${name} 的 ${size} 字节数据越过缓冲末尾`, entries: [] };
    }
    const raw = buf.subarray(dataStart, dataStart + size);
    let data = raw;
    if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw);
      } catch (e) {
        return { ok: false, reason: `${name} 是 deflated 但解不开：${e.message}`, entries: [] };
      }
    } else if (method !== 0) {
      return { ok: false, reason: `${name} 用了不认识的压缩方式 ${method}`, entries: [] };
    }
    entries.push({ name, data });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return { ok: true, reason: `中央目录 ${count} 条逐条解出`, entries };
}

/** 顺序走本地文件头的旧读法只留给"数条目"这一件事，并且**必须先过中央目录完整性**——
 *  否则截断的缓冲会悄悄交出前几条（见上）。 */
function readStoredZip(buf) {
  const out = [];
  let off = 0;
  while (off + 30 <= buf.length && buf.readUInt32LE(off) === 0x04034b50) {
    const size = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.subarray(off + 30, off + 30 + nameLen).toString('utf8');
    const dataStart = off + 30 + nameLen + extraLen;
    out.push({ name, data: buf.subarray(dataStart, dataStart + size) });
    off = dataStart + size;
  }
  return out;
}

/** 一份文本是不是"整份可解析"：JSON 文档看整体，JSONL 逐行看。 */
function parsable(name, text) {
  if (name.endsWith('.jsonl')) {
    return text.split(/\r?\n/).filter((l) => l.trim()).every((l) => {
      try { JSON.parse(l); return true } catch { return false }
    });
  }
  try { JSON.parse(text); return true } catch { return false }
}

/** adb 的「设备没了」类错误（与"界面上没有那个东西"是两件事，C-030）。
 *  刻意写成 adb 的**原话**而不是宽泛的子串：设备自己的输出里也可能出现 offline / unauthorized
 *  这类词（引擎日志、权限卡文案），拿它判"掉线"会把一轮好跑作废。 */
const TRANSPORT_LOST = /device '(?:[^']+)' not found|(?:^|[:\s])device (?:offline|unauthorized)(?:$|[\s.,])|device not found|no devices\/emulators found|error: closed|error: no devices|cannot connect to adb|unable to connect to adb|adb server (?:version|is (?:not )?running)|couldn't connect to [\w.]+:5037/i;
let transportLost = false;

/** 认出来就当场中止：**掉线不是一条判据红，是整轮无效**。
 *  2026-10-27 真机取证时无线 adb 在第 ⑫ 步中途断开，之后每一条界面判据都红成
 *  "滑了 5 屏仍没看到…"（36 条红），看起来像产品全坏了，实际是工具已经摸不到设备。
 *  汇总里绝不能把"掉线后的连锁红"当成界面缺陷（D5-T-068）。 */
function guardTransport(text) {
  const s = String(text ?? '');
  if (!TRANSPORT_LOST.test(s) || transportLost) return false;
  transportLost = true;
  console.error(`\n[x] 设备连接中断（${serial}）：${s.trim().split(/\r?\n/).find(Boolean) || s}`);
  console.error('[x] 本轮到此作废——掉线之后的界面判据全部不可信，不进汇总、不当产品缺陷。' +
    '恢复：adb connect <序列号> 后整轮重跑（D5-T-068）');
  process.exit(2);
  return true;
}

/** 只把"adb 自己说的话"交给守卫：链路错误一律走 stderr；设备输出（stdout）不参与判定，
 *  避免产品文案里的相似词误杀整轮。 */
function guardFromError(e) {
  guardTransport(`${String(e?.stderr ?? '')}\n${String(e?.message ?? '').split(/\r?\n/).slice(0, 2).join('\n')}`);
}

/** 跑一条 adb 命令；返回 {code, out}，不抛（失败也是一条结论）。 */
function adb(args, timeoutMs = 60000, input) {
  try {
    const out = execFileSync(ADB, ['-s', serial, ...args], {
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
      ...(input === undefined ? {} : { input }),
    });
    return { code: 0, out: String(out) };
  } catch (e) {
    guardFromError(e);
    return { code: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') };
  }
}

/* ===================== 批 AP：SAF / DocumentsUI 面板的驱动与取证（T-PICKER-1） =====================
 * 这一段驱动的是**别人的 App**（`com.google.android.documentsui`），所以三条规矩与界面走查不同：
 *   ① 读不到面板树不等于面板上没有——过渡期 `uiautomator` 会回 `null root node`（本批实测：焦点还没
 *      落到 PickActivity 的那一刻，一次 dump 交回来的还是上一帧 App 的树），所以要 settle 重试；
 *   ② 认条目按 `content-desc` 前缀，不按 `text`（实测文件名住在 desc：`table-en.png, 14.94 kB, 07:54`；
 *      上一轮探针只按 text 找，把它读成了"不在"）；
 *   ③ 系统级授权按钮**一次都不点**（授权主体是人，C-092）——看到就停在 `unauthorized` 那一档；
 *      每一次点面板节点的落点与 desc 都记进 `safTaps`，让"没点过授权"这件事有证据而不是承诺。
 * 失败归因全部走 `device-guard.judgeExternalPanelStep` 的六种落点，来历标签由
 * `mapPanelStepCause` 从 `PANEL_STEP_CAUSES` 那张表查——脚本这一层不自己发明说法（C-036）。 */
/* 面板的包名**不是一台机器的事实**（2026-11-04 在真机上读焦点才发现的）：模拟器（Google APIs 镜像）
 * 是 `com.google.android.documentsui`，真机 PZ261A 是 `com.android.documentsui`。之前写死成前者，
 * 真机上**面板明明起来了也会被读成"没起来"**——所以按名单认，名单里每个都登记了出处。
 * 2026-11-26 同一台真机换成了 OEM 选择器 `com.stepos.filemanager.picker.ExternalFilePickerActivity`：
 * 文件名住在 `text`、标记文本也不同（`选择文件 / 搜索`），因此另配 `oemMarkers` 与 text 回退。 */
const PANEL_PKGS = ['com.google.android.documentsui', 'com.android.documentsui', 'com.stepos.filemanager'];
const isPanelFocus = (line) => PANEL_PKGS.some((p) => String(line ?? '').includes(p));
const panelPkgOf = (line) => PANEL_PKGS.find((p) => String(line ?? '').includes(p)) ?? '';
/* 夹具在设备上**每轮换一个唯一名字**：OEM 选择器按日期/媒体行分组，而仓里这张夹具的 mtime 是
 * 2026-11-03 —— 复用 `table-en.png` 时它会被归进「11月3日」组，当前可视树里根本没有它，
 * `pickPanelTarget` 只能报"没找到"（2026-11-26 真机轮 action-missing 的根因）。
 * 名字还必须**短**：OEM 卡片对长名做中间截断（`table-en-ma…0261126.png`），startsWith 会落空；
 * `t-<base36 毫秒>.png` 约 11 字符，卡片完整显示。唯一名字 + 推送后 touch + 媒体行清理
 * （见 removeSafFixture）让它在「今天」第一屏可见。 */
const safDeviceName = `t-${Date.now().toString(36)}.png`;
const SAF_FIXTURE = {
  name: safDeviceName,
  host: path.join(ANDROID_DIR, 'emulator/fixtures/ocr/table-en.png'),
  device: `/sdcard/Download/${safDeviceName}`,
  /* 这两个标志性文本在**两台机器上都实测过**：模拟器 `PZ261A-API36`（原始树 android/build/ap-panel-tree-1.xml，
     27,263 字节，含 `打开文档 / 显示根目录 / 搜索`）与真机 PZ261A（2026-11-04，树 45,740 字节，
     含 `显示根目录 / 搜索`，**没有** `打开文档`——它那一屏的标题是 `最近`）。
     ⇒ 表里只留**两边都在**的这两条；`打开文档` 是那一版模拟器的标题，不许当通用凭据。
     少一个 ⇒ `panel-changed`（归因给那个 App 的界面），全少 ⇒ `panel-unrecognized`，都不许指产品。 */
  markers: ['显示根目录', '搜索'],
  /* OEM 文件管理器（`com.stepos.filemanager.picker.ExternalFilePickerActivity`，2026-11-26 实测）：
   * 标题是「选择文件」、有「搜索」，没有 DocumentsUI 的「显示根目录」。标志按面板包名选，
   * 不是把所有机器的标题拼成一张更大的表（那会让一台机器的标题在另一台上永远算 panel-changed）。 */
  oemMarkers: ['选择文件', '搜索'],
  /* 夹具是一张 4 行 × 3 列的确定性格子表（System.Drawing 现画，sha 见下）：
     判据只要"结构读得出"，识别质量归人眼（T-PICKER-1 约束第 3 条）。 */
  /* 夹具的表形以**设备读数**为准：2026-11-04 真机预览读到「3 列 × 3 行 · 没有未确认的格」
     （生成器当时按"4 行（含表头）× 3 列"画的，那一句没在设备上核过）。这两个数**不进任何判据**
     ——识别质量归人眼（T-PICKER-1 约束第 3 条），它们只是给读日志的人对形状用。 */
  expectRows: 3, expectCols: 3,
  tokens: ['STORE', 'SHANGHAI', '110'],
};
let safPushed = false;   // 本轮推上去的 ⇒ 每条退出路径都要删掉（只写回不算还原干净）
const safTaps = [];      // 每次点面板的 {x, y, desc, 是不是授权} —— D-141 的证据
/* 第 ⑮ 段切页那两下的读数（w37 之后补）：点了几下、读树空了几帧。这两件事分开记，
 * 因为"没切到「分析」页"那句话背后可能是**帧是空的**（采不到）也可能是**点了没换页**（动线）。 */
const safNav = { taps: 0, emptyFrames: 0, landings: [], profile: null, effect: null, tapEffect: null };
/* 批 BD（**D5-T-311** / D7 `T-NAV-TARGET-IDENT-1`）：第 ⑮ 段要点的那一颗导航**叫什么**，
 * 定义在这里一处——两处 `tapNodeLogged` 用它当查找词，落点判据又用它当身份基准。
 * 分成两份字面量的话，"改天导航文案换了"就会出现"点的是新词、比的是旧词"那种假不符
 * （同一件事两处权威，**C-104** 那一族）。 */
const NAV_TARGET = '分析';
const IMPORT_ENTRY_LABEL = '导入文件';
/* 批 BF（真机 UI 走查 **P0-① / 清单 B-3**，新格 **`D-151`**）：设置页上那几枚**动作**按钮的名字，
 * 一处定义——`D-151` 拿它们当"要查可点框的那几颗"的名单，界面文案一改，查找词与判据基准不会分家
 * （**C-104** 同一族：两份字面量＝两份权威）。
 * 2026-11-27：旧「刷新」已随引擎卡退役，名单改为当前仍存在的
 * 「自证接入 / 清除识别原图 / 导出诊断包」三颗；第 ⑭ 步分三帧核对。 */
const SETTINGS_ACTION_LABELS = [
  '清除识别原图',
  '导出诊断包',
];

/** 面板那一侧的 adb：失败是**读数**（这一格没采到），不该被当成 adb 掉线把整轮判废。
 *  所以这一条不经 `guardFromError`——那条通道是为本应用界面的传输故障准备的。 */
function panelAdb(args, timeoutMs = 60000) {
  try {
    const out = execFileSync(ADB, ['-s', serial, ...args], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 });
    return { code: 0, out: String(out) };
  } catch (e) {
    return { code: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') + String(e.message ?? '') };
  }
}

/** 当前焦点窗口那行原话（`mCurrentFocus=Window{… 包名/Activity}`）——面板身份的唯一凭据。 */
function focusLine() {
  const r = panelAdb(['shell', 'dumpsys', 'window'], 90000);
  const hit = (r.out || '').split(/\r?\n/).find((l) => l.includes('mCurrentFocus'));
  return (hit ?? '').trim();
}

/** 把夹具推进设备的公共下载目录并让媒体库认它。原来就在场 ⇒ 不算本轮造的，不删。 */
function pushSafFixture() {
  if (!fs.existsSync(SAF_FIXTURE.host)) return { ok: false, why: `夹具不在仓里（${path.relative(ROOT, SAF_FIXTURE.host)}）` };
  const before = panelAdb(['shell', 'ls', SAF_FIXTURE.device], 30000);
  const existedBefore = before.code === 0 && !/No such file|not found/i.test(before.out);
  const pushed = panelAdb(['push', SAF_FIXTURE.host, SAF_FIXTURE.device], 120000);
  if (pushed.code !== 0) return { ok: false, why: `adb push 没成：${pushed.out.slice(0, 80)}` };
  /* push 保留夹具的旧 mtime（11-03）⇒ OEM 选择器会把它放到旧日期组；touch 成"现在"再扫描。 */
  panelAdb(['shell', 'touch', SAF_FIXTURE.device], 30000);
  safPushed = !existedBefore;
  panelAdb(['shell', 'am', 'broadcast', '-a', 'android.intent.action.MEDIA_SCANNER_SCAN_FILE',
    '-d', `file:${SAF_FIXTURE.device}`], 60000);
  return { ok: true, existedBefore, bytes: fs.statSync(SAF_FIXTURE.host).size };
}

/** 还原本轮推上去的那一枚：只删自己造的；删不动就说出来，别让它安静长在测试机上。 */
/* ---------------- 批 AX（D7 `T-STAYON-1`，立案 D5-T-284）：设备设置写的备份 / 还原 / 读回 ----------------
 * 名单只住这一处，且**按"驱动发出的每一条写"清点**——不按"对象像不像数据"分类。
 * 立案那一轮的原话：`svc power stayon true` 写了 `global/stay_on_while_plugged_in`，跑完留在 15 上，
 * 而历轮产物里从来没有这一键的备份读数（`grep -l stayon android/build/*.txt` 空）。
 *
 * 批 CP 的收口方式改了：这里**不再抄一份"候选面清单"**（那是一处会漂的第二答案：加了新写而清单没改，
 * 谁也不会红）。完整性改由机器判——每个写点必须带一处 `WRITE:<机制>` 行内标记，
 * 由 ci-probe 的 `device-write-roster-parity` 逐处清点：没标记得分、标记指向不存在的机制得分、
 * 机制自己少了还原那一半也得分。今天驱动真正发过的写只有两种机制：
 * `roster`（本名单，备份→写→每条退出路径写回→读回逐字比）与 `audio`（静音计划，同一套形状）。
 * 另有一类 `action`（临时解除键遮罩）：没有持久状态可还原，但它对设备动过手，也要被点名。 */
const DEVICE_WRITES = [
  {
    id: 'stayon',
    table: 'global',
    key: 'stay_on_while_plugged_in',
    writeArgv: ['shell', 'svc', 'power', 'stayon', 'true'],
    /* 还原按动笔前读到的那一串**逐字**写回。`null` 是"这台机器本来没写过这一键"这一**读数**，
     * 那时退回 `svc power stayon false`（这一键的默认形状），不是我们猜的一个值。 */
    restoreArgv: (original) => (original === null
      ? ['shell', 'svc', 'power', 'stayon', 'false']
      : ['shell', 'settings', 'put', 'global', 'stay_on_while_plugged_in', String(original)]),
  },
  /* 批 CV（2026-11-15，**D5-T-426**）：三项动画缩放置 0。
   * 为什么它属"设备写"而不属"UI 判据的事"：冻结判据拿**整屏像素哈希**当"内容变了"的证据，
   * 而屏上任何动画（壁纸/时钟/进度指示/流式光标）都会让截图每帧变、树却静止 ⇒ 被误记成采集失效。
   * 现读实测（静止的启动器屏连拍 5 组：截图 5 种哈希、树 2 种，按驱动口径 3 对相邻组会被判冻结
   * ⇒ 该判据存在系统性假阳，`android/build/cu-freeze-probe.txt`）。
   * 把动画关掉，像素信号才谈得上可用；而"关掉"本身是**可还原的设备设置**，
   * 所以走本名单的「读原值 → 落盘 → 写 → 每条退出路径写回 → 读回逐字比」那一套，不另开机制。
   * `original === null`（这台机器本来没写过这一键）⇒ 还原用 `settings delete`，
   * 与 `stayon` 那格"退回该键的默认形状"同一个口径：`null` 是读数，不是我们猜的值。 */
  {
    id: 'anim-window',
    table: 'global',
    key: 'window_animation_scale',
    writeArgv: ['shell', 'settings', 'put', 'global', 'window_animation_scale', '0'],
    restoreArgv: (original) => (original === null
      ? ['shell', 'settings', 'delete', 'global', 'window_animation_scale']
      : ['shell', 'settings', 'put', 'global', 'window_animation_scale', String(original)]),
  },
  {
    id: 'anim-transition',
    table: 'global',
    key: 'transition_animation_scale',
    writeArgv: ['shell', 'settings', 'put', 'global', 'transition_animation_scale', '0'],
    restoreArgv: (original) => (original === null
      ? ['shell', 'settings', 'delete', 'global', 'transition_animation_scale']
      : ['shell', 'settings', 'put', 'global', 'transition_animation_scale', String(original)]),
  },
  {
    id: 'anim-animator',
    table: 'global',
    key: 'animator_duration_scale',
    writeArgv: ['shell', 'settings', 'put', 'global', 'animator_duration_scale', '0'],
    restoreArgv: (original) => (original === null
      ? ['shell', 'settings', 'delete', 'global', 'animator_duration_scale']
      : ['shell', 'settings', 'put', 'global', 'animator_duration_scale', String(original)]),
  },
]
const deviceWritesBackupFile = path.join(ANDROID_DIR, 'build',
  `device-writes-before-${serial.replace(/[^A-Za-z0-9._-]/g, '_')}.json`)
const deviceWriteEntries = []
const restoredOnPaths = []
let deviceWritesApplied = false
let deviceWritesRestored = false

/** `settings get` 的三态：读到值 / 读到"没写过"（设备打印 `null`）/ **根本没读到**（命令失败或空输出）。 */
function readDeviceSettingValue({ table, key }) {
  const r = adb(['shell', 'settings', 'get', table, key], 30000)
  const out = String(r.out ?? '').trim()
  if (r.code !== 0 || out === '') return { read: false, value: undefined }
  return { read: true, value: out === 'null' ? null : out }
}

/** 动笔前先读原值并落盘，然后才写。**读不到的键不去写**（那条老规矩在这一族同样成立）。 */
function backupAndApplyDeviceWrites() {
  for (const w of DEVICE_WRITES) {
    const before = readDeviceSettingValue(w)
    deviceWriteEntries.push({
      id: w.id, table: w.table, key: w.key,
      read: before.read,
      original: before.read ? before.value : undefined,
      restoreArgv: before.read ? w.restoreArgv(before.value) : [],
      backupFile: path.relative(ROOT, deviceWritesBackupFile),
      restoreAttempted: false, readback: undefined, readbackMissing: true,
    })
    if (!before.read) continue
    adb(w.writeArgv, 30000) // WRITE:roster
    deviceWritesApplied = true
  }
  fs.writeFileSync(deviceWritesBackupFile, JSON.stringify({
    at: new Date().toISOString(), serial,
    entries: deviceWriteEntries.map((e) => ({ id: e.id, table: e.table, key: e.key, original: e.original, restoreArgv: e.restoreArgv })),
  }, null, 1))
  const receipt = judgeDeviceWriteBackup({ entries: deviceWriteEntries, minEntries: DEVICE_WRITES.length })
  const readList = deviceWriteEntries.map((e) => `${e.key}=${e.read ? (e.original === null ? '（没写过）' : e.original) : '（读不到）'}`).join(' ')
  record('本轮写过的设备设置在动笔前都读到原值并落盘备份', receipt.ok,
    `${receipt.bad.length ? receipt.bad.join('；') : `名单 ${deviceWriteEntries.length} 格 · 原值 ${readList || '（无）'}`}${deviceWritesApplied ? '' : ' · 一次都没写成（读不到的键不去写，见上面点名）'} · 备份 ${path.relative(ROOT, deviceWritesBackupFile)}`)
}

/**
 * 还原 = 写回备份 + **读回逐字核对**（只写回不算还原干净），并在台账上说出走的是哪条退出路径。
 * 一条都没写过（`deviceWritesApplied` 为假）时返回 `null` —— 那种轮次不该有一条"还原成功"的绿。
 */
function restoreDeviceWrites(pathLabel) {
  if (!deviceWritesApplied || deviceWritesRestored) return null
  for (const e of deviceWriteEntries) {
    if (!e.read || e.restoreArgv.length === 0) continue
    adb(e.restoreArgv, 30000) // WRITE:roster
    e.restoreAttempted = true
    const after = readDeviceSettingValue(e)
    if (after.read) { e.readback = after.value; e.readbackMissing = false }
  }
  deviceWritesRestored = true
  restoredOnPaths.push(pathLabel)
  return judgeDeviceWriteRestore({ entries: deviceWriteEntries.filter((e) => e.read), restoredOnPaths })
}

/* 软输入法会改写 ASCII 标点（2026-11-22 模拟器实测：`,`→`，`、`-`→`－`、`_`→`＿`，还丢字），
 * 夹具被注成 1 列、报告与追问随后全被下游判成产品红。打字前关掉、收尾还原；
 * 没关掉也不静默——打字那一格另有逐字读回校验，对不上就按未跑/作废宣布。 */
let imeState = null;
const readIme = () => String(adb(['shell', 'settings', 'get', 'secure', 'default_input_method'], 30000).out || '').trim();
const readSystemLocales = () => String(adb(['shell', 'settings', 'get', 'system', 'system_locales'], 30000).out || '').trim();
function disableImeForTyping() {
  /* 2026-12-02 专用 AVD 实测：中文 locale 下 LatinIME 子类型把 `_`→`＿`、字母折成中文
   * （`a_b_c`→`啊＿不＿`）；而把 IME 全关后 classic EditText 收得到硬件键、**Compose 输入框收不到注入**
   * （同一张 AVD 上 D-134 红、D-160 的会话里出现全角下划线）。
   * 修法：run-check 在 AVD 上把 LatinIME 的选中子类型钉到 English (US)（ASCII），并写
   * `global di_ime_ascii=1`；这里见标记就**保留** IME——既不转全角，也保住 Compose 的输入连接。
   * 中文 locale（真机 Sogou 等）仍按原路全关。 */
  const asciiMarker = emulatorMode
    && String(adb(['shell', 'settings', 'get', 'global', 'di_ime_ascii'], 30000).out || '').trim() === '1';
  const selectedSubtype = String(adb(['shell', 'settings', 'get', 'secure', 'selected_input_method_subtype'], 30000).out || '').trim();
  const imeList = asciiMarker ? String(adb(['shell', 'ime', 'list', '-a'], 60000).out || '') : '';
  const enUs = asciiMarker ? imeList.match(/mSubtypeId=([1-9]\d*) [^\n]*mSubtypeLocale=en_US [^\n]*mSubtypeHashCode=(\d+)/) : null;
  if (asciiMarker && (!enUs || selectedSubtype !== enUs[2])) {
    return {
      ok: false,
      note: `di_ime_ascii=1 但当前子类型不是 English (US)（selected=${selectedSubtype || '读不到'} · en_US=${enUs?.[2] ?? '未注册'}）：标记已漂移，禁止用坏输入继续取证`,
    };
  }
  const asciiPinned = asciiMarker && Boolean(enUs) && selectedSubtype === enUs[2];
  const locales = readSystemLocales();
  if (asciiPinned || /^en(?:[-_]|$)/i.test(locales)) {
    imeState = {
      ids: [],
      note: asciiPinned ? 'di_ime_ascii=1（专用 AVD 已钉 en_US 子类型）' : `system_locales=${locales}（ASCII 输入法，保持启用）`,
    };
    return { ok: true, note: `${imeState.note}：不关 IME（关了 Compose 输入框收不到注入）` };
  }
  /* 只关当前那一个会把**回退 IME**（这里是一枚 TTS Voice IME）顶上来：它同样会弹键盘、
   * 同样把 ASCII 标点注坏，还在追问段把按钮盖住（2026-11-22 第 12 轮实抓）。
   * 所以连着关，直到没有默认 IME 或关不动为止；收尾按名单全部还原。 */
  const ids = [];
  let cur = readIme();
  for (let i = 0; i < 3 && cur && !/^null$/i.test(cur); i++) {
    adb(['shell', 'ime', 'disable', cur], 30000); // WRITE:ime
    ids.push(cur);
    const after = readIme();
    if (after === cur) break;
    cur = after;
  }
  imeState = ids.length ? { ids } : null;
  return ids.length
    ? { ok: true, note: `关掉输入法 ${ids.join(' → ')}（收尾全部还原）` }
    : { ok: false, note: '读不到当前输入法：未关（打字前仍按读回逐字校验兜底）' };
}
function restoreIme() {
  if (!imeState) return null;
  const ids = imeState.ids;
  const skippedNote = imeState.note;
  imeState = null;
  if (!ids.length) return { ok: true, note: skippedNote ? `未改动（${skippedNote}）` : '未改动' };
  for (const id of ids) adb(['shell', 'ime', 'enable', id], 30000); // WRITE:ime
  adb(['shell', 'ime', 'set', ids[0]], 30000); // WRITE:ime
  const after = readIme();
  return { ok: after === ids[0], note: after === ids[0] ? `输入法已还原为「${ids[0]}」` : `输入法没还原成原值（期望「${ids[0]}」，现读「${after}」）` };
}

/* 崩溃 / 异常退出这两条路也要还原：Node 退出前同步兜一次（`adb()` 本来就是同步 execFileSync）。
 * 已经还原过就什么都不做——重复写回不是"更保险"，是把一台已经回到原样的机器再改一遍。 */
process.on('exit', () => {
  try { const im = restoreIme(); if (im) console.log(`  [还原兜底] 输入法：${im.note}`) } catch {}
  if (!deviceWritesApplied || deviceWritesRestored) return
  try {
    const v = restoreDeviceWrites('exit-fallback')
    console.log(`  [还原兜底] 设备设置写：${v ? v.note : '（没走到）'}`)
  } catch {
    console.log('  [还原兜底] 设备设置写：兜底这次自己抛了——这一轮的去留要人工核对备份文件')
  }
})

function removeSafFixture() {
  if (!safPushed) return { ran: false, note: '本轮没推夹具（或那枚本来就在）⇒ 没有本轮新增要删' };
  const rm = panelAdb(['shell', 'rm', '-f', SAF_FIXTURE.device], 30000);
  const gone = panelAdb(['shell', 'ls', SAF_FIXTURE.device], 30000);
  const clean = rm.code === 0 && /No such file|not found/i.test(gone.out);
  /* 媒体行也删：OEM 选择器按媒体行分日期组，留下旧行会在「今天」里长一条死条目。
   * 按唯一名查出 `_id` 再按 URI 删（`--where _display_name='…'` 会被设备 shell 拆词，
   * 2026-11-26 实测报 `Invalid token en`）。 */
  const q = panelAdb(['shell', `content query --uri content://media/external/images/media --projection _id:_display_name | grep -F '${SAF_FIXTURE.name}'`], 30000);
  const mid = (q.out.match(/_id=(\d+)/) ?? [])[1];
  if (mid) panelAdb(['shell', `content delete --uri content://media/external/images/media/${mid}`], 30000);
  safPushed = false;
  return { ran: true, ok: clean, note: clean ? `本轮推的 ${SAF_FIXTURE.name} 已删掉` : `删不掉：${(rm.out || '').slice(0, 60)}` };
}

/** settle 重试读面板树：读到为止，读不到就把"试了几次"交出去（`unreadable` 那一档要这个数）。 */
function panelDumpSettled(wantPkg = PANEL_PKGS.find((p) => focusLine().includes(p)) ?? PANEL_PKGS[0], tries = 4) {
  for (let i = 1; i <= tries; i++) {
    const d = panelAdb(['shell', 'uiautomator', 'dump', '/sdcard/panel.xml'], 60000);
    const xml = panelAdb(['shell', 'cat', '/sdcard/panel.xml'], 60000).out || '';
    const readable = d.code === 0 && xml.length > 400 && !/null root node/i.test(xml)
      && xml.includes(`package="${wantPkg}"`);
    if (readable) return { readable: true, xml, tries: i };
    execFileSync('sleep', ['1.5']);
  }
  return { readable: false, xml: '', tries };
}

/** 点面板上的一格，并把落点记进 tap 清单（授权针由纯层先判，走到这里的一定不是授权按钮）。 */
function tapPanel(x, y, desc) {
  safTaps.push({ x, y, desc });
  panelAdb(['shell', 'input', 'tap', String(x), String(y)], 30000);
}

/**
 * 走一遍"图片识别"的端到端：App 点入口 ⇒ 面板起来 ⇒ 认到夹具 ⇒ 点它 ⇒ URI 交回 App ⇒
 * 识别预览 ⇒ 确认 ⇒ 库里多一份数据集。每一步都只**交读数**，落点由 `judgeExternalPanelStep` 定。
 */
async function runSafOcrFlow() {
  const seen = { markers: [], taps: safTaps.length };
  const idsBefore = new Set();
  const push = pushSafFixture();
  if (!push.ok) return { panelUp: false, code: 'not-attempted', note: push.why, seen, listAfter: null };
  /* 入口在数据集页，而上一段（设置页走查）结束时界面停在设置页：先切回数据集页。
   * 这一下点击本身也要留读数：`w37` 的现场是**空的**（两条带什么都没抄到），而 2026-11-04
   * 在真机上重放同一条动线（冷启动 → 设置 → 数据集）**一次就到位、2 秒内副标题和入口都在** ⇒
   * 更像"那一刻的帧是空的/半帧"，而不是导航坏了。所以先 settle 读到帧为止，读数记
   * `safNav`（点了几下、读树空了几帧），**不许把"帧读不到"写成"没切到页"**。 */
  const settleDump = async (tries = 3, gapMs = 900) => {
    let x = ''
    for (let i = 0; i < tries; i++) {
      x = uiDump()
      if (x && x.length > 400) return x
      safNav.emptyFrames += 1
      await new Promise((r) => setTimeout(r, gapMs))
    }
    return x
  }
  let app = await settleDump()
  /* T-TAP-EFFECT-COMMON-1：点前帧留档，与 400ms 后帧成对（与 D-075 那一颗同节拍）。 */
  const navBefore = app
  /* 每一次切页点击都记下**它自己落在哪**（批 AV / D5-T-280）：`bottom: true` 取的是全帧同名命中里
   * y 最大的那颗，所以"点了底部导航"与"点了同名的别的东西"以前在产物里长成一个样。 */
  const nav1 = tapNodeLogged(app, NAV_TARGET, { bottom: true, upToClickable: true })
  if (nav1.ok) { safNav.taps += 1; safNav.landings.push({ y: nav1.tapped.y, hits: nav1.hits, clickable: nav1.node.clickable, clickableAncestor: nav1.node.clickableAncestor, redirected: nav1.redirected, intendedY: nav1.node.y, tappedText: nav1.tappedIdentity?.text ?? null, tappedDesc: nav1.tappedIdentity?.desc ?? null, tappedRid: nav1.tappedIdentity?.rid ?? null, tappedClass: nav1.tappedIdentity?.class ?? null, tappedSub: nav1.tappedIdentity?.sub ?? null }) }
  /* 批 BI（**D7 `T-NAV-TAP-NOOP-1`**）：点完先**连采两帧**，再来谈"到没到这一页"。
   * 旧形状是等 1400ms 采一次 ⇒ "页面没换"与"页换了、顶栏副标题还在路上"在产物里是同一句话，
   * 而那正是本轮要分开的两条候选。现在短帧约 400ms、长帧约 1600ms，**两帧都真采到**才有资格
   * 说"没换页"（判定在纯层 `judgeNavFrameEffect`，这里只交原料）。
   * 这两次采样**不重试**：一帧空就记 `captured:false`，让那一格落到 `unreadable`——
   * 用 `settleDump` 的三轮补采去凑一个"采到了"，等于把"没采到"洗成"采到了再说"（EX-11 第 6 步同口径）。
   * 下游 `app` 仍然要有帧可用，所以两帧都没采到时才回落到 `settleDump()`——
   * 那是给**后续动线**的韧性，不是给这一格的凭据。 */
  await new Promise((r) => setTimeout(r, 400));
  const navFrameNear = uiDump();
  await new Promise((r) => setTimeout(r, 1200));
  const navFrameLate = uiDump();
  const nearCaptured = typeof navFrameNear === 'string' && navFrameNear.length > 400 && !captureFailed();
  const lateCaptured = typeof navFrameLate === 'string' && navFrameLate.length > 400 && !captureFailed();
  if (!nearCaptured) safNav.emptyFrames += 1;
  if (!lateCaptured) safNav.emptyFrames += 1;
  safNav.effect = judgeNavFrameEffect({
    near: navFrameNear,
    late: navFrameLate,
    anchor: anchorText('datasets-subtitle'),
    nearCaptured,
    lateCaptured,
    /* 「两帧逐字相同」要与「没换页」分开交：它同时是"内容真没动"与"无障碍树冻结"的形状
     * （D3-D-046 那一族），由纯层写进 note，不由这里替产品下结论。 */
    framesIdentical: nearCaptured && lateCaptured ? navFrameNear === navFrameLate : null,
  });
  /* 同节拍"变没变"（T-TAP-EFFECT-COMMON-1）：与 D-153 用的是**同一次点击**的前后帧——
   * 点前帧=navBefore，点后帧=400ms 那一帧（near）。判词只交形状，根因另立。 */
  safNav.tapEffect = judgeTapEffectPair({ before: navBefore, after: navFrameNear, afterCaptured: nearCaptured });
  console.log(`  · [同节拍对照] 导航(设置→数据集)=${safNav.tapEffect.state}：${safNav.tapEffect.note}（D-153 的 near/late 见下一段读数，与这一格同一次点击）`)
  /* 被点那一颗的可点性画像（候选(a) 与"它当时被禁用"那两条支的专属读数）。
   * 取 `nav1.node`——那是**改点之前**命中的那颗，`redirected` 才是我们实际把点挪到第几层；
   * 两个都要交，否则"点的是不可点的文字子节点"会被读成"点的是可点的导航行"（**D5-T-311** 同一课）。 */
  safNav.profile = judgeTapTargetProfile({
    target: nav1.ok ? nav1.node : null,
    redirected: nav1.ok ? nav1.redirected : 0,
    hits: nav1.ok ? nav1.hits : null,
    label: NAV_TARGET,
  });
  app = lateCaptured ? navFrameLate : await settleDump();
  /* 「到没到这一页」要先于「找不找得到那颗按钮」（w33 学的）：那一轮只留下一句"没滑进屏"，
   * 于是**没切到页**与**切到了但入口在视口之外**这两种形状在产物里长成一个样——而它们的修法
   * 一个是导航、一个是滚动，混在一起就只能猜。页身份按**顶栏副标题**认：它住在不滚动的
   * header 里，视口滚到哪儿都在（`AppRoot.kt` 的 `PageMeta`），不像列表里的按钮会被滚走。
   * 一次没读到就再点一次底部导航（点空、帧慢了都算这一档），两次之后仍未到才许说"没到"。 */
  /* 现场还要再多一格：只说"没读到副标题"仍然分不开**底部导航不在这一屏**（被二级页 / 对话框占了）
   * 与**导航在、但点下去没换页**。按 `bounds` 各取上下两条带的文本（顶栏 ≤13%、底部 ≥82%），
   * 读得到什么就抄什么——不把"我猜是弹窗"写进产物（C-106：文案只描述形状，因果由状态承担）。 */
  const bandTexts = (xml, fromRatio, toRatio, cap = 3) => {
    const out = []
    for (const m of String(xml).matchAll(/text="([^"<>]{1,30})"[^>]*bounds="\[\d+,\d+\]\[\d+,(\d+)\]"/g)) {
      const yBottom = Number(m[2]) / Math.max(1, size.h)
      const t = m[1].trim()
      if (t && yBottom >= fromRatio && yBottom <= toRatio) out.push(t)
      if (out.length >= cap) break
    }
    return out
  }
  let onPage = app.includes(anchorText('datasets-subtitle'));
  if (!onPage) {
    const again = await settleDump()
    const nav2 = tapNodeLogged(again, NAV_TARGET, { bottom: true, upToClickable: true })
    if (nav2.ok) { safNav.taps += 1; safNav.landings.push({ y: nav2.tapped.y, hits: nav2.hits, clickable: nav2.node.clickable, clickableAncestor: nav2.node.clickableAncestor, redirected: nav2.redirected, intendedY: nav2.node.y, tappedText: nav2.tappedIdentity?.text ?? null, tappedDesc: nav2.tappedIdentity?.desc ?? null, tappedRid: nav2.tappedIdentity?.rid ?? null, tappedClass: nav2.tappedIdentity?.class ?? null, tappedSub: nav2.tappedIdentity?.sub ?? null }) }
    await new Promise((r) => setTimeout(r, 1600));
    app = await settleDump()
    onPage = app.includes(anchorText('datasets-subtitle'));
  }
  const topBand = bandTexts(app, 0, 0.13)
  const bottomBand = bandTexts(app, 0.82, 1)
  /* 回顶再找：那颗入口排在**这一页最上面**（`DatasetsScreen.kt` LazyColumn 的第 2 个 item，紧跟
   * 搜索框与「导入一份表格」），而 `reveal` 只会把内容往上推——前面第 ⑧–⑬ 段在这同一页里
   * 早把视口压到底，再往下扫 4 次也扫不到头上那一格。这正是 `revealTop` 立案时量过的形状
   * （「整页最上面——一屏到不了」，批 Y 之后 D-082 那一簇同根）。 */
  if (onPage) app = await revealTop({ ratio: 0.6, maxSwipes: 12 });
  /* 语言这一格是**用户选的**那两档之一——这里按夹具的形状挑「英文 / 数字」，不是替产品猜。
   * 点它的时机挪到回顶**之后**：它和入口住在同一个 item 块里，回顶前那一帧根本没有它。 */
  const lang = tapNode(app, anchorText('ocr-lang-latin'));
  const entryFrame = onPage
    ? await reveal(anchorText('ocr-image-entry'), { exact: false, maxSwipes: 4, ratio: 0.25 })
    : app;
  const entry = findNodes(entryFrame, anchorText('ocr-image-entry'), { exact: false })[0]
    ?? findNodes(app, anchorText('ocr-image-entry'), { exact: false })[0];
  /* 那两下点击落在哪儿（批 AV / **D5-T-280**）：`导航点过 2 次` 只说"有东西被点过"，
   * 说不出点中的是不是底部导航那一颗——这一格把每一下自己的 y / 屏高占比交出来。 */
  /* 屏高**量不到**时交 0，让纯层那档 `unreadable` 真的可达（批 AX / `T-SCREENH-1`）：
   * `screenSize()` 现在仍给兜底尺寸（滑动量要有个数才发得出去），但 `measured: false` 时
   * 不许拿它去算"带内/带外"这种结论。 */
  const navLand = judgeNavTapLanding({ landings: safNav.landings, count: safNav.taps, screenH: size.measured ? size.h : 0, wantLabel: NAV_TARGET });
  if (!entry) {
    return {
      panelUp: false, code: 'not-attempted', focus: focusLine(),
      /* 两种形状各说各的话——读的人不必再猜是导航没成还是滚动没成。 */
      note: onPage
        ? `已在「分析」页（顶栏读到「${brief(topBand.join(' / '), 44)}」）·回顶后再往下扫 4 次仍没把「${anchorText('ocr-image-entry')}」采进帧：面板根本没起来`
        : `没切到「分析」页（两次点底部「${NAV_TARGET}」都没读到顶栏副标题）·顶栏读到「${brief(topBand.join(' / '), 44) || '（没有文本节点）'}」·底部那条带读到「${brief(bottomBand.join(' / '), 44) || '（没有文本节点）'}」·${navLand.note}·「${anchorText('ocr-image-entry')}」所在那一屏没出现：面板根本没起来`,
      seen, listAfter: null, lang, landing: navLand, profile: safNav.profile, effect: safNav.effect,
    };
  }
  /* CT-0a-D：这一格问的是"导入之前本机权威里有几份"。换面前这里打 `insight_list_datasets`，
   * 答的是引擎那一侧的临时副本——归属基线拿副本当依据，后面就只可能清理"这之后新出现的副本编号"，
   * 与沙箱里真正新增的那枚对不上（`D5-T-359` 那一族的另一面）。 */
  const idsRaw = sandboxInventory();
  (idsRaw.ids ?? []).forEach((id) => idsBefore.add(id));
  adb(['shell', 'input', 'tap', String(entry.x), String(entry.y)], 30000);
  await new Promise((r) => setTimeout(r, 2500));
  const focus = focusLine();
  const panelUp = isPanelFocus(focus);
  const panelPkg = panelPkgOf(focus);
  const markers = panelPkg === 'com.stepos.filemanager' ? SAF_FIXTURE.oemMarkers : SAF_FIXTURE.markers;
  const allowText = panelPkg === 'com.stepos.filemanager';
  let picked = panelUp ? panelDumpSettled(panelPkg || undefined) : { readable: false, xml: '', tries: 0 };
  let target = picked.readable
    ? pickPanelTarget({ xml: picked.xml, wantName: SAF_FIXTURE.name, allowText })
    : { found: false, authHit: '', x: -1, y: -1, desc: '', via: '' };
  const markSeen = () => {
    seen.markers.length = 0;
    if (picked.readable) for (const m of markers) if (picked.xml.includes(m)) seen.markers.push(m);
  };
  markSeen();
  /* OEM 选择器刚打开时列表可能还没加载完（文件在「今天」组，帧先到、条目后到）：
   * 取不到就再读 2 帧，每帧等 700ms；只重读面板树，不重发任何点击。 */
  for (let i = 0; i < 3 && picked.readable && !target.found && !target.authHit; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const retry = panelDumpSettled(panelPkg || undefined, 2);
    if (!retry.readable) continue;
    picked = retry;
    target = pickPanelTarget({ xml: picked.xml, wantName: SAF_FIXTURE.name, allowText });
    markSeen();
  }
  const grantNeeded = Boolean(target.authHit);
  const actionDone = Boolean(target.found);
  if (actionDone) tapPanel(target.x, target.y, target.desc);
  /* 交回 App 之后才有资格谈产品侧：先等焦点回到我们自己（这一等最长 48s，所以每 15s 复查一次屏幕——
   * 息屏会把"面板没交回来"和"屏睡了"写成同一句话，D5-T-246 那一族），再读预览那一格。 */
  let appBack = false;
  let previewXml = '';
  for (let i = 0; i < 24 && !appBack; i++) {
    if (i > 0 && i % 8 === 0) await wakeGuard('第 ⑮ 段（面板交回 URI）等 App 回到前台');
    await new Promise((r) => setTimeout(r, 2000));
    if (focusLine().includes(PACKAGE)) { appBack = true; previewXml = uiDump(); }
  }
  const preview = (previewXml.match(/识别结果预览|正在识别这张图|识别没成[^\"]{0,40}/g) ?? []).join('、');
  const findConfirm = (frame) => findNodes(frame, anchorText('ocr-preview-confirm'), { exact: false })[0]
    ?? findNodes(frame, anchorText('ocr-preview-keep'), { exact: false })[0];
  let confirmNode = appBack ? findConfirm(previewXml) : null;
  if (appBack && preview.includes('识别结果预览')) {
    const ocrSize = screenSize();
    for (let i = 0; i < 8 && !confirmNode; i++) {
      adb(['shell', 'input', 'swipe',
        String(Math.round(ocrSize.w / 2)), String(Math.round(ocrSize.h * 0.68)),
        String(Math.round(ocrSize.w / 2)), String(Math.round(ocrSize.h * 0.38)), '220'], 30000);
      await new Promise((r) => setTimeout(r, 600));
      previewXml = uiDump();
      confirmNode = findConfirm(previewXml);
    }
  }
  if (confirmNode) adb(['shell', 'input', 'tap', String(confirmNode.x), String(confirmNode.y)], 30000);
  /* 确认之后等**权威目录里**多出一份本轮新增的编号：读不到清单不算"没落库"，落不进也不许猜根因。
   * CT-0a-D 之前这里轮询的是引擎副本库——那份在导入这一步根本不会长出新条目，
   * 于是十次轮询必然空转，最后把"界面没反应"错报成落库失败（归因污染那一族）。 */
  let listAfter = null;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const inv = sandboxInventory();
    if (inv.safe !== true) continue;
    if ((inv.ids ?? []).some((id) => !idsBefore.has(id))) { listAfter = inv; break }
    listAfter = inv;
  }
  return {
    panelUp, focus, picked, target, grantNeeded, actionDone, preview, appBack,
    confirm: Boolean(confirmNode), listAfter, idsBefore, seen, lang, tries: picked.tries, landing: navLand,
    profile: safNav.profile, effect: safNav.effect, markers,
  };
}

/** 把上面那一坨读数交给纯层定落点；这里只负责"交出它要的六个输入"，不在此判词。 */
function panelStepVerdict(f) {
  return judgeExternalPanelStep({
    attempted: f.panelUp === true,
    treeReadable: f.picked?.readable === true,
    panelMarkersExpected: f.markers ?? SAF_FIXTURE.markers,
    panelMarkersSeen: f.seen?.markers ?? [],
    actionDone: f.actionDone === true,
    grantNeeded: f.grantNeeded === true,
    /* 只有"焦点已回到我们自己"才谈得上产品侧结果；还停在那个 App 上就交空串，由纯层落
     * `no-outcome` 那一档——**别把面板还没交回来写成产品坏了**。 */
    productOutcome: f.appBack ? (f.preview || '回到 App 但没有预览那一格') : (f.panelUp ? '' : ''),
    productExpected: '识别',
  });
}

/**
 * 按**字节**读 app 私有目录里的一份文件（走 `exec-out`，不经设备侧 tty）。
 *
 * 为什么不用上面那条 `adb shell cat`：`shell` 通道会把 `\n` 翻成 `\r\n`。这份 prefs 有 5 行，
 * 于是"备份"比原件多出 5 枚 CR——写回去时输入侧又被归一回来，结果是**设备上的原件没问题、
 * 仓里那份备份才是错的**，而两边字节数差 5、内容差 5 枚 CR。2026-10-31 专用模拟器首跑实抓：
 * 设备侧 sha256 与本地备份对不上（D-121 红），逐行比下来只差这些 CR。
 * 凡是要做"逐字节"对账的读数，都必须走这一条 raw 通道。
 */
function adbCat(remotePath, timeoutMs = 30000) {
  try {
    const buf = execFileSync(ADB, ['-s', serial, 'exec-out', 'run-as', PACKAGE, 'cat', remotePath], {
      timeout: timeoutMs,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { code: 0, buf: Buffer.from(buf) };
  } catch (e) {
    guardFromError(e);
    return { code: e.status ?? 1, buf: Buffer.alloc(0) };
  }
}

/** 往设备里打字的**唯一出口**（批 Y · T-INPUTSAFE-1）。
 *
 * 为什么要一道出口：adb 把参数数组用空格拼成一条命令交给**设备侧 shell** 再解析一次，
 * 本地这层引号在那一步全丢。2026-11-01 在专用模拟器上按我们自己的调用姿势实测
 * （**D5-T-244**）：`'a b'` 只剩 `a`（空格处静默截断，没有任何异常信号）、
 * `'x$(echo ECHOED)y'` 变成 `xECHOEDy`（设备 shell 真把那条命令执行了再把输出塞进来）。
 * 今天没出事**只是因为载荷是写死的字面量**，不是因为有守卫。
 *
 * 不发的情形**不静默跳过**：把闸门拒了当成"这一步做了但没效果"，与真送进去了在台账上
 * 长得一样。所以调用方必须拿 `sent` 记账——"没送"与"送了没答"分得开，是 T-READBACK-1 的
 * 前半段（读回逐字相等是后半段，两件事各自一条判据，不并成一条互相顶包）。 */
function typeText(payload, where) {
  /* 批 AD（输入面扩充的前置）：顺序固定成 **归一化 → 闸门 → 发送**。
   * 今天这一处的实参是字面量，归一化是恒等的；把顺序写成这样，是为将来载荷来自剪贴板 /
   * 网页表格 / 用户手打时不留第二条路。分工：`normalizeForTyping` **只做变形**（空白→下划线、
   * 删控制字符），**裁决仍在 `inputSafety`**——摘掉闸门那支变异（批 Y 立的）因此依然真的会把
   * 元字符发出去，两层没互相顶包。 */
  const norm = normalizeForTyping(payload);
  const verdict = inputSafety(norm.canonical);
  if (!verdict.safe) {
    console.log(`  [闸] ${where}：${verdict.note} —— ${verdict.reasons.join('；')}` +
      (norm.unmapped.length ? `；归一化没动的部分：${norm.unmapped.join('；')}` : ''));
    /* 不发。`canonical: ''` 让读回那一格判 `na`（没有读回对象 ≠ 读回失败）。 */
    return { sent: false, verdict, canonical: '', rewritten: false, norm };
  }
  adb(['shell', 'input', 'text', norm.canonical], 30000);
  if (norm.rewritten) {
    console.log(`  [闸] ${where}：载荷被归一化改过形（${norm.mapped.join('；')}），送出的是「${norm.canonical}」——读回那一格按这串比，不按原话比`);
  }
  return { sent: true, verdict, canonical: norm.canonical, rewritten: norm.rewritten, norm };
}

/** APK 新鲜度：**本仓出的包早于界面源码 = 装的是旧界面**（D5-T-060，2026-10-27 真机踩过：
 *  14:11 出包、14:21 改 `AgentModule.kt` ⇒ 「界面明说没手动触发能力」红）。
 *  只对本仓树内的 APK 判；树外的包无法知道构建来源，跳过并如实说明。
 *  不把 `app/src/main/assets/*` 算作输入——它们是 make-payload 的产物，模拟器跑完会重写，
 *  判新鲜度只认会改变界面的源码与构建配置。
 *
 *  它在体系里的**位置**（EX-12 第 6 步回正，断言内容一字未改，M3-C-038）：这一条只是
 *  **早期提示 + 兜底**，不是来源凭据。两个理由：① 它比的是 mtime，`touch` 一下旧包就"新鲜"；
 *  ② 它的输入面只有 `app/src/**` + 四个 gradle 文件——改提示词资产、改插件声明、换 Node 运行时
 *  它一个字都不报。真正的来源凭据是下面 `apkSourceVerdict` 的 build-info 对账（D-119）。
 *  留它而不是删它：它不需要任何证据就能当场拦下"源码比包新"，是证据缺席时的最后一道粗筛。 */
function apkFreshness(apkPath) {
  if (!apkPath.startsWith(ROOT + path.sep)) return { checked: false };
  const raw = [];
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else raw.push(p);
    }
  };
  const src = path.join(ANDROID_DIR, 'app', 'src');
  if (fs.existsSync(src)) walk(src);
  for (const rel of ['app/build.gradle', 'app/proguard-rules.pro', 'settings.gradle', 'gradle/libs.versions.toml']) {
    const p = path.join(ANDROID_DIR, rel);
    if (fs.existsSync(p)) raw.push(p);
  }
  /* 批 BI（**D5-T-330**）：哪些输入算"会改变界面"交给纯层一处判定，不再在这里各写一遍排除条件——
   * 旧写法把 `app/src/**` 整个面（含 `src/test`）都当界面源码，于是批 BG 新加的那支 JVM 测试
   * 让第二十一轮在第 ② 步就收场，报的是"跑的是错版产物"，而 `build-fingerprint.mjs` 的 `GROUPS`
   * 明写 `app/src/test/**` 属 criteria（不进包）。两处权威各执一词时，代价由真机那一轮付。 */
  const { kept, dropped, counts } = filterApkFreshnessInputs({ paths: raw });
  const inputs = kept;
  const apkTime = fs.statSync(apkPath).mtimeMs;
  let newest = null;
  for (const p of inputs) {
    const t = fs.statSync(p).mtimeMs;
    if (!newest || t > newest.t) newest = { p, t };
  }
  if (!newest) return { checked: false };
  const fmt = (t) => {
    const d = new Date(t);
    const z = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
  };
  const skipNote = `收到 ${counts.total} 个输入、按打包输入面排掉 ${counts.dropped} 个（src/test 与 src/androidTest 不进包、assets 是 make-payload 产物）`;
  // 1s 容差：构建脚本与源码同秒落盘时不算旧包。
  const red = newest.t > apkTime + 1000;
  return {
    checked: true,
    red,
    note: red
      ? `${path.relative(ROOT, newest.p)} ${fmt(newest.t)} 晚于 APK ${fmt(apkTime)}——先重出包，别验旧界面·${skipNote}`
      : `最新输入 ${path.relative(ROOT, newest.p)} ${fmt(newest.t)} ≤ APK ${fmt(apkTime)}·${skipNote}`,
  };
}

/**
 * APK 的**构建来源**核对（EX-12 第 6 步）：这枚包是不是当前源码的产物，只看证据，不看时间。
 *
 * 治的是 D-003 单独撑不住的那一类：旧包 `touch` 一下照样"新鲜"；而只改 Kotlin / 只改插件声明 /
 * 只改上游三种改动里，前一种是 D-003 侥幸覆盖得到的，后两种它一个字都报不出来。
 * 口径全在 `build-fingerprint.mjs`：`evidenceForApk` 回答"哪份证据配得上这枚包的字节"，
 * `packageVerdictOf` 回答"证据描述的**进包三组**（shell/capability/upstream）与当前树是否逐字相同"。
 * 问的是"这枚包出自哪份产品代码"，不是"这一轮的尺子换过没有"——`criteria` 那组不进 APK（宿主侧
 * 验包的尺子），它变了只**出声**、不构成包过期；本轮用的是哪把尺子另有 C5 的 criteriaFingerprint。
 * 本函数只把四态翻成给人看的备注。
 *
 * 四态的去向（卡片：旧包只显示来源未知，不显示通过）：
 *   `current`        → 绿
 *   `stale`          → 红 + 当场停（有正面证据说明它**不是**当前产物，跑它等于跑旧代码）
 *   `unknown-source` → 按**未跑**入账（skipGroup）：判不了就明说判不了，但绝不进"通过"，
 *                      也不许因为"跳过 freshness"被当成当前源码产物
 *   `unverifiable`   → 同上：树侧缺件（必需文件不在场等）时是**我们**判不了，不是包有问题
 *
 * 批 CU（2026-11-15）：`wrong-abi` 那一态与 `payloadDigest` 那一件凭据同批退役——
 * 前者的载体（node.zip 分 ABI）没了，后者的出处（payload-version.txt）没了。
 *
 * @returns {{state:'current'|'stale'|'unknown-source'|'unverifiable', note:string, detail:string,
 *            evidence:{apkSha256:string|null, sourceFingerprint:string|null, lookedAt:string}}}
 *   `evidence` 是本轮 C5 证据对象的来源凭据（包字节 / 包侧聚合 / 本轮尺子），现取不手抄。
 */
function apkSourceVerdict(apkPath) {
  const ev = evidenceForApk(apkPath);
  const evidence = {
    apkSha256: ev.apkSha256,
    sourceFingerprint: ev.info ? String(ev.info.aggregate ?? '') : null,
    // 本轮实际用的那把尺子（C5 的 criteriaFingerprint）：树侧现取，包侧那份只用于出声"尺子变了"。
    criteriaFingerprint: null,
    criteriaDrift: false,
    lookedAt: ev.lookedAt,
    // 批 AH：证据是**按名字**找到的还是**按包字节哈希**配上的，得看得见——两者都算核对上，
    // 但只有后者能说明"改名那天证据不会凭空消失"这件事真的在起作用。
    matchedBy: ev.matchedBy ?? null,
  };
  const withNote = (state, detail, note) => ({ state, detail, note, evidence });
  if (!ev.info) return withNote('unknown-source', ev.why, `来源无法核对：${ev.why}`);
  const { fp } = fingerprint({});
  evidence.criteriaFingerprint = String((fp.groups ?? {}).criteria ?? '');
  const v = packageVerdictOf(ev.info, fp);
  evidence.criteriaDrift = Boolean(v.criteriaDrift);
  const agg = `${String(ev.info.aggregate ?? '(无)').slice(0, 12)}…/${fp.aggregate.slice(0, 12)}…`;
  if (v.verdict === 'current') {
    return withNote('current', v.detail, `${v.detail}（证据 ${ev.lookedAt}，聚合 ${fp.aggregate.slice(0, 12)}…，包 ${ev.apkSha256.slice(0, 12)}…）` +
      (v.criteriaDrift ? '｜[!] 判据代码自出包后又变了：尺子不进包，本轮用的是当前尺子，不是过期包' : ''));
  }
  if (v.verdict === 'stale') {
    return withNote('stale', v.detail, `${v.detail}｜包 ${agg}——装的是旧产物，本轮结论与当前代码无关`);
  }
  if (v.verdict === 'unverifiable') {
    return withNote('unverifiable', v.detail, `当前树判不了：${v.detail}`);
  }
  return withNote('unknown-source', v.detail, `来源无法核对：${v.detail}`);
}


/* ------------------------------ 界面读数 ------------------------------ */
/**
 * uiautomator 抓当前界面树（Compose 的语义树会出现在这里）。
 *
 * 只读：这一层是"界面真的长成那样"的凭据——截图能看、但判不了；
 * 界面树里能按文本定位节点，才谈得上点它、断言它。
 */
/** 同步睡眠：uiDump 在同步上下文里被调用，不能 await。 */
const syncSleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/* 导出回执可能先于文件落盘：轮询只读取“已登记的本轮文件”，不把暂时的 not-ready 当设备掉线。 */
const readAppFileWhenReady = (rel, { attempts = 6, delayMs = 500 } = {}) => {
  let last = { code: 1, buf: Buffer.alloc(0), attempts: 0 };
  for (let i = 0; i < attempts; i++) {
    try {
      const buf = execFileSync(ADB, ['-s', serial, 'exec-out', 'run-as', PACKAGE, 'cat', rel], {
        timeout: 60000, maxBuffer: 64 * 1024 * 1024,
      });
      last = { code: 0, buf: Buffer.from(buf), attempts: i + 1 };
      if (last.buf.length > 0) return last;
    } catch (e) {
      last = { code: e.status ?? 1, buf: Buffer.alloc(0), attempts: i + 1 };
    }
    if (i < attempts - 1) syncSleep(delayMs);
  }
  return last;
};

/* 前台归属守卫。真机是台活设备：另一只手、另一个会话随时可能把别的应用点到前面。
 * 2026-10-27 21:16 真机实测——界面走查进行到「分析设定」时 com.plutrol.relay 抢到前台
 * 并停在那儿，后面 8 条界面判据全在对端界面上找节点，红成一片，看着像"三轴渲染坏了"，
 * 其实产品一行都没错（同一个 APK 上一轮这些条全绿）。
 * 界面树里每个节点都带 package 属性，"这一帧里没有我们的包"就等于"这一帧不是我们的界面"：
 * 那是**环境被占用**，不是产品缺陷，所以先把应用拉回前台重抓一帧；
 * 拉得回来就继续走查，拉不回来也如实登记（汇总里单列），
 * 让读结果的人一眼分得清"红在功能"还是"红在环境"——两边都不许蒙（D5-T-074）。 */
let focusRescued = 0;
let focusUnresolved = 0;
const MAX_FOCUS_RESCUE = 6;
const isOurFrame = (xml) => xml.includes(`package="${PACKAGE}"`);

/* MA-3.3：树/内容稳定与 stale-ref 的读数入口。观测只追加证据，不改既有判据分母。 */
const frameTracker = new FrameStabilityTracker();
const shotFrameTracker = new FrameStabilityTracker();
const frameObservations = [];
let lastDumpXml = '';
let lastShotStability = null;
const rememberFrameObservation = (entry) => {
  frameObservations.push(entry);
  if (frameObservations.length > 256) frameObservations.splice(0, frameObservations.length - 256);
  return entry;
};
const observeFrame = (xml, where) => {
  if (!xml) return null;
  return rememberFrameObservation({ where, ...frameTracker.push({ nodes: parseFrameNodes(xml) }) });
};
const relocateCurrent = (ref, xml, where) => {
  const result = relocateStaleRef(ref, parseFrameNodes(xml));
  rememberFrameObservation({ where, state: `ref-${result.state}`, candidateCount: result.candidateCount });
  return result;
};

/** 抓一帧界面树；抓不到（null root / 挂死）返回空串。 */
function rawDump() {
  const r = adb(['exec-out', 'uiautomator', 'dump', '/dev/tty'], 60000);
  const a = r.out.indexOf('<?xml');
  const b = r.out.lastIndexOf('</hierarchy>');
  if (a >= 0 && b > a) return r.out.slice(a, b + '</hierarchy>'.length);
  return '';
}

/** 抓一帧界面树并打上来源号（见 `stampFrame`）；抓不到返回空串、不打号。 */
function uiDump() {
  const xml = stampFrame(uiDumpOnce());
  if (xml) lastDumpXml = xml;
  return xml;
}

/**
 * 每一帧的来源号（EX-11 第 6 步）。
 *
 * `uiautomator` 每交回一份树就编一个递增的号，从这一份里解析出来的节点就带着这个号。
 * 为什么要费这一起手式："A 在 B 上方"只有**两侧取自同一帧**时才是屏幕上真实的关系，
 * 把两帧的 y 拼起来比，比的是两个时刻的两个位置（D5-T-061：同一张卡真机要两帧才装得下、
 * 模拟器一帧就装得下——拿不同帧的几何下结论就是把设备几何写成产品缺陷）。
 * 有了号，跨帧拼几何就不再靠"作者记得住规矩"，而是**写不出来**：`sameFramePair`
 * 两侧号不同、或号为 0（来源不明——例如把两帧字符串拼起来再解析）一律拒绝比序。
 */
let captureSeq = 0;
const frameOrigin = new Map();
function stampFrame(xml) {
  if (xml) {
    captureSeq += 1;
    frameOrigin.set(xml, captureSeq);
  }
  return xml;
}

function uiDumpOnce() {
  // 实测（2026-10-27 模拟器）：抓取本身会出两种岔子——
  //   · `ERROR: null root node returned by UiTestAutomationBridge`（窗口在动画/惯性滚动中）
  //   · 整条命令挂到超时被杀（列表还在滚，uiautomator 等不到 idle）
  // 两者都**不是**"界面上没有那个东西"，是这次没抓到。抓空就等一下重抓，
  // 否则判据会把工具的岔子报成产品缺陷（假红）。
  for (let i = 0; i < 3; i++) {
    const xml = rawDump();
    if (xml) {
      /* 批 AZ（`T-FOCUS-READ-1`）：这一帧是不是我们的界面，本来就已经在这里判过一次
       * （`isOurFrame`，批 D5-T-074 那一族）——只是它过去只用来"拉回前台"，没参与采集失效的归因。
       * 现在它是第三个因的**免费**读数：拉回来 ⇒ 落；拉不回 / 不再尝试 ⇒ 立。
       * 用"当下"而不是"本轮履历"：立起的状态会在下一帧是我们界面时自动落下，
       * 不至于把一整轮后来的可信帧一起折掉（批 AL 点过名的那个毛病）。 */
      if (isOurFrame(xml)) { captureFocusForeign = false; return xml; }
      if (focusRescued + focusUnresolved >= MAX_FOCUS_RESCUE) {
        focusUnresolved += 1;
        captureFocusForeign = true;
        return xml;
      }
      focusRescued += 1;
      adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);
      syncSleep(2200);
      const back = rawDump();
      if (back && isOurFrame(back)) { captureFocusForeign = false; return back; }
      focusUnresolved += 1;
      captureFocusForeign = true;
      return back || xml;
    }
    if (i < 2) syncSleep(900);
  }
  return '';
}

/** 取节点属性值。 */
/* 属性取法委托纯层（`readFrameAttr`）：这里原来是一份只认双引号的读法，而 uiautomator 在属性值含双引号时
 * 改用单引号包裹 ⇒ 输入框里只要有一个双引号，`editorTexts` 就把整段读成空串，「字有没有落地」那一格假红。
 * 同一件事两处各写一遍就是 C-036，所以只留纯层那一处（批 BF 立的口径）。 */
function attr(tag, name) {
  return readFrameAttr(tag, name);
}

/**
 * 界面上所有文本（或 content-desc）命中目标的节点。
 *
 * 批 AX（**D5-T-282** / D7 `T-TAPTARGET-1`）：结构解析交给纯层 `parseFrameNodes`，这里只按名字挑，
 * 并把**可点性**一起交出去（`clickable` / `clickableAncestor`）。第十四轮那句
 * "两下都点在带内同一颗（`y=2473`＝屏高 93%）而页面停在能力页"要再往前分一格，靠的就是这两个字段——
 * Compose 常见"父行可点、文字子节点不可点"，而旧写法只读 `text/content-desc/bounds`，说不出命中那颗收不收点击。
 * `bounds` 解析不出的节点照旧跳过（**不许**折成 0——按 0 去点就是点左上角）。
 */
function findNodes(xml, needle, { exact = true } = {}) {
  const out = [];
  for (const n of parseFrameNodes(xml)) {
    const hit = exact
      ? n.text === needle || n.desc === needle
      : n.text.includes(needle) || n.desc.includes(needle);
    if (!hit || n.x === null || n.y === null) continue;
    out.push({
      text: n.text,
      desc: n.desc,
      x: n.x,
      y: n.y,
      clickable: n.clickable,
      clickableAncestor: n.clickableAncestor,
      clickableAncestorXY: n.clickableAncestorXY ?? null,
      /* 批 BE（第十八轮 `wr18-1` 的首读数）：这一层是**投影**，投影掉什么下游就读到什么。
       * 批 BD 让 `parseFrameNodes` 交出 `rid` / `class` / `clickableAncestorIdentity`，可这里没带上，
       * 于是 `tapNodeLogged` 取到 `undefined` ⇒ 真机上两下全读成"这颗没交出身份"（`unreadable` 恒成立）。
       * 静态锁当时钉的是"原料存在"和"消费点存在"，**没钉中间这层带不带过去**——这就是那一格的形状。 */
      rid: n.rid,
      class: n.class,
      /* 批 BI（`T-NAV-TAP-NOOP-1` 候选①）：`enabled` 也要过这一层，理由与批 BE 那四个字段一模一样——
       * 纯层交出了、投影没带，下游就永远读到 `undefined`，而"那颗被禁用"这一支解释会因此**没有读数**。
       * `null` 在这里是**有效值**（缺属性＝没读到），不许在下游被折成"禁用"。 */
      enabled: n.enabled === null || n.enabled === undefined ? null : n.enabled,
      /* `checked` 也要过这一层，理由与上面 `enabled` 一模一样：纯层交出了、投影没带，
       * 下游就永远读到 `undefined`，而「开关切过去没有」那一格会没有读数。 */
      checked: n.checked === null || n.checked === undefined ? null : n.checked,
      bounds: n.bounds ?? '',
      clickableAncestorIdentity: n.clickableAncestorIdentity ?? null,
      subtreeLabels: Array.isArray(n.subtreeLabels) ? n.subtreeLabels : null,
      /* 这一串是从哪一帧解析出来的：`0` = 没打过号（合并串 / 非 uiDump 来源），
       * 带着 0 的节点在 `sameFramePair` 那里一律比不出序（EX-11 第 6 步）。 */
      frame: frameOrigin.get(xml) ?? 0,
    });
  }
  return out;
}

/**
 * 点一个界面节点。
 *
 * `bottom` = 取最靠下的那个命中——底部导航的标签与顶栏标题同名时（"能力"），
 * 底部导航条才是能点的那个，位置也最靠下。
 */
/**
 * 点一个界面节点，并把**实际发出去的坐标**交出来（批 AY `T-TAP-ANCESTOR-1`）。
 *
 * `upToClickable` 是给底部导航那一类用的：第十五轮读到的形状是
 * `第1下 y=2473（屏高 93%·带内）·可点=否·可点祖先=上 1 层`——命中的是那颗**自身不接收点击**的文字子节点，
 * 而它父亲才是可点的那一行。这一档开着时就把点击**上移到那一层的中心**，并把"从哪一处移上来"一起交出。
 * **层数来自读数**（`node.clickableAncestor`），不是写死的 1；祖先坐标读不到时**不改点**（宁可保留原形状，
 * 也不发一个猜出来的坐标）。默认关——既有 14 个调用点的行为一字不动。
 */
function tapNodeLogged(xml, needle, { exact = true, bottom = false, upToClickable = false } = {}) {
  const hits = findNodes(xml, needle, { exact });
  if (!hits.length) return { ok: false, node: null, hits: 0, tapped: null, redirected: null };
  const node = bottom ? hits[hits.length - 1] : hits[0];
  let tx = node.x;
  let ty = node.y;
  let redirected = 0;
  if (upToClickable && node.clickable === false && Number.isFinite(node.clickableAncestor)) {
    const anc = node.clickableAncestorXY;
    if (anc && Number.isFinite(anc.x) && Number.isFinite(anc.y)) {
      tx = anc.x;
      ty = anc.y;
      redirected = node.clickableAncestor;
    }
  }
  adb(['shell', 'input', 'tap', String(tx), String(ty)], 30000);
  /* 批 BD（**D5-T-311**）：**改点之后接收点击的那一颗才是"点到的东西"**——所以身份要取祖先的，
   * 不是取名字匹配上的那颗的（后者是"我想点谁"，前者是"实际上谁挨了这一下"）。
   * 两个都交回，让落点读数能说清这一对是否同一个。 */
  const tappedIdentity = redirected > 0
    ? (node.clickableAncestorIdentity ?? null)
    : { text: node.text ?? '', desc: node.desc ?? '', rid: node.rid ?? '', class: node.class ?? '', sub: Array.isArray(node.subtreeLabels) ? node.subtreeLabels : [] }
  return {
    ok: true, node, hits: hits.length, tapped: { x: tx, y: ty }, redirected,
    tappedIdentity,
    intendedIdentity: { text: node.text ?? '', desc: node.desc ?? '', rid: node.rid ?? '', class: node.class ?? '', sub: Array.isArray(node.subtreeLabels) ? node.subtreeLabels : [] },
  };
}

/**
 * 点一记同名节点，只回"点没点成"。**要落点读数请用 `tapNodeLogged`**——
 * `bottom` 是**偏好**（全帧同名命中里 y 最大的那颗），不是"必须落在底部带里"的约束，
 * 所以布尔读数说不出点中的是谁（**D5-T-280**，真机 `w40`：`导航点过 2 次` 与
 * "底部那条带里没有「数据集」"同时成立）。既有 14 个调用点吃的就是这个布尔，形状不动。
 */
function tapNode(xml, needle, opts = {}) {
  return tapNodeLogged(xml, needle, opts).ok;
}

/**
 * 屏幕物理分辨率（滑动量按它算，不写死像素——换台手机也能跑）。
 *
 * 批 AX（**D5-T-282** 第二段 / D7 `T-SCREENH-1`）：**读不到时必须说得出"没读到"**。
 * 旧写法在这里直接返回 `{1080,2400}`，于是下游 `judgeNavTapLanding` 那档 `unreadable`
 * （"屏高读不出就不许说带内带外"）在真机上**永远到不了**——判据写得再谨慎，
 * 取数层替它编一个默认值就全白写（这是"把不可读折成有读数"那一族的新变体：折的位置在取数层）。
 * 兜底值仍然给（滑动量没有个数就发不出去，那是崩不是读数），但带 `measured: false`，
 * 由调用方决定**哪种结论不许下**，并且这一格是按兜底尺寸算的必须写进产物。
 */
function screenSize() {
  const out = adb(['shell', 'wm', 'size'], 30000).out;
  const m = String(out ?? '').match(/(\d+)x(\d+)/);
  return m ? { w: Number(m[1]), h: Number(m[2]), measured: true } : { w: 1080, h: 2400, measured: false };
}

/** 往上滑一屏（内容往上走），用来把屏幕外的卡片滚进视野。 */
function swipeUp(size, ratio = 0.5) {
  const x = Math.round(size.w / 2);
  /* 2026-11-22 模拟器轮：聊天页的 LazyColumn 只到 y≈1900，80% 屏高（≈2136）落在追问输入框上，
   * 手势不滚动列表 ⇒ 报告卡内所有 reveal 都停在首帧（D-067..074 假红的总根）。
   * 起手点收到 65%：仍在列表内，且对数据集页/设置页（列表到 2329）同样成立。 */
  const y1 = Math.round(size.h * 0.65);
  const y2 = Math.round(y1 - size.h * ratio);
  adb(['shell', 'input', 'swipe', String(x), String(y1), String(x), String(y2), '400'], 30000);
}

/** 往下滑一屏（内容往下走），用来滚回刚刚滑过去的位置。 */
function swipeDown(size, ratio = 0.5) {
  const x = Math.round(size.w / 2);
  const y1 = Math.round(size.h * 0.2);
  const y2 = Math.round(size.h * 0.2 + size.h * ratio);
  adb(['shell', 'input', 'swipe', String(x), String(y1), String(x), String(y2), '400'], 30000);
}

/**
 * 冻结的无障碍树（缺陷 H 的取证侧，D5-T-075）。
 *
 * 真机第 ⑦⑧⑨ 轮连着三盏同一盏红灯（「报告卡可展开交给智能体的提示词」），前四轮都在猜
 * "手势被吞"，第 ⑨ 轮改成逐帧就地量（同一时刻各取一份 uiautomator 树与一份 screencap，
 * 连着 30 帧）才量到真相：**页面还在滚（截图每帧都在变），树却连着 12 帧交出
 * 19,808 字节逐字相同的一份**。成因是那份报告正文几千字全挤在一个 Compose Text 语义节点里，
 * 它的 bounds 被裁在视口内，于是它下面的提示词按钮与追问卡根本进不了这一棵树。
 *
 * 这条对工具的意义是："连续两帧树逐字相同"**不再能单独当成"到底/到顶"**——它有两种成因，
 * 一种是真没内容了，一种是采集失效。分清它俩的唯一办法是问屏幕本身动没动，所以这里
 * 采一份截图指纹。判据一个字没改（仍然是"滑到它出现"），改的是"什么时候允许下结论"：
 * 采集失效时不许报红（那是把工具的岔子写成产品缺陷），也不许默默放过——按"未跑"入账，
 * 汇总的分母与退出码都会把这一轮拦下来。
 */
let staleTreeFrames = 0;
/* 本轮有几次"想按上下关系定位，但两侧不在同一帧"（EX-11 第 6 步）。
 * 这不是判据红：几何比不了就退回重取一帧，但**要留个数**——一次回归里它涨起来，
 * 说明取帧节奏出了问题（惯性未停就采、或合并串被当成一帧），该去看工具而不是去改判据。 */
let geometryRefusals = 0;
/* 状态栏高度（像素），惰性测一次：读 `dumpsys window windows` 里 StatusBar 那一窗的 `(fillxN)`。
 * 读不到就记 0——不裁不猜，宁可退回整屏哈希（保守方向）。 */
let statusBarBand = null;
function statusBarBandPx() {
  if (statusBarBand !== null) return statusBarBand;
  try {
    const d = String(adb(['shell', 'dumpsys', 'window', 'windows'], 120000).out ?? '');
    const bar = d.split(/^\s*Window #/m).find((b) => /ty=STATUS_BAR/.test(b)) ?? '';
    const m = bar.match(/\(fillx(\d+)\)/);
    const h = m ? Number(m[1]) : 0;
    statusBarBand = Number.isFinite(h) && h > 0 && h < 400 ? h : 0;
  } catch {
    statusBarBand = 0;
  }
  return statusBarBand;
}

/**
 * 屏幕指纹：**只取状态栏以下的像素**。
 *
 * 🔴 2026-11-18 实测（D5-T-426 的真成因）：静止的分析列表页，隔 2 秒连拍三组，无障碍树逐字相同，
 * 截图却每拍都变——变化像素全部落在状态栏右侧 x 814–858 / y 53–71（充电电池图标自己在动）；
 * 隔 65 秒那组还多出时钟那一段（y 54–89）。整屏哈希把这些**系统栏自身的动画**当成"屏在变"，
 * 于是"树不变 + 屏在变"这条冻结判据在完全静止的页面上也成立（真机两轮各 23 帧、读数逐字相同）。
 * 三项动画缩放写 0 拦不住系统栏动画（CV 的 A/B 已否证；本轮同一读数复现）。
 * 状态栏不是本应用画的、也不进本应用的无障碍树 ⇒ 它的变化不构成"树陈旧"的证据。
 * 裁掉它，像素证据才只覆盖应用内容区；带宽从系统自报的 StatusBar 窗口高度来，
 * 读不到就整屏哈希（保守方向：照旧可能假阳，但不放宽冻结判据）。
 */
function screenFingerprint() {
  try {
    const raw = execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap'], {
      timeout: 60000,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (raw.length >= 16) {
      const w = raw.readUInt32LE(0);
      const h = raw.readUInt32LE(4);
      const fmt = raw.readUInt32LE(8);
      const px = w * h * 4;
      const hdr = w > 0 && h > 0 && fmt === 1 ? raw.length - px : -1;
      if (hdr === 12 || hdr === 16) {
        const band = Math.min(statusBarBandPx(), h);
        const off = hdr + band * w * 4;
        return crypto.createHash('sha1').update(raw.subarray(off)).digest('hex').slice(0, 16);
      }
    }
    return crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

/**
 * 树不动、屏在变 ⇒ 这一份树是**采集失效**，不是"到底"。返回 true 表示调用方不该收手。
 * 两个指纹任一个取不到（截图失败）时保守判"不是冻结"——没有证据就不改变既有行为。
 *
 * 🔴 **前提（2026-11-15 批 CV，D5-T-426 补）**：这一条只有在**屏上没有动画**时才成立。
 * 整屏像素哈希会把"动画在动"当成"内容变了"：静止的启动器屏连拍 5 组就得到 5 种哈希、2 种树。
 * 所以本轮在第 [3] 步把三项动画缩放写 0（`DEVICE_WRITES` 里的 `anim-*` 三格，备份→写→还原→读回），
 * 收场再写回原值。**删掉那三格会让这条判据重新变成"任何动画都算采集失效"**——
 * 那不是更安全，那是把假阳装回仪表里。
 *
 * 🔴 **2026-11-18 第二次补（D5-T-426）**：三项缩放写 0 拦不住**系统栏**的动画——状态栏的充电电池
 * 与时钟照样在动，静止页面上"树不变 + 屏在变"逐拍成立（两轮真机各 23 帧、数目逐字相同）。
 * 修法在 `screenFingerprint`：只哈希状态栏以下的像素（成因与逐帧读数写在那里）。
 * `anim-*` 三格保留——它们去的是应用内的有限动画，与本条互不替代。
 */
function treeFrozen(before, after, sameTree) {
  if (!sameTree || !before || !after) return false;
  if (before === after) return false;
  staleTreeFrames += 1;
  return true;
}

/**
 * 这一轮里出现过"界面帧不可信"吗？出现过的话，"没滑到"就不等于"界面上没有"。
 *
 * 批 AZ（**D5-T-293**）之后它是**按因并集**的：① 屏在变、树不变（`staleTreeFrames`）；
 * ② 前台不是本应用（`captureFocusForeign`，批 AZ `T-FOCUS-READ-1`——第十六轮那三条红
 * 缺的就是这一种因）。两个因**共用这一个开关**，不新增第二个：调用方问的仍然是"这一帧可信吗"，
 * 而不是"这一帧为什么不可信"——后者由 `[采证]` 那行逐因点名。
 * 息屏不在此列：它由 `wakeGuard` 直接提前收场（批 AB），不靠调用方各自判。
 */
const captureFailed = () => staleTreeFrames > 0 || captureFocusForeign;

/**
 * 界面上的输入框（Compose 的 TextField 在界面树里就是 EditText）。
 *
 * 为什么按类找而不按占位符文本找：占位符是**提示文本**，某些输入法/某些版本下
 * 它不会作为可点节点出现，按它定位就会"找不到输入框"而误判成界面缺陷。
 * 输入框只有一个类名，按类找稳。
 */
function findEditors(xml) {
  const out = [];
  const re = /<node\b[^>]*>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const tag = m[0];
    if (attr(tag, 'class') !== 'android.widget.EditText') continue;
    const nums = attr(tag, 'bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (!nums) continue;
    out.push({
      x: Math.round((Number(nums[1]) + Number(nums[3])) / 2),
      y: Math.round((Number(nums[2]) + Number(nums[4])) / 2),
      bounds: attr(tag, 'bounds'),
      box: [Number(nums[1]), Number(nums[2]), Number(nums[3]), Number(nums[4])],
      frame: frameOrigin.get(xml) ?? 0,
    });
  }
  return out;
}

/** 在场 EditText 的 `text` 读数（批 Z · T-READBACK-1）。
 *
 * 两堆而不是一个数组：`atBox` 是按**中心坐标**认出来的那一格（我们刚点过、刚打过字的那格），
 * `all` 是整帧里所有 EditText 的 text——键盘弹出时输入框可能被推离原位，
 * 只按坐标认会让"读不到"变成常态，所以纯层拿 `atBox` 优先、`all` 兜底，
 * 并在话里说清读回的是哪一堆。
 * 注意 `text` 这一格本身不可全信：框没有内容时 uiautomator 交出的是 **hint 原文**
 * （2026-11-01 复现），所以"读到了字"不等于"字落地了"——判据必须拿送字**之前**的读数做对照。 */
function editorTexts(xml, box = null) {
  const all = [];
  const atBox = [];
  const re = /<node\b[^>]*>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const tag = m[0];
    if (attr(tag, 'class') !== 'android.widget.EditText') continue;
    all.push(attr(tag, 'text') ?? '');
    const nums = attr(tag, 'bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    if (box && nums
      && Math.round((Number(nums[1]) + Number(nums[3])) / 2) === box.x
      && Math.round((Number(nums[2]) + Number(nums[4])) / 2) === box.y) {
      atBox.push(attr(tag, 'text') ?? '');
    }
  }
  return { all, atBox };
}

/**
 * 输入法是否正挡在界面上——三态：`true` 开着 / `false` 确认没开 / `null` **读不出来**。
 *
 * 追问卡在报告卡下方：`adjustResize` 之下键盘一弹，输入框刚好露在键盘上沿，
 * 「继续追问」按钮被整个盖住——此时按坐标点"按钮"实际点在键盘上（2026-10-27
 * 模拟器实抓，D5-T-048）。点按钮前必须先确认键盘已收。
 *
 * 第 ⑮ 段（SAF 面板）也问同一格，但问的是反面：键盘开着时底部导航会被**推高**，
 * 于是"底部那条带（≥82%）是空的"有三种解释——导航不在这屏 / 导航被键盘抬走了 /
 * **这一帧根本没采到**。所以那一侧把 `panelAdb` 传进来：跨 App 那一侧的失败是一条
 * 读数，不该经 `guardFromError` 把整轮判废（同 `focusLine()` 的取舍）。
 * 读不出来一律记 `null`，不许折成"没开"——没观察到 ≠ 观察到了否（C-040）。
 */
function imeShown(runner = adb) {
  const m = /mInputShown=(\w+)/.exec(String(runner(['shell', 'dumpsys', 'input_method'], 60000).out ?? ''));
  return m ? m[1] === 'true' : null;
}

/**
 * 追问卡里的输入框——不能取「最靠下的 EditText」。
 *
 * 这版界面上有两个输入框：追问卡里的、以及能力目录的搜索框。追问卡在上、
 * 搜索框在下，取最靠下会点进搜索框（问题打进搜索词，按钮永远不亮）——
 * 2026-10-27 模拟器回归实抓（真机第 ⑫ 步此前从未上机，D5-T-048）。
 * 判据：卡片标题「继续追问」与按钮「继续追问」之间有且只有一个 EditText。
 *
 * 「之间」是**同帧相对 y**——这是它真实的同屏关系（标题、输入框、按钮此刻就在同一屏上），
 * 所以走 `sameFramePair` 这道唯一的门（EX-11 第 6 步）：两侧不同帧、或帧来源号缺失
 * （例如拿合并串解析出来的节点）一律比不出上下，宁可返回 null 让调用方重新取一帧，
 * 也不许把两次采样的坐标拼成一个"之间"。
 */
function findFollowupEditor(xml, editors) {
  const marks = findNodes(xml, '继续追问', { exact: true }).sort((a, b) => a.y - b.y);
  /* 比一次上下；比不了就记一笔（汇总里点名），返回值用 `null` 表示"这一对没能作证"。 */
  const above = (a, b) => {
    const v = sameFramePair(a, b);
    if (!v.comparable) {
      geometryRefusals += 1;
      return null;
    }
    return v.above;
  };
  if (marks.length >= 2) {
    const top = marks[0];
    const bottom = marks[marks.length - 1];
    const inside = editors
      .filter((e) => above(top, e) === true && above(e, bottom) === true)
      .sort((a, b) => Math.abs(a.y - bottom.y) - Math.abs(b.y - bottom.y));
    if (inside.length) return inside[0];
  }
  // 兜底：按钮上方最近的输入框（卡片标题可能被滚出屏幕）
  if (marks.length) {
    const bottom = marks[marks.length - 1];
    const candidates = editors.filter((e) => above(e, bottom) === true).sort((a, b) => b.y - a.y);
    if (candidates.length) return candidates[0];
  }
  return null;
}

/* ------------------------------ 主流程 ------------------------------ */
console.log(`== DataInsight ${emulatorMode ? '模拟器' : '真机'}回归（${serial}）==\n`);

// 纪律：真机默认只允许动那一台；模拟器必须显式 --emulator 且自证是模拟器
if (emulatorMode) {
  const qemu = adb(['shell', 'getprop', 'ro.kernel.qemu'], 30000).out.trim();
  if (!/^emulator-\d+$/.test(serial) || qemu !== '1') {
    console.error(`[x] --emulator 只允许 emulator-<端口> 且 ro.kernel.qemu=1（当前 ${serial} / qemu=${qemu || '空'}）`);
    process.exit(2);
  }
} else {
  /* 真机准入：名单里有没有这一格，与"这台机器自己说它是谁"必须同时成立（判据住
   * `device-guard.realDeviceAdmission`，离线可正反两试）。四种不通过各有各的说法，
   * 尤其**读不到型号不算通过**——读不到就当不在场，不猜它是名单里那台。
   * 这一格放在装包之前、以退出码 2 中止整轮：装配失败与判据红是两档（C-040），
   * 而且此刻还没动过用户手机上的任何东西。 */
  /* 名单解析住纯层（`resolveListedDevice`，四种匹配离线下可正反两试）：精确序列号优先，
   * 其次「地址前缀格」——无线调试那条通道的序列号是 `<地址>:<端口>`，**端口是会话产物**
   * （每次重开无线调试都换一个），地址才是节点身份。放宽的只有端口：型号那一格照旧由
   * `realDeviceAdmission` 要求**设备自证**，所以"另一台设备正好占了同一个地址"会在身份那一层被拦下。
   * 来历：2026-11-06 用户原话「直接走手机安装 tailscale 的连接路线并且授权你帮我直接配置好电脑端」，
   * 名单里那一格记的是**地址 + 型号 + 谁在哪天放它进来的**，端口不在身份里。 */
  const resolved = resolveListedDevice({ devices: REAL_DEVICES, serial });
  const listed = resolved ? resolved.listed : null;
  /* USB 刚枚举/刚被 force-stop 后偶发一次空返回（同一秒手跑 adb 是好的）。三次短重试只区分
   * "传输抖了一下"与"真读不到"；三次都空仍按 model-unreadable 停——判据语义不变。 */
  let attestedModel = '';
  for (let i = 0; i < 3 && !attestedModel; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 1200));
    attestedModel = adb(['shell', 'getprop', 'ro.product.model'], 30000).out.trim();
  }
  const admit = realDeviceAdmission({ serial, listed, attestedModel });
  if (!admit.proceed) {
    console.error(`[x] 真机准入未通过（${admit.code}）：${admit.note}`);
    console.error(`    名单：${Object.keys(REAL_DEVICES).join(' / ')}——换机器先问过用户（不改判据、不降级、不"先跑跑看"）。`);
    console.error('    本轮到此作废：未装包、未改任何设备状态。');
    process.exit(2);
  }
  // 把"这台是谁、谁放它进来的、它自己怎么说的"打在日志头上：一轮真机读数的可追溯性系在这两行上。
  console.log(`  · 真机目标：${serial} —— ${listed.note}（名单命中：${resolved.via}）`);
  console.log(`  · 准入自证：${admit.note}`);
}
/* 装包之前先问一句"这台机器的系统跑不动这枚包吧？"。2026-11-01 台架真机 `HRBDFUN` 就是
 * 这么挡下来的：`zygote32`、abilist `armeabi-v7a,armeabi`、`abilist64` 为空——**32 位系统**。
 * 包按 D3-D-056 第 2 条只带 arm64-v8a + x86_64 两份原生库（批 CU 之后包不再分 ABI，
 * 这一格量的是**设备**：本轮台架要 arm64 真机 / x86_64 模拟器），32 位系统装上去只会是个
 * 起不来的应用，而日志会把它读成"产品坏了"。
 * 这一格放在**装包之前**、以退出码 2 中止整轮：装配失败与判据红是两档（C-040），
 * 而且它比"跑完再看有多少条红"便宜——什么都没改，手机还是用户的原样。 */
const abiList = adb(['shell', 'getprop', 'ro.product.cpu.abilist'], 30000).out.trim();
if (!abiList.split(/[,\s]+/).includes(wantedAbi)) {
  console.error(`[x] 这台机器不是本轮台架要的那一类：abilist=${abiList || '（读不到）'}，本轮要 ${wantedAbi}（--emulator ⇒ x86_64 台架 / 真机 ⇒ arm64-v8a）`);
  console.error('    本轮到此作废：未装包、未改任何设备状态。要么换一台 64 位真机，要么按 D3-D-056 第 2 条重新拍 ABI 口径（那是决策，不是脚本能自己放宽的）。');
  process.exit(2);
}

/* 目标身份三方对齐（D12 EX-01）：串号、设备自证的 AVD 名、专用登记簿必须说同一台机器。
 * 为什么现在就判：--allow-wipe 的许可是**绑在"专用测试机"上的**，而"这台是不是专用"
 * 只能由设备自证 + 登记簿核对得出。等要删数据时才想起来问，就已经在用户手机上动过手了。
 * `firstEmulator()` 那种"取第一台在线的"在这里一律不许出现：改的是 A 的配置、
 * 跑的是 B 的机，回归结论会整条挂错设备（D11 F01）。 */
const dedicatedRegistry = readDedicatedAvds();
const devicesList = (() => {
  try {
    return execFileSync(ADB, ['devices', '-l'], { encoding: 'utf8', timeout: 30000 });
  } catch {
    return '';
  }
})();
const avdName = emulatorMode
  ? (() => {
      const r = adb(['emu', 'avd', 'name'], 30000);
      if (r.code !== 0) return '';
      return r.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^OK\b/i.test(l))[0] ?? '';
    })()
  : '';
const qemuProp = emulatorMode ? adb(['shell', 'getprop', 'ro.kernel.qemu'], 30000).out.trim() : '';
const target = resolveTarget({
  serialFlag: serial,
  devicesText: devicesList,
  expectedAvd: declaredAvd,
  avdName,
  registeredDedicated: dedicatedRegistry.avds,
  qemu: qemuProp,
});
const gate = preflight({ target, request: { mode: 'regression' } });
if (!target.ok || !gate.proceed) {
  const reasons = [...target.problems, ...gate.reasons];
  console.error(`[x] 目标身份没过闸（${gate.mustStopBefore}）：\n  · ${reasons.join('\n  · ')}`);
  console.error('  → 本轮零写入、零删除。');
  process.exit(2);
}
console.log(`  · 目标：${target.note}${target.dedicated ? '' : ' · 未登记为专用机：不产任何破坏性动作'}`);
if (dedicatedRegistry.note) console.log(`  · 登记簿：${dedicatedRegistry.note}`);
/* --allow-wipe 但机器不合规：这里只把**清场**这一件事拒掉（planCleanup 会按未覆盖记账），
 * 不让它把整轮回归一起打死——剩下几十条判据与删除动作无关。 */
const wipeGate = preflight({ target, request: { mode: 'wipe' } });
if (allowWipe && !wipeGate.proceed) {
  console.log(`  [!] 已请求 --allow-wipe，但没通过清场闸：${wipeGate.reasons.join('；')} —— 空态那组判据按未覆盖记账`);
}
/* 批 AA-2（真机第五轮实抓）：许可表里**同一台机器可以有多格**——上一轮的授权按批 X 的口径要
 * 留成一条已过期记录，这一轮的新授权又是一格。原先用 `entries.find(e => e.serial === ...)`
 * 取到的是**第一条**（那张过期的旧格子），于是本轮明明带着有效授权却被拒：备份做完了、
 * 逐份哈希对上了、闸说"许可已于 01:45 过期"，而本轮窗口是 13:40–15:30。
 * 拒本身是对的（拿一条无效凭据去放行才是事故），但拒错了理由会废掉整轮设备窗口。
 * 现在按"串号 → 型号自证 → 当前时刻落在窗口里"筛，多格同时有效取 grantedAt 最新那格，
 * 每条被跳过的原因逐条交回产物。 */
const wipeTable = readRealWipeAllowance();
const wipePick = pickWipeAllowance({
  entries: wipeTable.entries, serial: target.serial, model: target.model, now: Date.now(),
});
if (allowWipeReal && !emulatorMode) {
  console.log(`  · 真机清场/prefs 许可：${wipePick.note}${wipePick.skipped.length ? `（跳过 ${wipePick.skipped.length} 格：${wipePick.skipped.join('；')}）` : ''}`);
}

// [1] 设备在线
console.log('[1/17] 设备在线');
const devices = (() => {
  try {
    return execFileSync(ADB, ['devices'], { encoding: 'utf8', timeout: 30000 });
  } catch {
    return '';
  }
})();
const online = devices.split(/\r?\n/).some((l) => l.trim().startsWith(serial) && /\sdevice$/.test(l.trim()));
record('设备在线', online, online ? serial : 'adb devices 里没有这台');
if (!online) finishEarly('第 ① 步：adb devices 里没有这台设备，后面十四步一步都没跑');

// [2] 装机
console.log('\n[2/17] 安装 APK');
if (!fs.existsSync(apk)) {
  record('APK 在场', false, apk);
  finishEarly('第 ② 步：APK 不在指定路径，装不了，后面十三步一步都没跑');
}
const fresh = apkFreshness(apk);
if (fresh.checked) {
  record('APK 不早于界面源码', !fresh.red, fresh.note);
  if (fresh.red) {
    console.log('\n  → 先重出包：powershell -NoProfile -ExecutionPolicy Bypass -File android\\build-apk.ps1');
    finishEarly('第 ② 步：APK 比界面源码旧，跑的是错版产物，本轮结论与当前代码无关');
  }
} else {
  /* 核对不了就得**宣布跳过**：原来这里只 console.log 一句"[skip] APK 不在本仓树内"，
   * 判据不进 results 也不进跳过账——分母悄悄少一条，正是本卡抓的那种失真（EX-11 第 4 步）。 */
  console.log(`  [skip] APK 不在本仓树内，无法比对源码时间戳（来源另有 D-119 一条）：${apk}`);
  skipGroup('APK 新鲜度核对（包不在本仓源码树内）', ['APK 不早于界面源码'],
    `目标包 ${apk} 不在本仓树里，没有可比对的源码时间戳`, 'no-basis');
}
const src = apkSourceVerdict(apk);
/* 本轮的**构建来源凭据**（D12 C5 的 sourceFingerprint / apkSha256 从这里现取，不再由人抄）：
 * 拿不到证据就是 null + 那句"判不了"，不许复制上一轮的数凑齐。
 * 批 CU：payloadDigest 随 payload-version.txt 一起退役，C5 那一件凭据不再有出处。 */
sourceEvidence = { state: src.state, ...src.evidence, note: src.note };
/* 四态各去哪儿由 device-guard 的处置表决定（纯函数，离线闸门把四态各喂一遍）。
 * 这里不写 `if (state === …)` 的判词——处置规则一旦长在脚本里，就只能上真机赌它对不对。 */
const disp = sourceDisposition(src.state);
if (disp.unknown) {
  /* 处置表没有这一态 ⇒ 绝不往下动手。状态词以后加了新值而这张表没跟上，最坏的下场是
   * "新态被默认当成没事发生"把整轮跑完；当场按未跑入账并说清是谁没接住。 */
  console.log(`  [!] ${disp.why}（本轮不装这台包，先回正处置表）`);
  skipGroup('APK 构建来源对账（处置表没有这一态）', ['APK 构建来源与当前源码一致'], `state=${src.state}`, 'no-basis');
} else if (disp.judged) {
  record('APK 构建来源与当前源码一致', disp.ok, src.note);
  if (disp.stop) {
    console.log(`\n  → 这枚包的证据与当前树对不上（${src.state}：${src.detail}）——跑它得到的结论与当前代码无关`);
    console.log('  → 先重出包：powershell -NoProfile -ExecutionPolicy Bypass -File android\\build-apk.ps1' +
      (emulatorMode ? '（模拟器轮改用 node android/emulator/build-emu.mjs）' : ''));
    finishEarly(`第 ② 步：APK 构建来源不是当前源码（${src.state}），本轮到此作废`);
  }
} else {
  /* unknown-source / unverifiable ⇒ 按**未跑**入账，不判红也不放绿。
   * 关键是不许让它悄悄等于"来源没问题"：原来这条路径整个不存在，树外包只跳一条 mtime 判据，
   * 谁也不会想起问一句"那这枚包到底出自哪份代码"。 */
  console.log(`  [!] 构建来源${src.state === 'unverifiable' ? '判不了（当前树缺件）' : '无法核对（没有配得上这枚包的证据）'}：${src.note}`);
  skipGroup('APK 构建来源对账（无可核对的证据）', ['APK 构建来源与当前源码一致'], src.note, 'no-basis');
}
const install = adb(['install', '-r', '-d', apk], 300000);
record('安装覆盖成功', /Success/i.test(install.out), install.out.trim().split(/\r?\n/).slice(-1)[0]);

// [3] 唤醒设备并拉起应用
console.log('\n[3/17] 唤醒设备 + 拉起应用');
// 设备息屏（doze）时系统会冻结应用的网络——设备内的 Node 引擎随之探不到，
// 回归就变成"测一台睡着的手机"。所以先唤醒、亮屏、驻留（照搬 Plutrol 的前台纪律）。
adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 30000);
adb(['shell', 'wm', 'dismiss-keyguard'], 30000); // WRITE:action:键遮罩
/* 批 AX（D7 `T-STAYON-1`，立案 **D5-T-284**）：这一句从"发出去就完了"变成**有备份、有还原、有读回**。
 * 行为一个字没改（`svc power stayon true` 仍是那条），改的是它现在登记在 `DEVICE_WRITES` 名单上——
 * **守卫按"我发出的每一条写"清点，不按"对象像不像数据"分类**：批 X/AA 那套备份-许可-还原当初是
 * 围绕数据集与 prefs 两类对象建的，所以这一个 `global` 设置键从它旁边走过去了，
 * 跑完留在 15 上、历轮产物里连原值都没读过。 */
backupAndApplyDeviceWrites();
await new Promise((r) => setTimeout(r, 2000));
const wake = adb(['shell', 'dumpsys', 'power'], 30000).out;
const awake = /mWakefulness=Awake/.test(wake);
record('设备已唤醒', awake, awake ? 'mWakefulness=Awake（引擎的网络才不被冻结）' : '仍是 doze，引擎不可达');
/* 测试不许出声（2026-11-01 用户硬约束）。这条不能只写在注释里靠人记得——
 * 静音如果只靠承诺，日志上永远看不出来：判据全绿、退出码 0，人那边却被打扰了。
 * 所以做成**会被检查的两件事**：开跑前置静并读回来核一次，收场时逐格还原再逐格比对。
 * 计划与核对住在 `audio-guard.mjs`（纯函数，离线拿固定输入正反两试），这里只下 `settings`。
 * 一条保守：`volume_*` 读成 `null` 的格子**不去写它**——那是"这台机器没写过这个键"，
 * 为了静音去 `put 0` 会把"没写过"变成"写过 0"，还原时无从恢复原状。
 * （模拟器早就在启动参数里带了 `-no-audio`，这一格是**断根**；下面的置静主要护真机那一路。） */
const readAudio = () => {
  const raw = {};
  for (const { key, table } of AUDIO_KEYS) {
    const out = adb(['shell', 'settings', 'get', table, key], 30000);
    raw[key] = out.code === 0 ? out.out : undefined;
  }
  return parseReadings(raw);
};
const audioBefore = readAudio();
const audioPlan = planSilence(audioBefore);
for (const w of audioPlan.writes) adb(['shell', 'settings', 'put', w.table, w.key, String(w.value)], 30000); // WRITE:audio
audioState = { before: audioBefore, plan: audioPlan };
/* 备份必须**当场落盘并当场打印**：还原只活在进程里，那么进程一旦提前收场（或被杀），
 * 原值就跟着没了——2026-11-01 那一轮就是这样，最后只能从 `dumpsys audio` 的实况行倒着猜。
 * 落盘 + 打印是同一件事的两份：文件给脚本用，日志给人用。 */
const audioBackupFile = path.join(ANDROID_DIR, 'build',
  `audio-before-${serial.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
fs.writeFileSync(audioBackupFile, JSON.stringify(
  { at: new Date().toISOString(), serial, readings: audioBefore.readings, writes: audioPlan.writes }, null, 1));
const audioMuted = readAudio();
const ringerMuted = audioMuted.readings.mode_ringer === 1;
record('开跑前设备已置静（读不到的那一格不去动）', ringerMuted,
  `${ringerMuted ? '铃声模式已读到 1（静音）' : `铃声模式读回来是 ${String(audioMuted.readings.mode_ringer)}`}` +
    ` · 本轮压掉 ${audioPlan.writes.length} 格 · 没碰 ${audioPlan.skipped.length} 格（${audioPlan.skipped.map((s) => s.reason).filter((v, i, a) => a.indexOf(v) === i).join(' / ') || '无'}` +
    `）· 原值 ${audioPlan.writes.map((w) => `${w.key}=${w.before === null ? '（没写过）' : w.before}`).join(' ') || '（无）'}` +
    ` · 备份 ${path.relative(ROOT, audioBackupFile)}`);
/* 上一次留下的系统面板会**霸占我们这个任务栈**（2026-11-04 实测：HOME 退不掉它，`am start` 又把它顶回
 * 前台，之后每一次 dump 读到的都是选择器的树——第 ③ 步"看起来成功"，整段走查全读错屏）。
 * 所以拉起之前先把它退掉，退几下、退没退都记一句：外部状态要读过实况（C-108）。 */
let stalePanelTaps = 0
for (let i = 0; isPanelFocus(focusLine()) && i < 2; i++) {
  adb(['shell', 'input', 'keyevent', '4'], 30000);
  await new Promise((r) => setTimeout(r, 1200));
  stalePanelTaps += 1;
}
if (stalePanelTaps > 0) {
  console.log(`  · [环境] 拉起之前前台压着上一次留下的系统文件选择器：按了 ${stalePanelTaps} 下 BACK，现在${isPanelFocus(focusLine()) ? '**还在**（这一轮的走查可能读到别人的树）' : '已退掉'}`);
}
adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
const launch = adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);
record('拉起主界面', /Error|Exception/i.test(launch.out) === false, launch.out.trim().split(/\r?\n/).slice(-1)[0]);
/* 首启引导页（D5-T-200）：新装应用的 startDestination 是 onboarding。
 * 回归在第 ⑥/⑧ 步就要读设置与智能体档案，因此必须在拉起应用后先按新用户方式走完引导，
 * 不能等到第 ⑪ 步才处理。走哪条引导路仍单独记 D-120，不绕过产品界面。 */
const ONBOARDING_MARKERS = ['欢迎使用 DataInsight', '正在准备本机分析', '本机已就绪', '准备就绪'];
let onboardingSeen = false;
let onboardingCleared = false;
let onboardingStuckOn = '';
let onboardingMainReady = false;
for (let i = 0; i < 10; i++) {
  const frame = uiDump();
  const marker = ONBOARDING_MARKERS.find((m) => frame.includes(m)) || '';
  if (!marker) {
    /* 「没有引导文案」不等于「已经在主界面」：空帧、ANR 系统弹窗、过渡页都可能是这形状。
     * 必须真读到主界面的「本机工作台」（冷启动起始页恒为 home）才允许把首启判过。 */
    if (frame.includes('本机工作台')) {
      onboardingMainReady = true;
      onboardingCleared = true;
      break;
    }
    onboardingStuckOn = frame && frame.length > 80 ? '未见引导页且未到主界面（可能停在过渡/系统弹窗）' : '界面树为空（采集不可用）';
    await new Promise((r) => setTimeout(r, 900));
    continue;
  }
  onboardingSeen = true;
  onboardingStuckOn = marker;
  const tapped = tapNode(frame, '直接进入主界面') || tapNode(frame, '开始');
  // 初始化那一页没有可点的按钮（本机就绪后自己翻页），落到这里就交给后续等待循环兜。
  if (!tapped) break;
  await new Promise((r) => setTimeout(r, 1200));
}
if (onboardingSeen) {
  record('首启引导走查：过引导后落到主界面', onboardingCleared,
    onboardingCleared ? '走过引导页后到达主界面' : `停在「${onboardingStuckOn}」，界面树里没有可点的引导按钮`);
} else if (onboardingMainReady) {
  /* 设备已经过了引导：本轮并没有走首启动线，不能记通过冒充首启覆盖。
   * 真正的清数据首启走查在 android/emulator/first-run-check.mjs（仅专用模拟器）。 */
  skipGroup('首启引导走查（本机已过引导，本轮未清数据）', ['首启引导走查：过引导后落到主界面'],
    'onboarding.completed 已置位，未在新用户状态下走三页引导', 'no-basis');
} else {
  record('首启引导走查：过引导后落到主界面', false,
    `既没读到引导页也没读到主界面：${onboardingStuckOn || '界面树无可用内容'}`);
}
if (!onboardingCleared) {
  try {
    const png = execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      timeout: 60000,
      maxBuffer: 64 * 1024 * 1024,
    });
    fs.mkdirSync(shotsDir, { recursive: true });
    fs.writeFileSync(path.join(shotsDir, 'device-check-onboarding-stuck.png'), png);
  } catch {
    /* 证据图取不到是采集问题，不改变判据本身的红。 */
  }
}
if (allowAmoo) {
  for (let attempt = 0; attempt < 8 && !amooLeaseLineEarly; attempt += 1) {
    const logs = adb(['logcat', '-d', '-s', 'DataInsight:I', '*:S'], 60000);
    amooLeaseLineEarly = String(logs.out ?? '').split('\n').reverse().find((l) => l.includes('[amoo-lease] v1')) ?? '';
    if (amooLeaseLineEarly) {
      console.log(`  · [amoo-lease] 启动行已采到：${amooLeaseLineEarly.trim().slice(0, 160)}`);
      break;
    }
    try { execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},1000)']); } catch (e) { /* 继续下一次现读 */ }
  }
}

/**
 * 本机模型权威（批 CT-1-f 换源）：取代引擎 `/studio/status`。
 *
 * 键的权威在 Kotlin：`files/studio/config.json` 的 enabled/model/deviceId 出自
 * `platform/studio/StudioSessionStore.kt:77`；`files/studio/session.json` 有秘密编解码器时写
 * `cookieCipher`（Keystore 加密），旧环境才是明文 `cookie`（savedAt/source 两形态相同）。
 * 产出信封与 `StudioClient.status()`（`:48-58`）同形，闸只用 enabled 与 ready。
 *
 * 🔴 三档分开，不许互相冒充：
 *   · 目录不存在但父目录可读 ⇒ **默认档**（enabled=false / 未登录），与 app 的 FileNotFound 处理同形。
 *   · 目录应在却读不到（run-as 失败）⇒ `{ok:false}`，闸按 unknown 停口——"没读到"不是"没开"。
 *   · 文件在清单里却读不回字节 / 解析不了 ⇒ `{ok:false}`，同样停口。
 * 🔴 返回体**不含 cookie 本身**，只交 ready 布尔（凭据不进终端、不进报告）。
 */
function readLocalStudioAuthority() {
  const ls = adb(['shell', 'run-as', PACKAGE, 'ls', 'files/studio'], 30000);
  let names = [];
  if (ls.code !== 0) {
    /* 新装应用第一次写 Studio 配置前不会有 files/studio。父目录可读且确实没有 studio 这一项，
     * 就等于 app 侧读到的 FileNotFound 默认档；父目录也读不出时仍按未知停口。 */
    const parent = adb(['shell', 'run-as', PACKAGE, 'ls', 'files'], 30000);
    const absent = parent.code === 0
      && !String(parent.out).split(/\r?\n/).map((x) => x.trim()).includes('studio');
    if (!absent) {
      return { ok: false, error: 'run-as 读不到 files/studio 目录（应用没装 / 不是 debuggable / 读数通道坏了）' };
    }
  } else {
    names = ls.out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  }
  const hasCfg = names.includes('config.json');
  const hasSes = names.includes('session.json');
  let cfg = { enabled: false, model: '' };
  if (hasCfg) {
    const raw = readAppFileViaRunAs('files/studio/config.json');
    if (raw === null) return { ok: false, error: 'config.json 在清单里却读不回字节' };
    try { cfg = JSON.parse(raw); } catch (e) { return { ok: false, error: 'config.json 解析不了：' + e.message }; }
  }
  let cookieLen = 0;
  let source = '';
  if (hasSes) {
    const raw = readAppFileViaRunAs('files/studio/session.json');
    if (raw === null) return { ok: false, error: 'session.json 在清单里却读不回字节' };
    try {
      const doc = JSON.parse(raw);
      const sealed = String(doc.cookieCipher ?? '').trim();
      const plain = String(doc.cookie ?? '');
      cookieLen = sealed.length > 0 ? sealed.length : plain.length;
      source = String(doc.source ?? '');
    } catch (e) { return { ok: false, error: 'session.json 解析不了：' + e.message }; }
  }
  return {
    ok: true,
    result: { enabled: cfg.enabled === true, ready: cookieLen > 0, mode: 'studio', model: String(cfg.model ?? ''), source },
    absent: { config: !hasCfg, session: !hasSes },
  };
}

// [4] 本机读数通道自证（批 CT-1-f：引擎端口转发随运行面退役，这一步换成 run-as 通道自证）
console.log('\n[4/17] 本机读数通道自证（run-as）');
const runAsProbe = adb(['shell', 'run-as', PACKAGE, 'ls', 'files'], 30000);
record('本机读数通道可用（run-as）', runAsProbe.code === 0,
  runAsProbe.code === 0 ? `files 下 ${runAsProbe.out.split(/\r?\n/).filter((x) => x.trim()).length} 项` : String(runAsProbe.out).slice(0, 80));

// [5] 本机供给就绪（批 CT-1-f：不再等引擎 /health，改读本机模型权威与数据清单）
console.log('\n[5/17] 本机供给就绪（Studio 配置与会话 + 沙箱清单）');
const localAuthority = readLocalStudioAuthority();
record('本机模型权威与数据清单可读', localAuthority.ok === true,
  localAuthority.ok
    ? `enabled=${localAuthority.result.enabled} ready=${localAuthority.result.ready} model=${localAuthority.result.model || '（未设）'}`
      + ` · 配置${localAuthority.absent.config ? '缺（按 app 默认档）' : '在'} 会话${localAuthority.absent.session ? '缺（未登录）' : '在'}`
    : String(localAuthority.error).slice(0, 100));


/* 能力先读、许可后问（D5 `T-405`）：第 ⑧ 步的隔离闸是**第一次**读模型后端状态，所以"许可给错"
 * 一定损失一整轮——2026-11-13 模拟器轮实测：给了 `--allow-model` 而引擎侧 `enabled=false ready=false`，
 * 闸按设计停手（`not-capable`），台账记 `未跑 155 格`。停手是对的（许可只证明愿意花，不证明机器具备），
 * 错的是我把顺序排成"先要许可再试能力"。这里把同一个出口的读数**提前报出来**：
 * 判断仍然只在下面那一处（那一次读必须离闸最近，不能复用这一份），本行只打印不改判、不新增权威。 */
const earlyBackendProbe = readLocalStudioAuthority();
const earlyBackend = earlyBackendProbe.ok ? earlyBackendProbe.result : null;
/* 选中来源也要提前看：`local` 与本机推理、`openai:*` 与服务商配置各自决定能力，
 * 不能因为 Studio 未就绪就报"用不上"（2026-12-04 真机与 2026-12-18 AVD 各响过一次）。 */
const earlySelected = parseSelectedAccess('', readAccessSelectedFromFile());
const earlyLocal = earlySelected.known === true && earlySelected.id === 'local';
const earlyOpenAi = earlySelected.known === true && typeof earlySelected.id === 'string' && earlySelected.id.startsWith('openai:');
console.log(`  · [能力] 模型后端现读 enabled=${earlyBackend?.enabled ?? '读不出'} ready=${earlyBackend?.ready ?? '读不出'}`
  + ` ⇒ 本轮 --allow-model ${allowModel
    ? (earlyLocal
      ? '用得上（选中本机模型 local：不耗外部额度，非确定性）'
      : earlyOpenAi
        ? '用得上（选中服务商 API：就绪与鉴权由服务商配置决定）'
        : (earlyBackend?.enabled === true && earlyBackend?.ready === true ? '用得上' : '【用不上：第 ⑧ 步会按 not-capable 停手；撤回旗标重跑，或先去设备上补配置】'))
    : (earlyLocal
      ? '未给（选中本机模型 local：第 ⑧ 步会停手）'
      : earlyOpenAi
        ? '未给（选中服务商 API：第 ⑧ 步会停手）'
        : '未给（按规则路径取证；真模型那几格将按未覆盖点名）')}`);

// [6] 能力目录
console.log('\n[6/17] 能力目录（本机 core 声明）');
/* 批 CT-1-f：引擎 /search 已退役。能力面的真源是 core 自己的声明，设备上唯一读得到它的地方
 * 是设置页那张「本机能力清单（只读）」卡。🔴 这里不用 reveal / ipGoto / revealTop——
 * 它们是 const 箭头且定义在本步之后（TDZ），只用已提升的函数：uiDump / findNodes / swipeUp / screenSize。
 * 🔴 2026-11-18 实测：这张卡在设置页**最下方**，向上滑 2 次就到；旧写法用 `swipeDown`（内容往下走）
 * 8 次全在页顶反弹 ⇒ D-009 一直报"够不着"，而卡在场（手工读到「共 5 条声明」）。方向改对才是修法，
 * 判据断言一字未动。 */
const tapSettingsNav = () => {
  const nav = findNodes(uiDump(), '设置', { exact: true }).sort((a, b) => a.y - b.y);
  if (nav.length) adb(['shell', 'input', 'tap', String(nav[nav.length - 1].x), String(nav[nav.length - 1].y)], 30000);
};
tapSettingsNav();
await new Promise((r) => setTimeout(r, 1800));
const capSize = screenSize();
let capFrame = uiDump();
let capTitleSeen = capFrame.includes('本机能力清单（只读）');
/* 第一次扫描沿用真机已知可用的 8×0.5（round 14/16 这一形全绿）。 */
for (let i = 0; i < 8 && !capFrame.includes('本机能力清单'); i++) {
  swipeUp(capSize, 0.5);
  await new Promise((r) => setTimeout(r, 700));
  capFrame = uiDump();
  capTitleSeen = capTitleSeen || capFrame.includes('本机能力清单（只读）');
}
/* 兜底（2026-12-02）：慢机/冷启动时 8 次可能停在卡前；先验页（存储/模型通道/参考卡），
 * 不在就再点一次导航，然后两轮扫描（第二轮先回顶）。 */
if (!capFrame.includes('本机能力清单')) {
  if (!/存储|模型接入|参考卡/.test(capFrame)) {
    tapSettingsNav();
    await new Promise((r) => setTimeout(r, 1800));
    capFrame = uiDump();
  }
  for (let i = 0; i < 10 && !capFrame.includes('本机能力清单'); i++) {
    swipeUp(capSize, 0.5);
    await new Promise((r) => setTimeout(r, 800));
    capFrame = uiDump();
    capTitleSeen = capTitleSeen || capFrame.includes('本机能力清单（只读）');
  }
  if (!capFrame.includes('本机能力清单')) {
    for (let i = 0; i < 12; i++) {
      adb(['shell', 'input', 'swipe',
        String(Math.round(capSize.w / 2)), String(Math.round(capSize.h * 0.25)),
        String(Math.round(capSize.w / 2)), String(Math.round(capSize.h * 0.85)), '150'], 30000);
      await new Promise((r) => setTimeout(r, 250));
    }
    capFrame = uiDump();
    for (let i = 0; i < 10 && !capFrame.includes('本机能力清单'); i++) {
      swipeUp(capSize, 0.5);
      await new Promise((r) => setTimeout(r, 800));
      capFrame = uiDump();
      capTitleSeen = capTitleSeen || capFrame.includes('本机能力清单（只读）');
    }
  }
}
/* 条数行可能还在折叠线下方：抬头已见到但条数没读到 ⇒ 小步上滑最多 4 次（round 17 真机红因）。 */
let capCountM = capFrame.match(/共 (\d+) 条声明/);
for (let i = 0; capTitleSeen && !capCountM && i < 4; i++) {
  swipeUp(capSize, 0.15);
  await new Promise((r) => setTimeout(r, 600));
  capFrame = uiDump();
  capCountM = capFrame.match(/共 (\d+) 条声明/);
  capTitleSeen = capTitleSeen || capFrame.includes('本机能力清单（只读）');
}
const capTitleOk = capTitleSeen;
/* 把设置页送回顶部：第 ⑭ 步从顶部展开参考卡；D-009 停在最下方会让「展开存储」不在树里
 * （2026-12-02 AVD 轮 12 D-089）。只滚位置、不改任何卡的展开态。 */
for (let i = 0; i < 12; i++) {
  adb(['shell', 'input', 'swipe',
    String(Math.round(capSize.w / 2)), String(Math.round(capSize.h * 0.85)),
    String(Math.round(capSize.w / 2)), String(Math.round(capSize.h * 0.25)), '150'], 30000);
  await new Promise((r) => setTimeout(r, 150));
}
await new Promise((r) => setTimeout(r, 300));
recordSeen('本机能力清单卡在场且条数来自 core 声明', capTitleOk && capCountM !== null,
  capTitleOk && capCountM ? `抬头「本机能力清单（只读）」· 共 ${capCountM[1]} 条声明`
    : `首轮 8 次（含兜底）：抬头${capTitleOk ? '在' : '不在'}、条数${capCountM ? '读到' : '没读到'}（这张卡念 core 声明，不是引擎目录）`,
  '这一帧没采到那张卡，而本轮出现过"屏在变、树不变"或前台不是本应用——采不到不等于卡上写错了');

// [7] 数据清单（本机沙箱目录）
console.log('\n[7/17] 本机数据清单读全（归属基线）');
/* 归属基线（D12 EX-01）：在这一轮**第一次造数据之前**把清单读全一次。
 * 之后任何清理只能删"这次快照里没有的编号"。为什么不能拿"我导入过的那几份"当依据：
 * datasetId 由内容 sha256 决定，重导同一份表格会落回同一个编号——手机里原本就躺着
 * 同内容的那份时，导入调用成功、编号却一直是用户的。集合差才是唯一不撒谎的口径。
 * 这里必须一次读全：读的是目录（ls files/datasets），没有分页截断，
 * 但"半份清单去清场"这件事仍然成立——读不出/有孤儿都绝不当空清单（parseSandboxListing 的四档）。
 * 批 CT-1-f：原来这一步先打引擎 /exec insight_list_datasets 再读沙箱，那一格（D-011）已退役——
 * 权威只有沙箱一处，问引擎拿到的反而是临时副本的编号。 */
const baseline = sandboxInventory();
record('本轮开始前把数据集清单读全（归属基线）', baseline.safe === true,
  baseline.safe ? `${baseline.note}；后面只可能清理这之后新出现的编号` : baseline.note);
const beforeIds = baseline.safe ? baseline.ids : null;
const sessionBaselineReading = sessionInventory();
sessionBaseline = sessionBaselineReading;
console.log(`  · [会话基线] ${sessionBaselineReading.note}`);
if (allowWipeReal && !emulatorMode) {
  datasetBackup = backupDatasets(beforeIds);
  console.log(`  · [清场备份] ${datasetBackup.receipt.note}`);
}

// [8] 智能体档案（本机合成那一枚，从真帧读名字/类别/工具面）
console.log('\n[8/17] 本机智能体档案与类别声明');
/* 批 CT-1-f：档案不再由引擎 /search 下发，而是 InProcessAgents 本机合成一枚。
 * 页面 IA 已把「分析由…」声明搬进聊天设置气泡；这里不再去概览页找一个已经不存在的入口，
 * 真实帧读数延到第 [12] 步进入聊天后完成，避免把导航搬家误判成档案缺失。 */
const LOCAL_AGENT_ID = 'stragent-in-process';
const LOCAL_AGENT_NAME = '本机分析（进程内）';
console.log(`  · [延后取证] 档案声明已随分析设定搬进聊天页；第 [12] 步从真帧核对名字、类别与工具面（id=${LOCAL_AGENT_ID}）`);

/* 模型后端隔离闸（D12 EX-01）：批 CT-1-f 第五片之后，全轮第一次真的产报告在第 ⑿ 步（第 ⑨ 步只落一份表，不出报告）。
 * 本机那路读到的 Studio 若已由用户打开（enabled=true）或已登录（ready=true），这一跑就会
 * 花用户的模型额度、并可能改写用户的会话状态——而"回归"这件事本身没被授权过模型消费。
 * 三条硬规矩：读不到状态按"未知"停止（没读到 ≠ 没开）；开着又没许可 ⇒ 停止；
 * **绝不为凑绿去翻用户的开关或注销用户的登录态**（那是改用户的数据）。
 * 不使用 AI 模型可用（enabled=false 且未登录）时才继续——那才是"零模型请求"的证据。 */
/* A1（批 CT-1-pre；批 CT-1-f 换源）：闸读**本机权威**而不是引擎 /studio/status。
 * 「app 实跑路径」那一源已随 prefs 键 analysis.path 与两档枚举真删而退役——只剩一条路，没有可问的。
 * 报告出来之后仍有第三源（由谁生成 auditBranch）在下面反核一次，且**不再豁免进程内那一路**。
 * 只读不写：翻用户的开关或注销登录态是改用户的数据，比判据红严重。
 * 这一次读必须离闸最近，不复用上面那份提前报数（同一口径，两次独立读）。 */
const studioProbe = readLocalStudioAuthority();
/* D5-T-419：模型闸还要知道这一轮选中的是哪一枚（prefs access.selected）。
 * 与后面那份 prefs 读分开：这一读必须离闸最近；读不到按未知交给闸，不折成默认档。 */
const selectedPrefs = adbCat('shared_prefs/datainsight.ui.xml');
const accessSelectedFile = readAccessSelectedFromFile();
const selectedAccess = parseSelectedAccess(selectedPrefs.code === 0 ? selectedPrefs.buf.toString('utf8') : '', accessSelectedFile);
const modelIsolation = assertModelIsolation({ status: studioProbe, allowModel, selected: selectedAccess });
if (modelIsolation.safe !== true) {
  console.error(`\n[x] 模型后端隔离不可证，停在这里（第 ⑨ 步之前，一条报告都没产）：\n  · ${modelIsolation.note}`);
  /* 停手要带着"当时屏上是谁"——"读不到状态"有至少两种成因（引擎真的没起 / 前台被别的 App 占着，
   * 我们连自己那一侧的窗口都摸不到）。w31 就是这么停的，而日志里只有"读不到"三个字，
   * 归因只能靠人事后想起自己开过系统选择器：**没观察到的因果不写进判词，但观测到的现场要打出来**。 */
  console.error(`  · 现场：本轮 APK 已装，当前前台窗口=${focusLine() || '（读不到 focus 那一行）'}`);
  console.error('  未覆盖：本机导入动线（粘贴表格文本落库）、界面走查 [12/17] 全流程、空态一键到报告 [16/17]');
  console.error('  两条出路：① 明确许可真模型 → 追加 --allow-model；② 在设备上把模型后端关掉（由人做，不由脚本做）。');
  finishEarly('模型后端隔离不可证：第 ⑨ 步之后（本机导入动线 / 界面走查 / 空态一键）全部没跑，未覆盖由台账逐条点名');
}
console.log(`  · 选中来源：${selectedAccess.note}`)
console.log(`  · 模型后端：${modelIsolation.note}`)
/* 外部面板动线"未接线"那句宣告搬进 `printRoundNotices()`（批 AI）：它在正常收场与提前收场
 * 两条路径上都要出现，而这一行所在的位置在模型闸之后——短轮走不到这里，宣告就会整轮消失。 */

/* 自动归档的副作用先判（D11 F01 第 1 条静态路径）：分析成功会**自动**往报告历史里写一条。
 * 自 D-067（2026-11-29）起历史**不设硬上限**：写新条目不再淘汰旧条目，
 * 条数只进读数，不再当"能不能产出"的闸；仍在闸上的只剩会话容量与列角色记忆
 * （见 `stateSafety`）。S-1（2026-12-29）起归档落在 `files/reports/*.json`，
 * 条数按该目录的 `.json` 文件现数（旧 APK 才退回 prefs `report.history`）。 */
const prefsRead = adbCat('shared_prefs/datainsight.ui.xml');
const history = readHistoryCount();
const uiBackupPath = path.join(shotsDir, `datainsight.ui-${logStamp}.xml.bak`);
let uiBackupOk = false;
if (prefsRead.code === 0) {
  try {
    fs.mkdirSync(shotsDir, { recursive: true });
    /* 按字节落盘：走 `adb shell cat` 那份读数带 5 枚设备侧 tty 加的 CR（见 `adbCat` 的注释），
     * 拿它当"原件"去比，比的是自己的错。 */
    fs.writeFileSync(uiBackupPath, prefsRead.buf);
    uiBackupOk = verifyBackup({
      originalBytes: prefsRead.buf.length,
      backupBytes: fs.statSync(uiBackupPath).size,
    }).ok;
  } catch {
    uiBackupOk = false;
  }
}
/* 本轮回写 UI 状态的许可。
 * 批 AA（用户 2026-11-02 授权「把那套有凭据的能力扩展并在真机验证」）：原来这一格在真机上
 * **恒为 false**，理由是"用户手机上回写 prefs 可能覆盖他这轮自己存的东西"。那句顾虑没有被
 * 消除——它是被**换成有凭据的东西**：许可表里 `prefs` 那一档（型号自证 + 到期时刻 + 范围覆盖）
 * + 当场备份的**逐字节**回执（设备侧 sha256 与宿主侧同一枚）+ 每条退出路径还原 + 还原后逐字节核对。
 * 五件缺一件 ⇒ 仍然不回写，回到"恒 false"那一档。专用模拟器那条路一字未动，两份许可不互借。 */
const prefsName = 'datainsight.ui.xml';
const prefsDeviceHash = prefsRead.code === 0
  ? (String(adb(['shell', `run-as ${PACKAGE} sha256sum shared_prefs/${prefsName}`], 30000).out || '').trim().split(/\s+/)[0] || '').toLowerCase()
  : '';
const prefsHostHash = uiBackupOk
  ? crypto.createHash('sha256').update(fs.readFileSync(uiBackupPath)).digest('hex')
  : '';
/* 备份回执按逐字节判，不再只按长度：`verifyBackup()` 至今比的是字节数，而"改了一个字段、
 * 长度没变"那种备份恰好从长度尺子底下走过去（D-121 当年立的正是这条）。 */
const prefsReceipt = judgeBackupReceipt({
  listed: prefsRead.code === 0 ? [prefsName] : undefined,
  fetched: uiBackupOk ? [prefsName] : [],
  deviceHashes: [[prefsName, prefsDeviceHash]],
  hostHashes: [[prefsName, prefsHostHash]],
});
const prefsEntry = wipePick.entry;
const prefsAdmission = !emulatorMode && allowWipeReal
  ? realWipeAdmission({
    target: { ...target, qemu: qemuProp }, entry: prefsEntry, now: Date.now(),
    requestedScope: ['prefs'], backup: prefsReceipt,
  })
  : { proceed: false, reasons: ['本轮没请求 --allow-wipe-real：真机回写 prefs 的许可不生效'], note: '' };
const canRestoreUi = uiBackupOk && (target.dedicated === true || prefsAdmission.proceed === true);
uiRestoreState = uiBackupOk ? { bytes: prefsRead.buf, localHash: prefsHostHash, canRestore: canRestoreUi } : null;
const uiSafety = stateSafety({
  willArchive: true,
  historyCount: history.known ? history.count : null,
  /* 列角色记忆只有 [12] 的"展开/收起"动作，没有一次 selectRole，所以这一轮不写 role.memory；
   * 以后谁在走查里加了选列，就必须把这个标志翻成 true（翻了才会进未覆盖账）。 */
  touchesRoleMemory: false,
  canRestoreAppState: canRestoreUi,
  hasStudioSession: modelIsolation.mode === 'real',
});
console.log(`  · UI 状态：${brief(history.note, 60)}${uiBackupOk ? ' · prefs 已备份' : ' · prefs 未备份'} · 还原许可=${canRestoreUi ? '有（专用模拟器）' : '无'}`);
/* 报告历史不设硬上限：条数只用于说明，不再是"能不能产出"的闸。 */
record('本轮产报告不会挤掉用户的历史归档', uiSafety.canRunArtifactProducingChecks,
  uiSafety.canRunArtifactProducingChecks ? uiSafety.note || '历史不设上限，不自动淘汰旧条目' : uiSafety.notCovered.join('；'));
const sessionCapacityOk = sessionBaseline.safe && sessionBaseline.ids.length <= SESSION_MAX - SESSION_RESERVE;
if (!sessionBaseline.safe) {
  skipGroup('会话容量基线读不回（零报告产出）', ['本轮产报告不会挤掉用户会话（容量不足时零产出）'],
    `${sessionBaseline.note}：无法证明轮前会话不会被容量淘汰，本轮不产报告`, 'no-basis');
} else {
  record('本轮产报告不会挤掉用户会话（容量不足时零产出）', true,
    sessionCapacityOk
      ? `轮前 ${sessionBaseline.ids.length} 个会话，预留 ${SESSION_RESERVE} 个后仍低于上限 ${SESSION_MAX}`
      : `轮前 ${sessionBaseline.ids.length} 个会话，预留 ${SESSION_RESERVE} 个会越过上限 ${SESSION_MAX}：本轮零报告产出`);
}
const artifactSafetyOk = uiSafety.canRunArtifactProducingChecks && sessionCapacityOk;
if (!artifactSafetyOk) {
  console.error('\n[x] 归档/会话安全不可证，停在这里（第 ⑨ 步之前，一条报告都没产）：\n  · ' + uiSafety.notCovered.join('\n  · '));
  console.error('  出路：① 在设备上删掉几条旧会话腾出会话容量；② 换登记过的专用模拟器（--dedicated-avd），本轮结束由脚本还原 prefs；');
  console.error('  · 界面提示：' + (uiSafety.note || '（无）'));
  finishEarly('归档/会话安全不可证：第 ⑨ 步之后（本机导入动线 / 界面走查 / 空态一键）全部没跑，未覆盖由台账逐条点名');
}

// [9] 本机导入动线：界面「粘贴表格文本」→ 产品自己落库 → 权威清单交出这一枚编号
console.log('\n[9/17] 本机导入动线（界面粘贴表格文本 → 权威清单多出这一枚）');
/* 打字前关输入法：当前中文 IME 会把 ASCII 标点转全角并丢字（见 disableImeForTyping 的注释）。
 * 收尾在正常/提前/退出三条路上还原；没关掉时下面的逐字读回校验会兜住。 */
const imeOff9 = disableImeForTyping();
console.log(`  · [输入法] ${imeOff9.note}`);
if (!imeOff9.ok && emulatorMode) {
  finishEarly('ASCII 输入法未钉住：第 ⑨ 步禁止发键，避免把输入法改写当成产品缺陷');
}
/* 批 CT-1-f 第五片：这一步原来打引擎 `/exec` 三条（导入 / 出报告 / 追问）。
 * 出报告与追问那六格（D-023…D-028）在本机侧没有对应物——`InProcessReports` 明写「上游没交的键
 * 一律留空而不是造值」（steps / calls / failed / prompt 全空），追问那一路 `reused` 恒 false ⇒
 * 六格逐条退役并在台账各写取代者，不重指、不编一个本机没有的读数顶位。
 * 导入这一格换成**走产品自己的动线**：数据集页 →「粘贴表格文本（CSV / TSV / HTML 表格）」→ 填名称与表格文本 →「导入」，
 * 那一条 D7 任务早就写明「同批给 D-022 与 D-051 各自说清验的是哪一侧的导入」——从此它验的是本机这一侧。
 * 编号的出处是第 ⑦ 步那份导入前快照与现在这份的**集合差**：内容相同会落回同一枚编号，
 * 「我导入过」证明不了「这枚是我造的」（EX-01 ② 同一条口径，也是下面清理那一格只删集合差的理由）。
 * 🔴 载荷只能是 ASCII 且每段不超过 64 字（纯层 `inputSafety` 那两条硬上限）；换行不许整串发
 *   （控制字符被 `normalizeForTyping` 删掉 ⇒ 整表粘成一行，那是把我方的发键缺陷记成产品的解析缺陷），
 *   所以逐行发、行间落一次真回车（keyevent 66）。
 * 🔴 这一段只能用**已提升**的函数：`reveal` / `revealTop` 是后面才赋值的 const，在这里调用直接
 *   ReferenceError（第三片踩过的那条 TDZ）。
 * 🔴 这一步不再产报告：全轮第一次真出报告改到第 ⑿ 步，模型隔离闸仍在它之前，位置一字未动。 */
const REGRESSION_FIXTURE = 'regressionfixture';
const PASTE_ENTRY_LABEL = '粘贴数据或文字';
const CSV_FIELD_LABEL = '数据或文字（表格第一行为表头';
const NAME_FIELD_LABEL = '名称（可留空';
/* ① 走到数据集页，再把入口滑进视野（滚动次数进红话：「界面上没有」与「在下面没露脸」是两件事）。 */
let a9Frame = uiDump();
if (findNodes(a9Frame, NAV_TARGET, { exact: true }).length) tapNode(a9Frame, NAV_TARGET, { bottom: true });
await new Promise((r) => setTimeout(r, 1800));
a9Frame = uiDump();
/* P6.2 布局：导入区只剩「导入文件」+「粘贴数据或文字」；后者打开统一粘贴面板
 * （剪贴板/拍照也在面板里）。面板已开（读到数据或文字输入框）就不再点。 */
const a9ExpandImportPaths = async (frame) => {
  if (findNodes(frame, CSV_FIELD_LABEL, { exact: false }).length) return frame;
  if (!findNodes(frame, PASTE_ENTRY_LABEL, { exact: true }).length) return frame;
  tapNode(frame, PASTE_ENTRY_LABEL, { exact: true });
  await new Promise((r) => setTimeout(r, 900));
  return uiDump();
};
/* 切页首帧可能带着上一屏的滚动位置（与第 ⑪ 段同一条教训）：先回顶再展开。 */
for (let i = 0; i < 8 && !findNodes(a9Frame, IMPORT_ENTRY_LABEL, { exact: true }).length; i++) {
  swipeDown(capSize, 0.5);
  await new Promise((r) => setTimeout(r, 600));
  a9Frame = uiDump();
}
a9Frame = await a9ExpandImportPaths(a9Frame);
let a9Swipes = 0;
while (!a9Frame.includes(PASTE_ENTRY_LABEL) && a9Swipes < 6) {
  swipeUp(capSize, 0.35);
  a9Swipes += 1;
  await new Promise((r) => setTimeout(r, 900));
  a9Frame = await a9ExpandImportPaths(uiDump());
}
/* ② 打开对话框，按 label 的 y 找那两个输入框。label 与 editor 不同源才不至于拿我自己
 *    写的定位词去证明「我定位到了」（与第 ⑰ 段分析目标那一格同一口径）。 */
/* 按 label 的 y 配**最近**的那颗输入框。抽成段内函数是因为要用两次：开框时配一次，
 * 键盘弹起、对话框位移之后**再配一次**——拿开框时的旧坐标去点第二格，点的就是别处
 * （2026-11-14 模拟器轮实抓：五行一个字都没进表格文本格）。 */
const a9EditorNear = (frame, label, preferLower = false) => {
  const hit = parseFrameNodes(frame).find((n) => String(n.text ?? '').includes(label));
  if (!hit) return null;
  const candidates = findEditors(frame)
    .map((e) => ({ e, d: Math.abs(e.y - hit.y) }))
    .filter((x) => x.d < 300);
  if (preferLower) return candidates.sort((a, b) => b.e.y - a.e.y)[0]?.e ?? null;
  return candidates.sort((a, b) => a.d - b.d)[0]?.e ?? null;
};
/* 读回那一格：先按中心坐标认，认不到就用整帧兜底并**说明是兜底**；两堆都空交 null
 * （null＝读不回，与"读到空串"是两件事，不许混——C-040）。 */
const a9BoxText = (frame, box) => {
  const t = editorTexts(frame, box);
  if (t.atBox.length) return t.atBox.join(' / ');
  if (t.all.length) return `（按坐标认不到那一格，整帧兜底）${t.all.join(' / ')}`;
  return null;
};
let a9Dialog = '';
let a9NameBox = null;
let a9CsvBox = null;
let a9BoxClash = false;
/* P6.2 起对话框标题也叫「粘贴数据或文字」：a9ExpandImportPaths 可能**已经把面板打开**，
 * 此时若仍按"出现入口就算没打开"去判，会再点一次并落进'入口在+字段也在'的空档，
 * a9Dialog 停在空串 ⇒ 两个输入框一个都配不到（真机 2026-12-10 第 ⑨ 步实测）。
 * 先认"字段已经在"这一支：面板已开就直接拿这一帧定位。 */
if (a9Frame.includes(CSV_FIELD_LABEL)) {
  a9Dialog = a9Frame;
} else if (a9Frame.includes(PASTE_ENTRY_LABEL)) {
  tapNode(a9Frame, PASTE_ENTRY_LABEL);
  await new Promise((r) => setTimeout(r, 1200));
  a9Dialog = uiDump();
}
if (a9Dialog) {
  /* 取**最近**的那一格而不是"容差内 y 最小的那一格"：名称格压在表格文本格上面，
   * 按 y 升序取第一会把表格文本的 label 也配到名称格上（300 的容差两边都进），
   * 于是五行 CSV 全敲进 singleLine 的名称格——那会读成"产品没落库"，其实是配错框。 */
  const a9Near = (label, preferLower = false) => a9EditorNear(a9Dialog, label, preferLower);
  a9NameBox = a9Near(NAME_FIELD_LABEL);
  a9CsvBox = a9Near(CSV_FIELD_LABEL, true);
  /* 两格配到同一颗一定是配错了：那样五行会全敲进名称格（它是 singleLine），
   * 而"产品没落库"会被读成缺陷。宁可这一格按未跑宣布，也不在配错框的情况下发键。 */
  if (a9NameBox && a9CsvBox && a9NameBox.x === a9CsvBox.x && a9NameBox.y === a9CsvBox.y) {
    a9BoxClash = true;
    a9CsvBox = null;
  }
}
/* ③ 名称格 singleLine ⇒ 靠点按取焦点，不发回车；表格文本格逐行发，行间落一次真回车。
 *    🔴 实参一律写成字面量：T-INPUTSAFE-1 那把尺只允许闸门出口那一处接变量，调用点接变量
 *    就等于把"来源由我们自己都不知道是什么的字符串"往设备 shell 里送。
 *    🔴 名字在第 ⑿ 步还要当卡标题去认那张卡（它是常量），两边同一个值 ⇒ 发键之前当场对一次账：
 *    写歪了先红在我方这一格（按未跑宣布），不许让第 ⑿ 步替我红成「产品找不到卡」。 */
const a9Typed = { name: null, rows: [], csvBefore: null, csvInBox: null };
const a9NameLiteralOk = REGRESSION_FIXTURE === 'regressionfixture';
let a9InputOk = false;
let a9SubmitFrame = a9Dialog;
if (a9NameBox && a9CsvBox && a9NameLiteralOk) {
  adb(['shell', 'input', 'tap', String(a9NameBox.x), String(a9NameBox.y)], 30000);
  await new Promise((r) => setTimeout(r, 900));
  a9Typed.name = typeText('regressionfixture', '导入对话框名称格（本机导入动线）');
  /* 键盘弹起后对话框会位移：重新取帧、重新按 label 配框，再点表格文本格。
   * 拿开框时的旧坐标去点第二格，点的就是别处（2026-11-14 模拟器轮实抓的那条形）。 */
  const a9AfterName = uiDump();
  const a9CsvFresh = a9EditorNear(a9AfterName, CSV_FIELD_LABEL, true) ?? a9CsvBox;
  adb(['shell', 'input', 'tap', String(a9CsvFresh.x), String(a9CsvFresh.y)], 30000);
  await new Promise((r) => setTimeout(r, 900));
  const a9CsvFrame = uiDump();
  a9CsvBox = a9EditorNear(a9CsvFrame, CSV_FIELD_LABEL, true) ?? a9CsvFresh;
  /* 送字**之前**先取一次那格的读数：没有基线，"读到一串字"分不清是载荷落地还是 hint 原文
   * （框空时 uiautomator 交出的是 hint——D-134 立的正是这条对照，不在这儿另造一套判定）。 */
  a9Typed.csvBefore = a9BoxText(a9CsvFrame, a9CsvBox);
  /* 2026-11-22 实测：`input text` 之后紧跟回车，字符会与下一行交错（`West,` 注成 `W，est`、
   * `s` 变全角逗号），落成 1 列数据集再把下游报告/追问全判成产品红。逐行发完先等落字，再回车。 */
  const a9Enter = async () => {
    await new Promise((r) => setTimeout(r, 1200));
    adb(['shell', 'input', 'keyevent', '66'], 30000);
    await new Promise((r) => setTimeout(r, 800));
  };
  /* 实参一律写**字面量**：输入安全锁按 `typeText(` 的调用点扫，包一个参数化 helper 会被
   * 读成"用户来源的变量正在往设备 shell 里走"（本仓同一把锁，2026-11-22 当场被它拦下）。 */
  a9Typed.rows.push(typeText('store,month,sales', '导入对话框表格文本格'));
  await a9Enter();
  a9Typed.rows.push(typeText('East,2026-01,1200', '导入对话框表格文本格'));
  await a9Enter();
  a9Typed.rows.push(typeText('West,2026-01,980', '导入对话框表格文本格'));
  await a9Enter();
  a9Typed.rows.push(typeText('East,2026-02,1510', '导入对话框表格文本格'));
  await a9Enter();
  a9Typed.rows.push(typeText('West,2026-02,760', '导入对话框表格文本格'));
  await a9Enter();
  await new Promise((r) => setTimeout(r, 500));
  /* 读回一次：把"字没进框"与"进了框而产品没落库"分开（闸门放行 ≠ 落地，D-134 同一族）。
   * 这里只取那格现读到的文本，不据此判产品——它只用来让"对话框仍开着"那句说得出为什么。 */
  a9SubmitFrame = uiDump();
  /* 关掉 IME 后软键盘不弹，对话框位置与开框时不同 ⇒ 按 label 重新定位那一格再读；
   * 拿旧坐标会落到整帧兜底，把名称格也读进来（第 7 轮实测）。
   * 第 8 轮又实测：无 IME 时那一格在树里不再是 `android.widget.EditText`（Compose 把正文渲染成
   * 文本节点），按控件类读只能读到名称格 ⇒ 逐字校验改在**整帧文本节点**里找与载荷相等的那一条。 */
  const a9CsvReadBox = a9EditorNear(a9SubmitFrame, CSV_FIELD_LABEL, true) ?? a9CsvBox;
  a9Typed.csvInBox = a9BoxText(a9SubmitFrame, a9CsvReadBox);
  const a9BoxNorm = (s) => String(s ?? '').replace(/\s+/g, '');
  const a9PayloadNorm = a9BoxNorm('store,month,sales\nEast,2026-01,1200\nWest,2026-01,980\nEast,2026-02,1510\nWest,2026-02,760');
  /* Compose 1.13 会把多行正文拆成多个语义文本节点；读回必须按输入框边界把子树文本拼回来，
   * 不能再要求某一个节点逐字等于整个载荷（旧写法把名称格当成正文格，触发假红）。 */
  const a9CsvText = parseFrameNodes(a9SubmitFrame)
    .filter((n) => {
      if (!n.text || !a9CsvReadBox?.box) return false;
      const [x1, y1, x2, y2] = a9CsvReadBox.box;
      return n.x !== null && n.y !== null && n.x >= x1 && n.x <= x2 && n.y >= y1 && n.y <= y2;
    })
    .map((n) => n.text
      .replace(/&#10;/g, '\n')
      .replace(/&#13;/g, '\r')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&'))
    .join('\n');
  const a9Matched = a9BoxNorm(a9CsvText).includes(a9PayloadNorm) ? a9CsvText : '';
  const a9InputOkNow = a9Matched !== '';
  a9InputOk = a9InputOkNow;
  if (a9Matched) a9Typed.csvInBox = a9Matched;
  if (a9InputOk) {
    /* 确认/取消放在输入框上方，键盘弹起时先把它们滚回视野，再点「导入」。
     * 旧版按钮在 AlertDialog 底部，会被键盘整块盖住——XML 里有节点不等于用户点得到。 */
    for (let i = 0; i < 4; i++) {
      adb(['shell', 'input', 'swipe',
        String(Math.round(capSize.w / 2)), String(Math.round(capSize.h * 0.42)),
        String(Math.round(capSize.w / 2)), String(Math.round(capSize.h * 0.72)), '180'], 30000);
      await new Promise((r) => setTimeout(r, 350));
    }
    a9SubmitFrame = uiDump();
  }
}
/* ④ 点「导入」，再用「对话框有没有真走开」分清**是我们的点没落上**还是**产品没落库**：
 *    软键盘弹着时那颗按钮的 bounds 可能在屏外，点了没反应——那种形状不许记成产品红。
 *    这里不按 BACK 收键盘：AlertDialog 的 BACK 就是「取消」，按下去等于我方把导入撤了。 */
const a9SubmitHits = (a9NameBox && a9CsvBox && a9NameLiteralOk && a9InputOk) ? findNodes(a9SubmitFrame, '导入', { exact: true }) : [];
let a9DialogStillOpen = true;
if (a9SubmitHits.length) {
  tapNode(a9SubmitFrame, '导入', { exact: true });
  await new Promise((r) => setTimeout(r, 1500));
  a9DialogStillOpen = uiDump().includes(CSV_FIELD_LABEL);
}
let datasetId = '';
const a9NotWalked = () => {
  if (!a9NameLiteralOk) {
    return `夹具名两处写歪了：常量是「${REGRESSION_FIXTURE}」而发键那句是 'regressionfixture' ⇒ 我方自己的对账没过，不发键`;
  }
  /* 顺序即归因：入口/对话框没建立时，读回值天然是 null；先报「读回不一致」会把
   * "这一格根本没被观察"误报成"字送坏了"（2026-11-26 真机轮：文案随 5.4 改成
   * 「…/ HTML 表格」而本常量没跟，0 字节的对话框被写成读回失败）。 */
  if (!a9Frame.includes(PASTE_ENTRY_LABEL)) {
    return `数据集页滚了 ${a9Swipes} 帧仍没读到「${PASTE_ENTRY_LABEL}」这一行：入口那一步没做成，落库无从谈起`;
  }
  if (!(a9NameBox && a9CsvBox)) {
    if (a9BoxClash) return '两个 label 配到同一颗输入框（名称格与表格文本格撞成一颗）⇒ 定位失败，不发键：在配错框的情况下发出去的五行会被读成"产品没落库"';
    const got = [a9NameBox ? '名称' : '', a9CsvBox ? '表格文本' : ''].filter(Boolean).join(' / ');
    return `对话框里两个输入框只定位到 ${got || '一个都没有'}（这一帧 ${a9Dialog.length} 字节）：没焦点就不发键`;
  }
  if (!a9InputOk) {
    return `表格文本格读回与载荷不是同一串（读回「${brief(String(a9Typed.csvInBox ?? '读不回'), 80)}」）⇒ 输入注入损坏，不点「导入」：坏输入造出的数据集不能当产品证据`;
  }
  if (!a9SubmitHits.length) {
    return `键发了，可发完字那一帧里找不到那颗「导入」（${a9SubmitFrame.length} 字节 · 表格文本格送字前「${brief(String(a9Typed.csvBefore ?? ''), 40) || '没读到'}」/ 送字后「${brief(String(a9Typed.csvInBox ?? ''), 40) || '没读到'}」）`;
  }
  /* 前后读到同一串**且那一串真读到了** ⇒ 字没进框（那一串也可能是 hint 原文，所以看的不是
   * "有没有读到字"而是"有没有变"）：按我方发键失败宣布，不记产品红。
   * 读不回（null）是另一件事：那是"这一格没被观察到"，不许说成"字没进框"。 */
  const a9Before = a9Typed.csvBefore === null ? '读不回' : `「${brief(a9Typed.csvBefore, 40)}」`;
  const a9AfterTxt = a9Typed.csvInBox === null ? '读不回' : `「${brief(a9Typed.csvInBox, 40)}」`;
  return a9Typed.csvInBox !== null && a9Typed.csvInBox === a9Typed.csvBefore
    ? `点过「导入」而对话框仍开着：表格文本格送字前后读到同一串 ${a9AfterTxt} ⇒ 五行一个字都没进框，这是我方发键失败，不记产品红`
    : `点过「导入」，对话框仍开着：表格文本格送字前 ${a9Before} → 送字后 ${a9AfterTxt}（那颗键在表格文本为空时是禁用的）`;
};
if (a9DialogStillOpen && a9SubmitHits.length > 0 && a9Typed.csvInBox === null) {
  /* 读不回那一格 ⇒ 这一轮没观察到"字进没进框"：既不是产品红，也不许说成我方发键失败。 */
  skipGroup('本机导入动线（表格文本那一格读不回，判不了字进没进框）', ['导入一份表格'],
    '点过「导入」而对话框仍开着，但送字前后都认不到那一格（键盘弹起后对话框会位移，整帧兜底也没有 EditText）：读不回不等于没进框，这一格没处取证', 'no-basis');
} else if (a9DialogStillOpen) {
  skipGroup('本机导入动线（对话框那一步没走到落库之前）', ['导入一份表格'], a9NotWalked(), 'not-run');
} else if (beforeIds === null) {
  /* 这一格断的是"清单里多出恰好一枚"，可比的那一侧是第 ⑦ 步那份导入前快照。
   * 快照本身没读全时不许拿"现在读到的份数"顶位——那是把**我方没基准**记成**产品没落库**
   * （C-023 / C-040 同一族：读不出与"没有"必须分开）。 */
  skipGroup('本机导入动线（第 ⑦ 步的导入前快照没读全，没有可比的那一侧）', ['导入一份表格'],
    '对话框已走开，但归属基线不在 ⇒ 集合差算不出来，这一格没处取证', 'no-basis');
} else {
  /* ⑤ 编号只认沙箱清单的集合差。产品落库是写盘的，**轮询**到多出那一枚为止，不等满 N 秒。 */
  let a9After = sandboxInventory();
  let a9NewIds = [];
  for (let i = 0; i < 10; i++) {
    a9After = sandboxInventory();
    a9NewIds = a9After.safe ? a9After.ids.filter((x) => !beforeIds.includes(x)) : [];
    if (a9NewIds.length > 0) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (a9After.safe !== true) {
    skipGroup('本机导入动线（点完导入后清单读不回）', ['导入一份表格'],
      `${a9After.note}：读不出不等于没落库，这一格没有可比的另一侧`, 'no-basis');
  } else {
    datasetId = a9NewIds.length === 1 ? a9NewIds[0] : '';
    record('导入一份表格', a9NewIds.length === 1,
      a9NewIds.length === 1
        ? `走产品自己的粘贴导入：名称「${REGRESSION_FIXTURE}」· 发出 ${a9Typed.rows.length} 行 ASCII 表格 · 权威清单多出 ${datasetId}`
        : a9NewIds.length === 0
          ? `对话框已走开，可沙箱清单与第 ⑦ 步快照的集合差是空（现读 ${a9After.ids.length} 份，全在快照里）：一份都没落进权威`
          : `一次粘贴落进 ${a9NewIds.length} 枚编号（${a9NewIds.join('、')}）：产品承诺一次导入出一份表，多出就是记账记重了`);
  }
}

/* 输入注入损坏 ⇒ 不用坏输入造数据集：后续聊天/报告段没有可信夹具，整轮到此作废
 * （比让 12 条报告判据红在坏数据上诚实；修法见上面 a9Row 的注释）。 */
if (!a9InputOk) {
  console.error('\n[提前收场] 第 ⑨ 步：表格文本格读回与载荷不一致（输入注入损坏）——本轮不以坏输入作产品判据');
  process.exit(2);
}

// [10] 用户数据目录落地
console.log('\n[10/17] 数据目录');
/* 批 CV（2026-11-15）逐格重对账，本格三件各按**载体现读**处置，不按标题关键词：
 * · `D-029`「插件清单在设备上」**退役**：它读 `files/app/host/manifests`，那是引擎解压 app.zip
 *   产生的目录。现读 app 源码对 `files/app` / `manifests` **零命中**（没人创建），设备上那份
 *   目录时间是 **2026-11-07**——旧 payload 安装的残留。⇒ 这一格是**靠残留撑着的假绿**，
 *   全新安装必红。取代者＝`D-164`（能力清单卡念 core 声明）。
 * · `D-030`「插件声明在设备上」**退役**：它读 `files/DataInsight.capability.json`，而全 app 源码
 *   **零 `assets` 读取**（`HostApplication` 只做前后台标记），没人把随包声明拷进 files/；
 *   设备上那份时间是 **2026-10-26**。声明本身仍随包发货，但它的核对属**包侧**：
 *   取代者＝`audit-apk.reconcileEvidence`（包内声明与仓库根逐字比字节，PC 侧每轮出包必跑）。
 * · `D-031`「用户数据目录在位」**载体重指**：`files/data` 是引擎那份，现仅作一次性迁移源
 *   （`AppViewModel` 的 `NodeDatasetMigration.migrate`），**没有创建方**；用户数据的现权威是
 *   沙箱 `files/datasets`（`DatasetSandbox`，唯一出处）。标题与意图不变，只换读的那个目录。
 * 三件都留痕在台账（retired 写原因）与本节，历史读数不追改。 */
const dataDir = adb(['shell', 'run-as', PACKAGE, 'ls', '-d', 'files/datasets'], 60000);
record('用户数据目录在位', dataDir.code === 0 && /files\/datasets/.test(dataDir.out), dataDir.out.trim().slice(0, 60));
/* 批 CU（2026-11-15）：`D-032`「payload 版本标记一致」整格退役——`files/.payload-version` 的
 * 写入方 PayloadInstaller 与它的出处 assets/payload-version.txt 都已删，这一格没有对象了。
 * 取代者＝无（不许拿"设备上有个文件"顶位）；包的身份改由 D-119 的构建来源对账单独承担。
 * 台账里那一行挂 retired 并写明理由，历史读数不追改。 */

// [11] 界面走查：概览（只读仪表盘）、「分析」页（记录列表 + 内置功能入口）
console.log('\n[11/17] 界面走查：概览 / 「分析」页');
/* 批 AB：界面段开头复查屏幕是否还醒着（真机第六轮：息屏之后二十多条界面判据报成产品缺陷）。 */
await wakeGuard('第 ⑪ 步（界面走查开始）');
const size = screenSize();
/* 批 AX（`T-SCREENH-1`）：兜底尺寸**必须写在产物里**，不然下一轮读到"带外/带内"的人会以为那是量出来的。
 * `measured: false` 时占比类结论由纯层记 `unreadable`（见 `judgeNavTapLanding` 那一档），这里只负责说出现场。 */
if (!size.measured) console.log('  [环境] 屏幕尺寸读不到（`wm size` 没回 "WxH"）：滑动量按兜底 1080x2400 发，带内/带外这类占比结论改记"没观察过"');
/* 更大的智能体模块（多了「分析设定」一步）会把下方内容推出屏幕，而界面树只含
 * 屏上节点。断言/点击前先滑到目标出现——这不是等结果，是把「可达」验实。
 * `ratio` 是每次滑动的行程占屏高比例：目标只有一行时（如缺步提示），
 * 半屏一跳可能正好把它跨过去（两帧都不含它），这时用小步长多滑几次。 */
const reveal = async (needle, { exact = true, maxSwipes = 6, ratio = 0.5 } = {}) => {
  let cur = uiDump();
  let lastGood = cur;
  let stuck = 0;
  let moved = false;
  for (let i = 0; i < maxSwipes; i++) {
    if (findNodes(cur, needle, { exact }).length) return cur;
    /* 批 AD：滑动段自己也要复查屏幕。这一族的行程由调用方传参（`maxSwipes` 今天有 6 / 24 / 40
     * 三种），段首那一次复查照不到第 20 屏之后；每 12 次滑动查一次（默认 6 次的那一档根本不触发，
     * 所以短滑动没有额外开销）。`wakeGuard` 是**函数声明**（批 AB 那次的 TDZ 教训），可以在它之前调用。 */
    if (i % 12 === 11) await wakeGuard('reveal 往回扫的那一段');
    swipeUp(size, ratio);
    await new Promise((r) => setTimeout(r, 900));
    const next = uiDump();
    // 抓取失败（空树）时退回上一帧继续判定：界面不会因为一次 dump 失败就清空。
    if (next) {
      /* 到底了就别再滑：连续**两**帧逐字相同说明这一滑没产生位移（页面已到末尾，
       * 或这一滑正落在不动的地方），继续滑只是把同样的东西再看一遍。要两帧才认，
       * 是因为一次巧合的相同帧就宣布"到底"，会把还在下面的目标判成"不存在"（假红）。
       * 加这一条是为了把 `maxSwipes` 放心放大：报告正文的长度随"详尽程度 × 由谁生成"变
       * （2026-10-27 真机：模型驱动的详尽报告让「查看交给智能体的提示词」滑到 8 屏还没露出），
       * 固定行程在一台小屏上就是撞墙。判据本身一字未动——仍然是"滑到它出现"，
       * 只是允许它一路滑到页面底（D5-T-071）。
       *
       * 「到底」只在**已经动过**之后才认（moved）：手势一次都没位移，多半是这一滑
       * 落在了不动的地方（撞在导航条 / 落在别的手势区），不是页面到尽头——此时提前收
       * 会把还在下面的目标判成不存在。2026-10-27 真机实测：加了这句之前的那一轮，
       * 「分析设定三轴」四条判据连着假红，界面其实完好（同一 APK 上一轮全绿）。 */
      if (next !== cur) {
        moved = true;
        stuck = 0;
      } else if (moved) {
        stuck += 1;
        /* 连续两帧相同**还不算**到底。真机第 ⑧ 轮（2026-10-27 21:44）就地量到的事实：
         * 同一处页面中段连着三帧逐字相同（14,219 字节 ×3），第四滑又动了并滑出了目标——
         * `adb shell input` 的手势会被偶发吞掉（紧跟在 `uiautomator dump` 之后注入最容易丢），
         * 于是"这一滑没推动"和"页面到尽头"在帧上长得一模一样。所以这里补一次**全屏幅度**
         * 的手势复核：大手势仍纹丝不动，才允许宣布到底；大手势动了，就当作一次普通位移继续。
         * 第 ⑨ 轮又补了第三层：大手势之后树仍不动，还要问一句屏幕动没动（见 `treeFrozen`）——
         * 屏变了而树不变是采集失效，不是尽头。判据一字未动——仍然是"滑到它出现"，
         * 改的只是"什么时候允许说没有更多了"（D5-T-071 / D5-T-075）。 */
        if (stuck >= 2) {
          /* 复核之前先给屏幕取个指纹：大手势之后若"屏变了、树没变"，那不是到底，是采集失效。 */
          const before = screenFingerprint();
          swipeUp(size, 0.6);
          await new Promise((r) => setTimeout(r, 1100));
          const big = uiDump();
          if (big && findNodes(big, needle, { exact }).length) return big;
          if (big && big !== cur) {
            moved = true;
            stuck = 0;
            cur = big;
            lastGood = big;
            continue;
          }
          /* 第 ⑨ 轮的逐帧实测（D5-T-075）就是冲这条来的：报告正文那一个巨型节点会把
           * 整棵树钉死在视口那一份上，此时"树纹丝不动"只证明**这一次没采到**，不证明页面到尽头。
           * 继续把预算走完是对的——那一个节点滚出屏幕时它就从树里消失，树跟着就变了，
           * 挡在它下面的东西这才露出来。收手才会把"采集失效"写成"界面上没有"。 */
          if (treeFrozen(before, screenFingerprint(), Boolean(big) && big === cur)) {
            stuck = 0;
            continue;
          }
          return cur;
        }
      }
      cur = next;
      lastGood = next;
    } else {
      cur = lastGood;
    }
  }
  return cur;
};
/* 双向小步扫描：先按小步长往下扫到"目标出现或到底"，没扫到就**反向**再扫一遍。
 * 为什么要反向：单行高的目标可以被一跳的惯性整行跨过去（D5-T-065 早就记过这条，
 * 但当时只把步长改小，没承认"小步也可能错开在两次采样之间"）。2026-10-27 真机第 ⑦ 轮
 * 抓到一条铁证：「查看交给智能体的提示词（1681 字）」**明明就在屏上**（同一轮稍后的
 * 追问截图里看得见），单向 20 次半屏跳却没撞上它，判据红；而它下面那块追问卡每次都
 * "可达"——**"下面的大块看得见、上面那一行看不见"就是被跳过的形状**，不是产品缺按钮。
 * 判据一字未动（仍然是"滑到它出现"），改的是取帧策略；真缺的时候反向扫完仍然找不到，
 * 会照旧记红并说明扫了多少步（不拿"多扫一遍"当遮羞布）。
 *
 * 第 ⑧ 轮补上真正的根：双向扫**仍然红**，随后就地量了 8 次手势，抓到连着三帧逐字相同
 * 而第四滑又动了——`adb shell input` 的手势会被偶发吞掉，"这一滑没推动"与"页面到尽头"
 * 在帧上无法区分，于是 `reveal` 的"到底"检测在页面中段就收手，双向扫两头都被同一条
 * 假证据提前结束。修法是给"到底/到顶"这两个结论各加一次全屏幅度的复核，不是把步数再
 * 翻倍（步数翻倍也照样会被同一处吞手势骗到）。 */
const revealSweep = async (needle, { exact = true, ratio = 0.2, maxSwipes = 24 } = {}) => {
  const hit = (x) => findNodes(x, needle, { exact }).length > 0;
  const down = await reveal(needle, { exact, maxSwipes, ratio });
  if (hit(down)) return down;
  /* 回到当前位置往回扫：步长与去时相同、起点不同，采样网格自然错开。
   * "回到顶了"用与上面同一套证据：连着两帧相同**不算**，要一次全屏幅度的手势
   * 仍推不动才算——被吞掉的手势不能反过来当成"没有更多了"。 */
  let cur = down;
  let stuck = 0;
  for (let i = 0; i < maxSwipes; i++) {
    /* 批 AD：往回扫这一支同样自带复查（默认 24 屏 ×0.7s ≈ 17s，撞在长报告前面会更久）。 */
    if (i % 12 === 11) await wakeGuard('revealSweep 往回扫的那一段');
    swipeDown(size, ratio);
    await new Promise((r) => setTimeout(r, 700));
    const next = uiDump();
    if (!next) continue;
    if (hit(next)) return next;
    if (next !== cur) {
      stuck = 0;
      cur = next;
      continue;
    }
    stuck += 1;
    if (stuck < 2) continue;
    const before = screenFingerprint();
    swipeDown(size, 0.6);
    await new Promise((r) => setTimeout(r, 900));
    const big = uiDump();
    if (big && hit(big)) return big;
    if (big && big !== cur) {
      stuck = 0;
      cur = big;
      continue;
    }
    /* 反向扫的"到顶"与正向的"到底"用同一把尺子：屏在变而树不变时不算到顶，
     * 继续扫（D5-T-075）；只有屏也没动，才允许停。 */
    if (treeFrozen(before, screenFingerprint(), Boolean(big) && big === cur)) {
      stuck = 0;
      continue;
    }
    break; // 大手势也推不动、屏幕也没变：这才算回到顶了
  }
  return cur;
};
/* 长卡片的多帧覆盖（EX-11 第 6 步）：一张卡比一屏长时（同一张卡真机要两帧才装得下、
 * 模拟器一帧就装得下，D5-T-061），逐帧各看一眼，把"哪一项在哪一帧露过面"并成一份覆盖清单。
 * 这里**只看文本、不看坐标**：不同帧的 y 拼不出一个真实的上下关系；而"这张卡说了这几件事"
 * 本来也不要求它们同屏——要求的是每一项用户都读得到。到齐就收手；没到齐就把行程走完，
 * 剩下的差项交给 `coverList` 分辨"这张卡确实没说全"还是"这一轮没采到"（后者按未跑入账）。
 * `dir` 跟着内容走：竖排回执的**首行**会因为上一跳滚出视口（D5-T-061 实测），那种差项
 * 要往回滑才补得回来，一味往下扫只会越扫越远。 */
const coverReveal = async (required, { maxSwipes = 8, ratio = 0.25, from = '', dir = 'up' } = {}) => {
  const observed = new Set();
  let frames = 0;
  const look = (frame) => {
    if (!frame) return;
    frames += 1;
    for (const t of required) if (frame.includes(t)) observed.add(t);
  };
  look(from);
  for (let i = 0; i < maxSwipes; i++) {
    if (required.every((t) => observed.has(t))) break;
    if (dir === 'down') swipeDown(size, ratio);
    else swipeUp(size, ratio);
    await new Promise((r) => setTimeout(r, 800));
    look(uiDump());
  }
  return { observed: [...observed], frames };
};
// 先把应用重启一遍：冷启动会重新读目录与数据集清单，也保证刚导入的样本出现在数据集页。
// 批 CT-1-f：原来这里等引擎 /health 答 ok（"引擎重启后自愈"），引擎已退役 ⇒ 改判**本机供给仍可读**：
// 冷启动之后本机模型权威与沙箱清单都还读得回来，才算这一轮重启没有把本机那一侧弄坏。
adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);
await new Promise((r) => setTimeout(r, 6000));
const backLocal = readLocalStudioAuthority();
const backInv = sandboxInventory();
record('重启后本机供给仍可读', backLocal.ok === true && backInv.safe === true,
  `本机权威 ${backLocal.ok ? `enabled=${backLocal.result.enabled} ready=${backLocal.result.ready}` : String(backLocal.error).slice(0, 50)}`
  + ` · 沙箱清单 ${backInv.safe ? backInv.note : backInv.note}`);
await new Promise((r) => setTimeout(r, 3000));
/* 冷启动的头几帧界面树可能还不全（底部导航尚未挂上）。等导航真的在屏上再点——
 * 否则「切到能力页」会把"应用还没画完"判成"导航点不到"（2026-10-27 模拟器实抓：
 * 首帧没有导航条，点按落空，后面三条判据整组跟着错位）。 */
let xml = '';
for (let i = 0; i < 10; i++) {
  xml = uiDump();
  const navReady = findNodes(xml, '概览', { exact: true }).some((n) => n.y > size.h - 320);
  if (navReady) break;
  await new Promise((r) => setTimeout(r, 1000));
}
const toAbilities = tapNode(xml, '概览', { bottom: true });
recordSeen('切到概览', toAbilities, toAbilities ? '点按底部导航「概览」' : '界面树里找不到「概览」',
  '这一帧的底部导航里没有「概览」，而本轮出现过"屏在变、树不变"——采不到不等于导航不在');
await new Promise((r) => setTimeout(r, 1500));
xml = uiDump();
/* 概览信息架构：全局材料、已配置模型、分析产出与运行诊断取代旧配置/最近分析卡。 */
const ovModelsFrame = xml.includes('已配置模型') ? xml : await reveal('已配置模型', { maxSwipes: 8, ratio: 0.3 });
const ovOutputFrame = xml.includes('分析产出') ? xml : await reveal('分析产出', { maxSwipes: 8, ratio: 0.3 });
const ovOk = xml.includes('本机工作台') && ovModelsFrame.includes('已配置模型') && ovOutputFrame.includes('分析产出');
recordSeen('概览展示全局材料、已配置模型与分析产出', ovOk,
  ovOk
    ? '「本机工作台」在顶帧，「已配置模型」与「分析产出」在下滑后的帧里'
    : '概览没把全局材料 / 已配置模型 / 分析产出摆出来');
/* 验完滑回顶：下面的概览截图留证要拍首屏。 */
xml = uiDump();
for (let i = 0; i < 6 && findNodes(xml, '本机工作台', { exact: false }).length === 0; i++) {
  swipeDown(size, 0.5);
  await new Promise((r) => setTimeout(r, 600));
  xml = uiDump();
}
/* 批 UI-CHAT-1（2026-11-16）：分析设定那一步与「开始分析」随工作台搬进「分析」页的聊天窗口
 * ⇒ 这两格的取证点一并搬（见第 ⑫ 段）。
 * `D-037`「智能体数量在页面上」**退役**：聊天窗口不再单列"N 个智能体"——
 * 唯一内置 agent ⇒ 那个计数恒为 1，没有信息量；谁在写报告由那一行声明（D-013/D-020）说清。
 * 台账挂 retired 并写明取代者。 */
/* 批 CT-1-f：「卡面自带 N 个工具与引擎 tools 同源」那一格（D-038）**整格退役**——
 * 本机档案有意 tools 留空，卡面说的是「未声明自带工具」，没有 N 可对；
 * 留着它不是恒红就是恒真（设计件 §9 点名的那一形）。类别那一格随声明一起在第 [12] 步取证。 */

fs.mkdirSync(shotsDir, { recursive: true });
/* 留证截图的有效性（批 AB · 真机第六轮实抓）：原先只看字节数，于是一张 1200×2670 的**全黑图**
 * 照样打 ✓——那一轮 `device-check-datasets.png` 实测亮像素 0.00%、平均亮度 0.0，屏上什么都没有。
 * 现在每按一次快门都解一遍 PNG（node 自带的 zlib，零第三方依赖），把亮像素占比与平均亮度
 * 记进 `shotsLog`；黑帧不冒充"用户看得到这一屏"的证据。 */
const shotsLog = [];
const pngStats = (buf) => {
  try {
    let off = 8; const idat = []; let w = 0; let h = 0; let colorType = 6;
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('utf8', off + 4, off + 8);
      if (type === 'IHDR') { w = buf.readUInt32BE(off + 8); h = buf.readUInt32BE(off + 12); colorType = buf[off + 17]; }
      if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
      if (type === 'IEND') break;
      off += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat));
    const ch = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
    const stride = 1 + w * ch;
    let bright = 0; let total = 0; let sum = 0;
    for (let y = 0; y < h; y++) {
      const rowStart = y * stride;
      for (let x = 0; x < w; x++) {
        const i = rowStart + 1 + x * ch;
        const v = (raw[i] || 0) + (raw[i + 1] || 0) + (raw[i + 2] || 0);
        total += 1; sum += v; if (v > 24) bright += 1;
      }
    }
    if (!total) return { bytes: buf.length, brightRatio: NaN, meanLuma: NaN };
    return { bytes: buf.length, brightRatio: bright / total, meanLuma: sum / total / 768 * 255 };
  } catch {
    return { bytes: buf.length, brightRatio: NaN, meanLuma: NaN };
  }
};
const shoot = (name) => {
  const file = path.join(shotsDir, `device-check-${name}.png`);
  try {
    const png = execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      timeout: 60000,
      maxBuffer: 64 * 1024 * 1024,
    });
    fs.writeFileSync(file, png);
    const stats = pngStats(png);
    const proof = judgeScreenshotProof(stats);
    lastShotStability = shotFrameTracker.push({ nodes: parseFrameNodes(lastDumpXml), pixels: stats });
    shotsLog.push({ name, ...proof, stability: lastShotStability });
    return { ...proof, stability: lastShotStability, file };
  } catch (e) {
    guardFromError(e);
    /* `state:'invalid'` 与 `judgeScreenshotProof` 里"文件没落下来"那一档同一口径（不另造第三种
     * 状态），但**归因照旧带异常原文**：过去这条把 `e.message` 写进了判据话里，换成统一结构时
     * 不能顺手把它丢了——掉线与快门失败在两处读数里长得不一样，正是归因要看的东西。 */
    const proof = { ok: false, state: 'invalid', code: 'no-file', note: `快门没落回文件（${String(e.message ?? e).slice(0, 60)}）` };
    shotsLog.push({ name, ...proof });
    return { ...proof, file };
  }
};
/* 每一张留证**各自**过黑帧检测（批 AC）。过去单张那格只写 `shoot(name) > 5000`：
 * 一张 1200×2670 的全黑图在自己的判据上照样打 ✓，只有末尾 D-136 那条汇总会红——
 * 于是"这一屏用户看到了"这句话在单格里从来没被核对过。汇总继续留着当兜底，
 * 但责任回到按快门那一格：图落下来了、且实测有内容，才算这一格过。 */
const shotRecord = (title, name) => {
  /* 批 BB（**D5-T-307**）：截图也是"屏幕此刻长什么样"的取证 ⇒ 登记进界面帧名册，让它的红同样先过一次焦点复查。
   * 黑帧那一检查的是"屏是黑的"，管不了"屏上是别人家的应用"——一张亮堂堂的别人的界面，
   * 过去会被读成"我们的界面长成那样"（第十七轮作废件里 `D-040` 就是这么红的）。 */
  frameEvidenceTitles.add(title)
  const proof = shoot(name);
  record(title, proof.ok === true, `${proof.file} · ${proof.note}${proof.stability ? ` · 帧稳定=${proof.stability.state}` : ''}`);
  return proof;
};
/* 轮中屏幕复查（批 AB）：开跑时查一次不够——一轮二十分钟，屏幕一黑，脚本继续点、继续 dump，
 * 二十多条界面判据就报成产品缺陷，直到 adb 彻底找不到设备才停。息屏是**采集失败**，
 * 不是产品坏了：所以在这里唤醒一次，仍不醒就按运行失败收场（exit 2，剩余判据由台账点名）。 */
/* 用**函数声明**而不是 const 箭头：这条要在第 ⑪ 步开头就用，而它写在 ⑪ 之后的位置——
 * `const` 的暂时性死区会让顶层脚本走到那一行时直接 ReferenceError
 * （第七轮实况：`Cannot access 'wakeGuard' before initialization`，第 ⑩ 步之后当场停）。 */
async function wakeGuard(where, opts = {}) {
  let verdict = judgeWake({ wakefulness: adb(['shell', 'dumpsys', 'power'], 30000).out });
  if (!verdict.awake) {
    adb(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 30000);
    adb(['shell', 'wm', 'dismiss-keyguard'], 30000); // WRITE:action:键遮罩
    await new Promise((r) => setTimeout(r, 2000));
    verdict = judgeWake({ wakefulness: adb(['shell', 'dumpsys', 'power'], 30000).out, attempt: 2 });
  }
  if (!verdict.awake) finishEarly(`${where} 段首复查：${verdict.note}`);
  /* 批 AZ（`T-FOCUS-READ-1` / **D5-T-293**）：段首现场复查从此查**两件事**——屏醒着吗（批 AB 那一族）、
   * 前台还是不是我们（第十六轮那三条红缺的就是这一格）。放在 wakeGuard 里而不是各段自己写一遍，
   * 是因为这一段本来就有五处调用点加上滑动循环里的复查；把焦点读数接进来，"段段都读"就由调用点保证，
   * 而不是靠作者的记性。`opts.expectForeign` 给跨 App 那一段用（那里的离席是预期的）。 */
  focusProbe(where, opts);
};
shotRecord('概览截图留证', 'home');
/* 批 BP 第二刀（D3-D-059）：能力目录整块从界面上消失，`D-042` / `D-043` 两格按 retired 作废
 * （条目留在台账、写原因，不进期望集）。引擎侧那两格（`D-016` / `D-009`）仍在这儿的上方取证，不动。 */

const toDatasets = tapNode(xml, NAV_TARGET, { bottom: true });
recordSeen('切到「分析」页', toDatasets, toDatasets ? `点按底部导航「${NAV_TARGET}」` : `界面树里找不到「${NAV_TARGET}」`,
  '这一帧的底部导航里没有「数据集」，而本轮出现过"屏在变、树不变"——采不到不等于导航不在');
await new Promise((r) => setTimeout(r, 1500));
xml = uiDump();
/* 2026-11-18 复验轮：切到「分析」时列表带着上一屏的滚动位置（首帧读到 6 颗「交给智能体分析」、
 * 导入组不在屏），后面 D-124 的上滑又把视口继续往下带。到达位置不归这一格管——
 * 先像用户那样把列表滚回页顶再断言顶帧入口；断言与文案一字未动（同 D5-T-061 那一族）。 */
for (let topTries = 0; topTries < 8 && findNodes(xml, IMPORT_ENTRY_LABEL, { exact: true }).length === 0; topTries++) {
  swipeDown(size, 0.5);
  await new Promise((r) => setTimeout(r, 600));
  xml = uiDump();
}
recordSeen('「分析」页保留导入入口', findNodes(xml, IMPORT_ENTRY_LABEL, { exact: true }).length > 0,
  findNodes(xml, IMPORT_ENTRY_LABEL, { exact: true }).length > 0 ? '「导入文件」还在页面上' : '这一帧没把「导入文件」采进树');
/* 批 UI-CHAT-1：报告/会话历史两枚整宽按钮搬进本页顶部后，数据卡被推到首屏之下。
 * 下面四格（主路径按钮 / 更多动作入口 / 菜单两项 / 导出）原来共用「导入入口」那一帧，
 * 卡片掉出帧就集体假红（模拟器轮实抓）。改成先像用户那样滑到卡，再在同一帧上断言。 */
xml = await reveal('交给智能体分析', { exact: true, maxSwipes: 8, ratio: 0.25 });
recordSeen('每份数据旁有「交给智能体分析」', findNodes(xml, '交给智能体分析', { exact: true }).length > 0,
  findNodes(xml, '交给智能体分析', { exact: true }).length > 0 ? `读到 ${findNodes(xml, '交给智能体分析', { exact: true }).length} 颗「交给智能体分析」` : '这一帧没把「交给智能体分析」采进树');
/* 图片 OCR（批 N-3b）：数据集页要摸得到「图片识别」这颗入口，且**语言两档必须在场**——
 * 语言是用户选的，不是我们替他猜的（D3-D-056 第 1 条：两份捆绑模型覆盖不同，猜错一次掉一批字）。
 * 这一条只验"入口可达 + 选择可见"；真选一张图 → 预览 → 确认那条端到端另有一行采证，
 * 不在判据里假装跑过（系统文件选择器是另一个 App 的界面，本回归不驱动它）。 */
/* 2026-11-22 模拟器轮：D-046 把视口带到数据卡（导入块在**上方**），而 reveal 只往下扫 ⇒ 先回顶。
 * P6.2 起 OCR 与语言两档常驻在导入区，不再需要展开「更多导入方式」。 */
for (let i = 0; i < 8 && !findNodes(xml, IMPORT_ENTRY_LABEL, { exact: true }).length; i++) {
  swipeDown(size, 0.5);
  await new Promise((r) => setTimeout(r, 600));
  xml = uiDump();
}
const ocrFrame = await reveal('图片识别', { exact: false, maxSwipes: 4, ratio: 0.25 });
const ocrEntry = findNodes(ocrFrame, '图片识别', { exact: false }).length > 0;
const ocrLangs = ocrFrame.includes('中文') && ocrFrame.includes('英文 / 数字');
evidence('「分析」页给出「图片识别」入口与语言两档选择',
  judgePresence({
    found: ocrEntry && ocrLangs,
    captureFailed: !ocrEntry && captureFailed(),
    note: ocrEntry
      ? `入口在屏上（读到「${(ocrFrame.match(/图片识别[^"]{0,16}/) ?? [''])[0]}」）· 语言两档${ocrLangs ? '同帧可选' : '没同帧读全'}`
      : '滑了 4 次没找到「图片识别」这颗入口',
    staleNote: '滑了 4 次没把 OCR 入口采进树，而本轮出现过屏在变、树不变——采不到不等于入口不在',
  }),
  '「分析」页给出「图片识别」入口与语言两档选择（本轮采集失效）');
/* T-UI-1（界面精简）：导出 / 删除 收进了卡右上角的「更多动作」菜单，
 * 卡面只留「交给智能体分析」这一条主路径——一屏因此能多看一份数据。
 * **判据断言一字未动**（仍是"这份数据旁边点得到导出"），改的是到达方式：
 * 先像用户那样点一下 ⋯，再到弹出的菜单里找那一项。
 * 新增的两条是这条收纳的配套护栏：入口必须在卡上（收进去还得摸得到，D5-T-082 的教训），
 * 且两项动作在菜单里一项都不能少。
 * 批 CL 回正（半红基线拆弹）：原文写「导出 / 用单条能力 / 删除」三项，而「用单条能力」已随
 * 批 BP 第三刀（能力目录整块下架）删除，现读 DatasetsScreen.kt 的 CardActionsMenu 只有两项。
 * 这一格此前每轮都走 [skip-group]「红之前复查：前台不是本应用」⇒ 红被采集失效掩盖着，
 * 下一次真机窗口只要那一步真采到树就会红。改名走 judgment-registry 的 RENAMES，历史名单不追改。 */
const MENU_ACTIONS = ['导出', '按表格重导', '按正文重导', '删除'];
/* 2026-11-18 复验轮：取帧与点按之间若列表重排（前台被抢 / 回弹），那一下会落到卡身上——
 * 15:38 那轮就这么误进了一条真实数据集的聊天，后面整条 ⑫ 段跟着走偏。
 * 修法：点前现取一帧；点后先验"还在列表页"，菜单没开就退回并重试一次。
 * 断言一字未动，仍认"这份数据旁边点得到导出"。 */
xml = await reveal('的更多动作', { exact: false, maxSwipes: 8, ratio: 0.25 });
let moreEntry = findNodes(xml, '的更多动作', { exact: false })[0];
recordSeen('数据集卡把次要动作收进「更多动作」入口', Boolean(moreEntry),
  moreEntry ? `卡面上有「${moreEntry.desc}」` : '卡面上找不到「更多动作」入口——收进二级却摸不到，等于删掉');
let menuHits = [];
for (let attempt = 0; moreEntry && attempt < 2 && menuHits.length === 0; attempt++) {
  xml = uiDump();
  moreEntry = findNodes(xml, '的更多动作', { exact: false })[0];
  if (!moreEntry) break;
  adb(['shell', 'input', 'tap', String(moreEntry.x), String(moreEntry.y)], 30000);
  await new Promise((r) => setTimeout(r, 900));
  xml = uiDump();
  menuHits = MENU_ACTIONS.filter((t) => findNodes(xml, t, { exact: true }).length > 0);
  if (menuHits.length === 0 && findNodes(xml, '继续追问', { exact: true }).length > 0) {
    /* 误进了聊天：退回列表并滚回页顶，下一圈重新取帧再试。 */
    adb(['shell', 'input', 'keyevent', '4'], 30000);
    await new Promise((r) => setTimeout(r, 900));
    xml = uiDump();
    for (let i = 0; i < 8 && !findNodes(xml, IMPORT_ENTRY_LABEL, { exact: true }).length; i++) {
      swipeDown(size, 0.5);
      await new Promise((r) => setTimeout(r, 600));
      xml = uiDump();
    }
  }
}
recordSeen('「更多动作」菜单里四项动作齐全', menuHits.length === MENU_ACTIONS.length,
  `菜单里 ${menuHits.join(' / ') || '（空）'}${menuHits.length === MENU_ACTIONS.length ? '' : '，缺 ' + MENU_ACTIONS.filter((t) => !menuHits.includes(t)).join(' / ')}`);
recordSeen('每份数据旁有「导出」', findNodes(xml, '导出', { exact: true }).length > 0,
  findNodes(xml, '导出', { exact: true }).length > 0 ? `菜单里读到 ${findNodes(xml, '导出', { exact: true }).length} 颗「导出」` : '这一帧没把菜单里的「导出」采进树');
// 收掉菜单：下面要从卡面点「交给智能体分析」，菜单还摊着会把那一下点在遮罩上。
if (menuHits.length) {
  adb(['shell', 'input', 'keyevent', '4'], 30000);
  await new Promise((r) => setTimeout(r, 900));
  xml = uiDump();
}
shotRecord('「分析」页截图留证', 'datasets');

// [12] 界面走查：智能体全流程（**只用手指点**，不走 HTTP——这才验得到交互）
console.log('\n[12/17] 界面走查：选数据 → 分析设定 → 开始分析 → 追问（智能体那一步已随 D3-D-057 下架）');
await wakeGuard('第 ⑫ 步（报告卡那一簇之前）');
// 此刻界面就停在数据集页（上一步在这页截图），从「交给智能体分析」进流程。
/* 按**卡归属**定位那颗按钮（D11 F01 第 2 条静态路径）：按钮文案每份数据都一模一样
 * （DatasetsScreen.kt 的卡主按钮只有一句 Text("交给智能体分析")），旧写法取第一颗——
 * 一屏有多份数据时，点到的那张卡属于谁取决于渲染顺序，"我验的是我这轮导入的那份"
 * 其实从没被验过。这里用卡标题切纵向区间，只认落在夹具那一格里的那颗按钮；
 * 找不到 / 多颗 / 按钮不在那一格 ⇒ 一律不点，判据按未跑记账。 */
/* 夹具卡不一定在第一屏：数据集页上方有整块导入入口，两份数据时只有一颗卡进屏，
 * 而进屏的可能是**另一份**（2026-11-12 第二/三轮实测：进屏的是推上去的样例，不是本轮导入的夹具）。
 * 先按标题把它滚进视野再按卡归属绑定——判据强度不变（仍认编号与卡归属），只是不再赌滚动位置。
 * 滚不到就照旧走 absent 那一支判未跑，不猜、不点第一颗。 */
/* ⑪ 结尾视口停在数据卡上，而 reveal 只往下扫：夹具标题在视口**上方**时永远扫不到
 * （模拟器轮 D-051 实抓的第二层）。先以页顶导入入口为锚小步滚回顶，再往下找夹具。
 * 这里不能用 revealTop——它是后面才赋值的 const（TDZ）。 */
for (let i = 0; i < 8 && findNodes(xml, IMPORT_ENTRY_LABEL, { exact: true }).length === 0; i++) {
  swipeDown(size, 0.5);
  await new Promise((r) => setTimeout(r, 600));
  xml = uiDump();
}
xml = await reveal(REGRESSION_FIXTURE, { exact: true, maxSwipes: 12 });
/* 标题进屏 ≠ 按钮进屏：卡比半屏高，reveal 停在标题那一刻主路径按钮可能还在屏外、
 * 没被 compose 进树 ⇒ 卡归属绑定拿不到按钮就整颗不点（模拟器轮 D-051 实抓）。
 * 小步再滑，直到标题与按钮**同帧**；仍按卡归属绑定，不点第一颗。 */
for (let i = 0; i < 3; i++) {
  const hasTitle = findNodes(xml, REGRESSION_FIXTURE, { exact: true }).length > 0;
  const hasButton = findNodes(xml, '交给智能体分析', { exact: true }).length > 0;
  if (hasTitle && hasButton) break;
  swipeUp(size, 0.2);
  await new Promise((r) => setTimeout(r, 700));
  xml = uiDump();
}
const fixtureTitleNodes = findNodes(xml, REGRESSION_FIXTURE, { exact: true });
const fixtureButtonNodes = findNodes(xml, '交给智能体分析', { exact: true });
/* 两道身份，缺一不可：
 *  ①  屏上必须**恰好一颗**卡带着本轮的 datasetId（DatasetsScreen.kt:315 把编号渲染在卡上）。
 *      标题只是文案，本机若躺着一份同名数据就能顶掉它；编号由内容 sha256 决定，顶不掉。
 *  ②  按钮必须落在夹具标题切出的纵向区间里（bindCardButton）。
 *  ①不过 ⇒ 整颗都不点。判据仍走原来那条 record，不新增计数（分母由 record 自己管）。 */
const idBind = selectFixtureCard(findNodes(xml, datasetId, { exact: true }), { datasetId });
const cardBind = idBind.ok
  ? bindCardButton({
    titleNodes: fixtureTitleNodes,
    buttonNodes: fixtureButtonNodes,
    fixtureTitle: REGRESSION_FIXTURE,
  })
  : { ok: false, node: null, note: idBind.note };
let toAgentFlow = false;
let handedOverRetry = false;
if (cardBind.ok) {
  adb(['shell', 'input', 'tap', String(cardBind.node.x), String(cardBind.node.y)], 30000);
  await new Promise((r) => setTimeout(r, 2000));
  /* 真机 2026-12-05（T-TAP-EFFECT 轮）：这一颗偶发点空——树冻结或列表还在落位时，
   * 手势落下去页面没换，D-036…D-060 全级联红，手工复点即通。判据强度不降：**看页面换没换**，
   * 没换就按卡区间在新帧上重绑再点一次；仍停在列表就不再点第三颗（不拿盲点冒充交接）。 */
  let after = uiDump();
  let stillOnList = findNodes(after, '交给智能体分析', { exact: true }).length > 0;
  if (stillOnList) {
    handedOverRetry = true;
    const idRebind = selectFixtureCard(findNodes(after, datasetId, { exact: true }), { datasetId });
    /* 编号是夹具的硬身份；同名数据集可以同时存在，按标题会把两张卡判成 ambiguous。
     * 编号节点下方的第一颗主按钮必属于这张卡，按它定位，不再拿标题出现次数猜。 */
    const idButton = idRebind.ok
      ? findNodes(after, '交给智能体分析', { exact: true })
        .filter((n) => Number.isFinite(n.y) && n.y > idRebind.node.y)
        .sort((a, b) => a.y - b.y)[0]
      : null;
    const rebind = idButton
      ? { ok: true, node: idButton, note: `按编号 ${datasetId} 绑定：编号 y=${idRebind.node.y} → 按钮 y=${idButton.y}` }
      : idRebind.ok
        ? { ok: false, node: null, note: `编号 ${datasetId} 在场，但其下方没有「交给智能体分析」：按钮不在视野里` }
        : bindCardButton({
          titleNodes: findNodes(after, REGRESSION_FIXTURE, { exact: true }),
          buttonNodes: findNodes(after, '交给智能体分析', { exact: true }),
          fixtureTitle: REGRESSION_FIXTURE,
        });
    if (rebind.ok) {
      adb(['shell', 'input', 'tap', String(rebind.node.x), String(rebind.node.y)], 30000);
      await new Promise((r) => setTimeout(r, 2000));
      after = uiDump();
      stillOnList = findNodes(after, '交给智能体分析', { exact: true }).length > 0;
      for (let i = 0; i < 5 && stillOnList; i++) {
        await new Promise((r) => setTimeout(r, 800));
        after = uiDump();
        stillOnList = findNodes(after, '交给智能体分析', { exact: true }).length > 0;
      }
    }
  }
  toAgentFlow = !stillOnList;
}
recordSeen('从「分析」页交给智能体（按夹具卡归属定位）', toAgentFlow,
  toAgentFlow ? `${cardBind.note}${handedOverRetry ? '（首点未换页，已按卡区间重绑再点）' : ''} → 进这条记录的聊天窗口`
    : fixtureButtonNodes.length === 0 ? '数据集页上找不到「交给智能体分析」（这一页没画出卡）'
      : `不点第一颗：${cardBind.note}`,
  /* 批 BB（**D5-T-307**）：换进三态出口。批 AP 当年写"判据仍走原来那条 record，不新增计数"——
   * 那条顾虑是**分母**，而 `recordSeen` 不动分母（读到=绿 / 没读到且采得到=红 / 没读到且采不到=未跑），
   * 所以这里与它的原意不冲突。第十七轮作废件里这一格正是在"前台是别人家应用"的时刻红的。 */
  '这一下没换页，而本轮出现过"屏在变、树不变"或前台不是本应用——采不到不等于点不动');
await new Promise((r) => setTimeout(r, 500));
/* 批 CD（**D3-D-057** 把「选智能体」那一步下架）：这一格的**侧证**没了——原来读的是整句
 * 「还差第 2 步：选一个智能体。」，而那句从此不存在，它存不存在也跟"数据预选没预选"无关。
 * 所以改读正面两件：① 界面不再说「还差第 1 步」；② 步骤摘要里出现本轮那份数据集的名字。
 * 只读到①不读到②不下绿（可能是别的途径选上的，不是"从数据集页带过来"这一条的证据）；
 * 两件都没读到 ⇒ 按采集失效走三态出口，不折成红。 */
const preselectFrame = await reveal('选数据', { exact: false, maxSwipes: 16, ratio: 0.25 });
xml = preselectFrame;   // 下游那一段（列角色入口）接着用当前帧，不把它搬走
const stillMissingData = preselectFrame.includes('还差第 1 步');
const fixtureNamed = preselectFrame.includes(REGRESSION_FIXTURE);
recordSeen('第 1 步已预选好数据', !stillMissingData && fixtureNamed,
  !stillMissingData && fixtureNamed
    ? `不再说缺第 1 步，且摘要里读到「${REGRESSION_FIXTURE}」（数据是从数据集页带过来的）`
    : stillMissingData ? `界面还说「还差第 1 步」（这一帧 ${preselectFrame.length} 字节）——预选没跟上`
      : `不说缺第 1 步，但这一帧里没读到那份数据集的名字「${REGRESSION_FIXTURE}」——只证到"不缺"，没证到"是它"`);
/* 批 UI-CHAT-1：工作台搬进聊天窗口后，这两格在这里取证（原来在概览页的走查里）。
 * **先滑到再把断言做在当前帧上**：设置气泡比一屏高（"分析设定"在头几行、"开始分析"在最底下），
 * 拿「选数据」那一帧顺带验它们，等于赌"整张气泡刚好在一屏里"——赌输就是一条假红。 */
/* 2026-12-29 首启优化：模型与「开始分析」常驻首屏，高级设定默认收起；先点「改设置」展开，
 * 再按原判据验收分析设定与说明（判据断言本身不变，只补用户本来就要走的那一跳）。 */
let settingsEntryFrame = await revealSweep('改设置', { exact: true, maxSwipes: 8, ratio: 0.25 });
if (findNodes(settingsEntryFrame, '改设置', { exact: true }).length > 0) {
  tapNode(settingsEntryFrame, '改设置', { exact: true });
  await new Promise((r) => setTimeout(r, 1000));
  xml = uiDump();
}
xml = await revealSweep('分析设定', { maxSwipes: 12, ratio: 0.2 });
recordSeen('聊天设置气泡给出分析设定一步', xml.includes('分析设定'),
  xml.includes('分析设定') ? '设置气泡里摆着行业 / 报告种类 / 详尽程度（原第 2 步「选智能体」已随 D3-D-057 下架）'
    : '聊天窗口的设置气泡里没有「分析设定」这一段');
xml = await revealSweep('开始分析', { exact: true, maxSwipes: 12, ratio: 0.2 });
recordSeen('聊天设置气泡给出「开始分析」', findNodes(xml, '开始分析', { exact: true }).length > 0,
  findNodes(xml, '开始分析', { exact: true }).length > 0 ? '设置气泡里有「开始分析」这颗按钮'
    : '滑到气泡底部仍没把「开始分析」采进来');
/* 分析设置只保留行业 / 报告种类 / 详尽程度等高价值选项；列角色不再暴露给用户。 */
xml = await revealSweep('分析设定', { maxSwipes: 12, ratio: 0.2 });
const roleLeaked = findNodes(xml, '列角色：', { exact: false }).length > 0;
recordSeen('分析设置已移除列角色', !roleLeaked,
  roleLeaked ? '设置气泡里仍出现列角色入口' : '设置气泡中没有列角色入口或文案');
const optionHelp = xml.includes('决定报告') || xml.includes('由报告引擎声明');
recordSeen('分析设定显示选择说明', optionHelp,
  optionHelp ? '行业 / 报告种类 / 详尽程度旁有简短用途说明' : '没有采到分析设定说明，可能仍在下一屏');
/* 批 CD（**D3-D-057**：唯一内置 agent ⇒ 界面上没有"选智能体"这一下了）。这一格不再点任何东西，
 * 改读**那行只读声明自己到位没有**：名字/类别/工具面都在真实聊天帧里核对，
 * 不再去概览页找已经搬家的入口。 */
const declFrame = await revealSweep('分析由', { exact: false, maxSwipes: 12, ratio: 0.25 });
xml = declFrame;
const declLine = (declFrame.match(/分析由[^"<]{0,120}/) ?? [''])[0];
const declName = (declLine.match(/分析由「([^」]+)」完成/) ?? [])[1] ?? '';
const KIND_LABELS_LOCAL = { 报告类: 'report', 追问答疑: 'followup', 语义审查: 'review', 编辑部: 'editorial' };
const declKindLabel = Object.keys(KIND_LABELS_LOCAL).find((k) => declLine.includes(k)) ?? '';
const declToolCount = (declLine.match(/自带 (\d+) 个工具/) ?? [])[1];
const declToolsAbsent = declLine.includes('未声明自带工具') || declLine.includes('本机执行');
const declToolsNote = declToolsAbsent ? '本机执行（工具面有意留空）'
  : declToolCount !== undefined ? `自带 ${declToolCount} 个工具` : '工具面那半句没读到';
recordSeen('本机智能体档案在场', declName === LOCAL_AGENT_NAME,
  declName ? `真帧读到「分析由「${declName}」完成」· id ${LOCAL_AGENT_ID} · ${declToolsNote}`
    : `滑了 8 次没读到「分析由…」那行声明（这一帧 ${declFrame.length} 字节）`,
  '这一帧没采到那行声明，而本轮出现过"屏在变、树不变"或前台不是本应用——采不到不等于档案不在');
recordSeen('档案声明了类别 kind', declKindLabel !== '',
  declKindLabel ? `真帧读到类别「${declKindLabel}」（kind=${KIND_LABELS_LOCAL[declKindLabel]}）`
    : `那行声明里没有类别标签（读到的是「${declLine.slice(0, 60)}」）`,
  '这一帧没采到那行声明，采不到不等于类别没声明');
recordSeen('卡面标出档案声明的类别（kind 派生，不是界面猜的）', declKindLabel !== '',
  declKindLabel ? `聊天设置卡上读到「${declKindLabel}」· 与本机档案声明一致`
    : '聊天设置卡上没读到档案声明的类别标签');
recordSeen('智能体不用选：清单到手就定下来，界面只读声明它是谁',
  declName === LOCAL_AGENT_NAME,
  declName
    ? `读到「${declLine.slice(0, 80)}」· 本机档案叫「${LOCAL_AGENT_NAME}」`
    : `滑了 8 次没读到「分析由…」那行声明（本机档案是「${LOCAL_AGENT_NAME}」）`);
/* 缺步提示：现在只可能缺数据。批 AY（**D5-T-289**）那一套两帧对比与 stale 风险照旧——
 * 测的是"我这一下之后界面变过没有"，在场与缺席两个方向一样。 */
await new Promise((r) => setTimeout(r, 1500));
const frameAtAgentTap = declFrame;
xml = uiDump();
const agentFrameUnchanged = xml === frameAtAgentTap;
recordGone('选完数据就不缺步骤了', !xml.includes('还差第'),
  xml.includes('还差第')
    ? `提示还在，说明这一步没生效${agentFrameUnchanged ? '（注：这一帧与上一帧逐字相同 ⇒ 旧现场，收场按采不到重记）' : ''}`
    : '提示已消失，「开始分析」可点',
  '这一帧与上一帧逐字相同（本轮出现过"屏在变、树不变"）——旧帧上"还差第 N 步"还在，不能当成"没生效"',
  { staleFrameRisk: agentFrameUnchanged });

// 分析设定：三个维度都是**报告能力声明出来的**（不是客户端写死的下拉框）。
// 用默认值也能跑，但那样验不到"选了就生效"——这里真点成 电商零售 / 数据快讯 / 详尽。
/* 2026-11-22 模拟器轮：三轴是相邻三行，但 `reveal` 只会往下扫——首轴被半屏跳推过屏顶之后
 * 就再也回不去（D-058 的 pickAxis 同样卡在这里）。改成先双向扫到首轴、再小步往下找一帧
 * 三行同时在场的；判据文案一字未动，只换取帧策略。 */
const revealAll = async (needles, { ratio = 0.12, maxSwipes = 16 } = {}) => {
  const has = (f, t) => findNodes(f, t, { exact: true }).length > 0;
  const score = (f) => needles.filter((t) => has(f, t)).length;
  let best = await revealSweep(needles[0], { exact: true, ratio, maxSwipes });
  for (const n of needles.slice(1)) {
    const next = await revealSweep(n, { exact: true, ratio, maxSwipes });
    if (next && score(next) > score(best)) best = next;
  }
  for (let i = 0; i < 10 && score(best) < needles.length; i++) {
    /* 长滑动段必须自带屏幕复查（与 reveal 同一口径）：静态闸门按"消费 UI 帧的长行程"数它。 */
    await wakeGuard('revealAll（双向小步扫的回带段）');
    swipeUp(size, ratio);
    await new Promise((r) => setTimeout(r, 700));
    const next = uiDump();
    if (next && score(next) > score(best)) best = next;
  }
  return best;
};
/* 核心声明里 industry 的 title 是「行业」（旧引擎独立能力才叫「数据所属行业」）——
 * 判据照**当前权威声明**对账；精确匹配，避免命中说明句「行业 / 报告种类 / 详尽程度由能力声明渲染」。 */
const AXIS_LABELS = ['行业', '报告种类', '详尽程度'];
xml = await revealAll(AXIS_LABELS);
recordSeen('分析设定三轴由能力声明渲染', AXIS_LABELS.every((t) => findNodes(xml, t, { exact: true }).length > 0),
  AXIS_LABELS.filter((t) => findNodes(xml, t, { exact: true }).length > 0).join(' / '));
/* 选项现在住在下拉里：点这一轴的整行才弹得出选项清单，所以"点得上"这一步
 * 从一下变两下——**判据断言一字未动**（仍然是"电商零售 / 数据快讯 / 详尽 三个选项点得上"），
 * 改的是到达方式，而且这两下就是用户手指要走的两下。
 * 每轴点完都重新抓树：弹层收起、当前值改写都会让下一轴的坐标挪位。
 * 点行没弹出时按当前帧坐标补点一次——`adb shell input` 的手势会被偶发吞掉，
 * 这是这台设备的机器事实（D5-T-071），不是放宽判据。 */
const pickAxis = async (axisLabel, optionText) => {
  for (let attempt = 0; attempt < 2; attempt++) {
    let frame = await revealSweep(axisLabel, { maxSwipes: 12, ratio: 0.15 });
    const row = findNodes(frame, axisLabel, { exact: true })[0];
    if (!row) return false;
    adb(['shell', 'input', 'tap', String(row.x), String(row.y)], 30000);
    await new Promise((r) => setTimeout(r, 800));
    frame = uiDump();
    const option = findNodes(frame, optionText, { exact: true })[0];
    if (option) {
      adb(['shell', 'input', 'tap', String(option.x), String(option.y)], 30000);
      await new Promise((r) => setTimeout(r, 800));
      return true;
    }
  }
  return false;
};
const pickedIndustry = await pickAxis('行业', '电商零售');
const pickedType = await pickAxis('报告种类', '数据快讯');
const pickedDetail = await pickAxis('详尽程度', '详尽');
recordSeen('三轴都点得上（电商零售 / 数据快讯 / 详尽）', pickedIndustry && pickedType && pickedDetail,
  [pickedIndustry && '电商零售', pickedType && '数据快讯', pickedDetail && '详尽'].filter(Boolean).join(' / ') || '展开三轴的下拉仍没找齐三个选项',
  '三轴里至少一轴没在当前帧里点成，而本轮出现过"屏在变、树不变"——采不到不能当成"点不上"（D5-T-289）');
await new Promise((r) => setTimeout(r, 1200));
/* 回显行跟着三轴走：三行相邻，取一帧三行同时在场（同一把双向小步扫描，
 * 断言仍是"电商零售 / 数据快讯 / 详尽 三条回显都在"）。 */
const selectedEchoes = ['当前：电商零售', '当前：数据快讯', '当前：详尽'];
xml = await revealAll(selectedEchoes);
recordSeen('三轴选中态回显', selectedEchoes.every((t) => xml.includes(t)),
  `当前回显：${selectedEchoes.filter((t) => xml.includes(t)).join('、') || '（无）'}`);

xml = await revealSweep('开始分析', { exact: true, maxSwipes: 14, ratio: 0.2 });
const startedRun = tapNode(xml, '开始分析', { exact: true });
recordSeen('第 4 步点「开始分析」', startedRun, startedRun ? '此后用户不再点任何能力' : '这一帧里找不到「开始分析」按钮',
  '滑到页底也没把「开始分析」采进树，而本轮出现过"屏在变、树不变"——采不到不等于按钮不在');
// 报告要等智能体自己调完几步能力（真机实测 5~9s）：轮询到「报告正文」出现为止，给 90s。
/* 报告卡渲染完成的标志是它的**抬头**：自动滚动（LaunchedEffect）把卡片顶部拉进视野后，
 * 「分析要点」与「自动调用 N 步」同帧出现。不再等「报告正文」——结论先行之后正文排在
 * 要点 / 质量 / 图表之下（D3-D-051），一屏装不下，等它等于永等（2026-10-28 实测：
 * 等满 90s 仍没进树，两条判据因此假红，界面本身完好。见下方顺序判据的注释）。 */
/* 采证用的第二个读数：设备内那份模型用量台账在**这一窗**里写了几行、最后一行是什么。
 * 为什么问它：「智能体正在分析…」只在按钮那一格，而**流式落正文期间**那句已经换成了卡内的
 * 「报告正在流式落下」——卡在人看不到的下方，于是"还在跑"这个信号在屏上根本采不到
 * （2026-11-01 真机第一轮正是这样：30 帧全空、busy 一帧没采到，判不了两种形状）。
 * 台账是引擎自己写的：窗口内写了几行、最后一次多久完成，就能把"引擎还没答完"与
 * "答完了却没滚过去"分开。
 *
 * 批 W-2 改的是**取哪一份文件**。原先写死 `model-usage-<宿主 UTC 日>.jsonl`：
 * `new Date().toISOString()` 给的是 **UTC 日**，而引擎 `stepx/lib/model-usage.js:dayKey()`
 * 按**设备本地日**命名文件 ⇒ 本地 00:00–08:00 之间这两把钟差一天，凌晨跑的轮**稳定读到昨天那份**。
 * 真机第一轮（2026-11-02 01:41）撞上的正是它：昨天那份只有 3 行 `ok=false / model_unavailable`，
 * 采证句据此写下「这一轮根本没走模型，不使用 AI 模型那一档就是这样」，而这一次实际写了 **13 行、全部
 * ok=true**（`model-usage-2026-11-02.jsonl`，01:30:27–01:34:19）——一句假根因差点把四条红的
 * 归属全带偏（**D5-T-247**）。现在不猜日名：把目录里的日档全读进来，按**每行自带的 `at`**
 * 落在窗口里的选——钟由写方带着走；宿主与设备的钟差先量一次再换算，量不出就不判窗口
 * （"没读到行"永远不许写成"没跑模型"）。 */
/** 把正文列表带回**顶部**（批 Y 之后补的取证前提，真机第二轮 2026-11-02 实抓）。
 *
 * 为什么现在才需要它：`D-061` 的自动滚动修好之后，视口停在报告卡上，而「报告历史」入口排在
 * **整页最上面**——一屏到不了。原先那处只靠 `revealSweep` 往回扫 24 步 ×0.3 屏，在模型写出的
 * 长报告前面不够用，于是"入口找不到"被报成产品缺陷（三条红 D-082/083/084 同根，
 * 而设备 prefs 里 `report.history` 明明有那份归档）。
 * 判"到顶"用与 `revealSweep` 同一套证据：连着两帧相同不算，要一次全屏幅度的手势仍推不动才算。 */
const revealTop = async ({ ratio = 0.6, maxSwipes = 40 } = {}) => {
  let prev = uiDump();
  let stuck = 0;
  for (let i = 0; i < maxSwipes; i++) {
    /* 批 AD：回顶这一支最长（40 屏 ×0.65s ≈ 26s，撞在模型写出的长报告前面会更久），
     * 而它正是批 Y 之后 D-082 那一簇的取证入口——屏在这里黑掉，那三条又会假红一次。 */
    if (i % 12 === 11) await wakeGuard('revealTop 回顶的那一段');
    swipeDown(size, ratio);
    await new Promise((r) => setTimeout(r, 650));
    const next = uiDump();
    if (!next) continue;
    if (next !== prev) { stuck = 0; prev = next; continue; }
    stuck += 1;
    if (stuck >= 2) {
      const big = uiDump();
      swipeDown(size, 0.9);
      await new Promise((r) => setTimeout(r, 800));
      const settled = uiDump();
      return settled || big;
    }
  }
  return prev;
};

const usageLedgerDir = 'files/usage';
/* 设备钟 - 宿主钟（毫秒）。读不出记 null ⇒ 窗口判定不成立，只报总数。 */
const deviceClockOffsetMs = (() => {
  const got = adb(['shell', 'date', '+%s'], 30000);
  const sec = Number(String(got.out || '').trim());
  return got.code === 0 && Number.isFinite(sec) ? sec * 1000 - Date.now() : null;
})();
/**
 * 数引擎台账的行。第三个参数说清**传进来的两端是哪把钟**（批 BA / `T-MODEL-HEADER-SCOPE-1`）：
 *   · `'host'`（默认，历轮调用点）——驱动自己的 `Date.now()`，要加钟差才落到台账那把钟上；
 *     钟差读不出时 `inWindow` 记 `null`（没算过 ≠ 零行，**D5-T-247**）。
 *   · `'device'`——抬头自己声明的那对边界（引擎进程里的 `Date.now()`，与台账每行的 `at` **同一把钟**），
 *     不需要换算 ⇒ 宿主钟读不出时这一路照样数得出行。这一条不是便利：批 AX 那格过去把"宿主钟读不出"
 *     当成判不了，等于让环境替产品宣布这一格没跑；同窗对账成立之后，那一档就没了。
 */
const readUsageLedger = (fromMs, toMs, clock = 'host') => {
  const listed = adb(['shell', 'run-as', PACKAGE, 'ls', usageLedgerDir], 30000);
  if (listed.code !== 0) return { readable: false, files: [], rows: 0, inWindow: null, last: null, clock };
  const files = listed.out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^model-usage-.+\.jsonl$/.test(s));
  const parsed = [];
  for (const f of files) {
    const got = adb(['shell', 'run-as', PACKAGE, 'cat', `${usageLedgerDir}/${f}`], 30000);
    if (got.code !== 0) continue;
    for (const line of got.out.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line);
        if (Number.isFinite(Number(row.at))) parsed.push({ ...row, at: Number(row.at) });
      } catch { /* 末行半截：这一行按读不到记，不冒充一笔账 */ }
    }
  }
  parsed.sort((a, b) => a.at - b.at);
  if (clock === 'host' && deviceClockOffsetMs === null) return { readable: true, files, rows: parsed.length, inWindow: null, last: null, clock };
  const shift = clock === 'device' ? 0 : deviceClockOffsetMs;
  const from = fromMs + shift;
  const to = toMs + shift;
  const win = parsed.filter((r) => r.at >= from && r.at <= to);
  return { readable: true, files, rows: parsed.length, inWindow: win.length, last: win.length ? win[win.length - 1] : null, clock };
};
const pollStartedAt = Date.now()
const pollStartedLedger = readUsageLedger(pollStartedAt, pollStartedAt);
let pollFrames = 0
let firstCardFrame = -1
/* 采证（不进判据、不动分母）：这一盏红有两种长得一模一样的形状——"报告来得比这 153 秒晚"
 * 与"报告到了却没滚进视野"，修法完全不同，靠猜就只能等下一轮再撞一次。分开它们的读数是
 * 按钮上那句「智能体正在分析…」（`AgentModule` 只在 `agentRunning` 时画）：它停在最后一帧
 * ⇒ 到采样结束还在跑，卡不在屏上不奇怪；它早就消失而卡仍不在屏上 ⇒ 跑完了没滚过去。
 * 2026-11-01 那一轮 30 帧全空、手动一滑卡就在下面，光凭这两句判不了，所以把读数留在产物里。 */
let busyFrame = 0
let stageProgressFrame = 0
let stageProgressTag = ''
/* 本机 Qwen3-1.7B 的多轮详尽报告在真机上可超过 20 分钟。规则路径仍按 30 帧；
 * 模型路径最多 360 帧，并每 15 帧轮询报告历史：归档新增即说明报告已产出，
 * 随后交给 D-061 判断自动滚动落点，不再用固定窗把慢报告误判成没出来。 */
for (let i = 0; i < 480; i++) {
  if (!allowModel && i >= 30) break;
  await new Promise((r) => setTimeout(r, 3000));
  /* 息屏复查插进长等待**本身**（批 AC）：段首那一次查完，这 90 秒里屏幕照样会按时锁掉，
   * 而这一段之后每一条界面判据读的都是同一棵黑树——第六轮就是这么把二十多条报成产品缺陷的。
   * 每 30 秒查一次：先试着唤醒，仍叫不醒就按运行失败收场（宁可这一轮作废，不拿黑帧冒充证据）。 */
  if (i % 10 === 9) await wakeGuard('第 ⑫ 段等报告的长等待里');
  xml = uiDump();
  pollFrames += 1
  if (firstCardFrame < 0 && findNodes(xml, '报告正文', { exact: true }).length) firstCardFrame = pollFrames
  if (/智能体正在分析/.test(xml)) busyFrame = pollFrames
  if (!stageProgressFrame) {
    const stage = stageProgressOf(xml)
    if (stage) {
      stageProgressFrame = pollFrames
      stageProgressTag = stage
      try {
        fs.writeFileSync(path.join(shotsDir, 'device-check-agent-progress.xml'), xml)
        const proof = shoot('agent-progress')
        console.log(`  [采证] 进度气泡设备帧：第 ${pollFrames} 帧读到「${stage}」 · ${proof.file}`)
      } catch (e) {
        console.log(`  [采证] 进度气泡命中但留证失败：${e.message}`)
      }
    }
  }
  if (findNodes(xml, '报告正文', { exact: true }).length) break;
  if (i % 15 === 14 && history.known) {
    const countNow = readHistoryCount().count;
    if (countNow != null && countNow > history.count) {
      console.log(`  [采证] 报告历史 ${history.count}→${countNow}：模型报告已归档，结束等待并核对自动滚动落点`);
      await new Promise((r) => setTimeout(r, 3000));
      xml = uiDump();
      pollFrames += 1;
      break;
    }
  }
}
const reportTop = xml
let zeroStepReport = /调用轨迹（0 步/.test(String(reportTop));
/* 采证（不进判据、不动分母）：这条红过一次之后，"报告卡到底出不出现、第几帧出现"必须自己说得出——
 * 分不清"来得比 90s 晚"与"滚错了卡"，下一轮就还是在猜。 */
/* 归因半句必须由观测值算出来，不能套模板（C-045）。真机第二轮（2026-11-02）读到的是
 * 「19 帧里第 19 帧见到卡 / busy 停在第 18 帧」，而旧措辞只要 busy 早退就说"卡仍不在屏上"——
 * 那是把本轮**已经看到**的证据反过来讲一遍。所以"卡到了"与"卡没到"分三种写法。 */
let busyNote;
if (!busyFrame) busyNote = '一帧都没采到 ⇒ 这一轮没观测到在跑状态，判不了两种形状';
else if (busyFrame === pollFrames) busyNote = `最后停在第 ${busyFrame} 帧 ⇒ 到采样结束还在跑：这一轮的"卡不在屏上"先记在"报告来得晚"这一侧`;
else if (firstCardFrame > 0) busyNote = `最后停在第 ${busyFrame} 帧 ⇒ 早已消失，而卡在第 ${firstCardFrame} 帧进了树 ⇒ 这一轮卡到了；滚动落点由 D-061 自己判，这句不预断`;
else busyNote = `最后停在第 ${busyFrame} 帧 ⇒ 早已消失而卡仍不在屏上：这一轮的"卡不在屏上"落在"没滚过去"这一侧`;
console.log(`  [采证] 等报告卡：${pollFrames} 帧 × 3s（约 ${Math.round((Date.now() - pollStartedAt) / 1000)}s），` +
  `首次见到「分析要点」在${firstCardFrame > 0 ? `第 ${firstCardFrame} 帧` : '本轮都没见到'}` +
  `；「智能体正在分析…」${busyNote}` +
  `；进度气泡=${stageProgressTag ? `第 ${stageProgressFrame} 帧「${stageProgressTag}」` : '本轮未观测到'}`);
/* 台账那一侧的读数（见上面那段注释为什么不能只靠按钮那句）。 */
const pollEndedAt = Date.now()
const pollEndedLedger = readUsageLedger(pollStartedAt, pollEndedAt)
const ledgerLastMs = pollEndedLedger.last && Number.isFinite(Number(pollEndedLedger.last.ms)) ? Number(pollEndedLedger.last.ms) : null
/* 这句采证只说得出"这一窗里读到几行、最后一行是什么"，说不出的一律写明说不出。
 * 窗口内 0 行至少有三种长得一样的形状：真的一次模型没调 / 台账整块关着 / 钟差换算不出来——
 * 上一版把其中一种直接写成了结论（「引擎侧没写完台账 = 这一轮根本没走模型，不使用 AI 模型那一档就是这样」），
 * 而那句在这一轮是**假话**（实际 13 行全 ok=true），所以这次把话收回到"判不了"（**D5-T-247**）。 */
console.log(`  [采证] 用量台账：日档 ${pollEndedLedger.files.length} 份共 ${pollEndedLedger.rows} 行` +
  `（起读时 ${pollStartedLedger.rows} 行）` +
  (deviceClockOffsetMs === null
    ? ' · 设备钟读不出 ⇒ 不判窗口，只报总数'
    : ` · 钟差 ${Math.round(deviceClockOffsetMs / 1000)}s · 这一窗内 ${pollEndedLedger.inWindow} 行`) +
  `；最后一行 ${pollEndedLedger.last
    ? `${pollEndedLedger.last.channel}/${pollEndedLedger.last.model} ok=${pollEndedLedger.last.ok}` +
      `${ledgerLastMs === null ? '' : ` 耗时 ${ledgerLastMs}ms`}` +
      `${pollEndedLedger.last.code ? ` 码=${pollEndedLedger.last.code}` : ''}`
    : (pollEndedLedger.readable
      ? '（这一窗没读到行 ⇒ 分不清"没走模型"与"没记到"，这里不写结论）'
      : '（台账目录读不到 ⇒ 本轮没有台账读数，不等于没走模型）')}`)
if (firstCardFrame < 0) {
  const below = await reveal('自动调用', { exact: false, maxSwipes: 6, ratio: 0.3 })
  const found = (below.match(/自动调用 \d+ 步[^\n"]{0,28}/) ?? [''])[0]
  console.log(`  [采证] 手动往下滑之后：${found
    ? `报告卡在下面（读到「${found}」）⇒ 红在"没自动滚过去"或"来得比这 90s 晚"，不是没生成`
    : '滑到页面底仍没有报告卡 ⇒ 这一轮报告确实没出来'}`)
};
// 报告卡在智能体模块**下方**：不自动滚过去就等于"跑了但用户没看见"。
// 这一条判据本身来自历史设备轮（当时靠 LaunchedEffect + animateScrollToItem 把缺陷修掉）；
// EX-11 第 5 步把"滚到哪一格"从写死的序号改成按稳定身份定位（`ReportScroll`），
// 改的是**定位方式**、判据文本与通过条件一字未动，设备上的复证归 EX-14。
const autoCalls = (reportTop.match(anchorRegex('report-call-steps')) ?? [''])[0];
/* 批 AY（D7 `T-LEDGER-WINDOW-1`，立案 **D5-T-289** 同族）：第十五轮同轮三句读数（台账窗内 0 行 /
 * 界面报"调用 4 步" / 设置页累计 32 次）各自绿，合起来像矛盾，而没有任何一处产物把它们并排放过。
 * 这一步**只并列、不判结论**——范围口径没由任何一侧声明过，先有并列读数才谈得上分辨。 */
const ledgerWin = judgeLedgerWindow({
  dailyFiles: pollEndedLedger.files.length,
  rowsBefore: pollStartedLedger.rows,
  rowsAfter: pollEndedLedger.rows,
  inWindow: pollEndedLedger.inWindow,
  stepCount: Number(((autoCalls.match(/(\d+)\s*步/) ?? [])[1] ?? Number.NaN)),
  clockJudged: deviceClockOffsetMs !== null,
});
console.log(`  · [台账对账] ${ledgerWin.state === 'unreadable' ? '没被观察过' : ledgerWin.state === 'aligned' ? '两数相等' : '差额已说破'}：${ledgerWin.note}` +
  ` · 这里的"窗"=驱动第 ⑫ 段那一段观察窗（宿主钟换算），**不是**抬头那一次分析的窗——同窗对账归 D-145，这一句只并列` +
  ` · 累计那本账按 files/usage 目录现读（进程内那路按选中通道写侧落账）；设置页那一格已随批 BN 下架，本轮不并进来充数`);
recordSeen('报告卡自动滚进视野', findNodes(reportTop, '报告正文', { exact: true }).length > 0,
  '报告卡与正文标题已在屏上，不必手动往下滑',
  '这一帧里报告卡没进树，而本轮出现过"屏在变、树不变"——采不到不等于它没自动滚进来（D5-T-289：第十五轮这一格就是这么在"分析根本没发起"的轮里报成产品红的）');
/* 截图要的是用户打开报告的第一屏：只展示正文，不把过程与口径摊开。 */
shotRecord('智能体报告截图留证', 'agent-report');
/* 过程与口径默认折叠；核对设定、质量与图前先走用户真实的展开动作。 */
xml = await reveal('过程与口径', { exact: false, maxSwipes: 8, ratio: 0.25 });
const supplementaryEntry = findNodes(xml, '过程与口径', { exact: false })[0];
if (supplementaryEntry) {
  adb(['shell', 'input', 'tap', String(supplementaryEntry.x), String(supplementaryEntry.y)], 30000);
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 500));
    xml = uiDump();
    if (findNodes(xml, '收起过程与口径', { exact: true }).length) break;
  }
}
const briefFrame = await revealSweep('电商零售 · 数据快讯 · 详尽', { exact: false, ratio: 0.2, maxSwipes: 8 });
recordSeen('报告卡回显这轮分析设定', briefFrame.includes('电商零售 · 数据快讯 · 详尽'),
  briefFrame.includes('电商零售 · 数据快讯 · 详尽') ? '展开「过程与口径」并滚动后读到 电商零售 · 数据快讯 · 详尽' : '展开后没看到所选设定',
  '回显那一行没在这一帧里读到，而本轮出现过"屏在变、树不变"——采不到不等于没回显（D5-T-289）');
/* 质量四维（P1-6）：标题、三态标签、以及「未检查 ≠ 通过」那句说明都要在报告卡里。
 * 位置判据（质量 / 图排在正文之前）由 ci-probe 的 report-shape 静态守——正文可能几屏长，
 * 一帧装不下三段，跨帧的 y 不可比；这里验的是**用户真的能在卡里读到**。
 * 这一段在三件"往下扫正文"之前验：它们本来就该在第一屏（截图留证），从卡片顶部原地就能读到；
 * 放到正文扫描之后再验，等于让读判据替写判据再滚回去找一遍，白花两分钟。 */
xml = await revealSweep('质量维度', { exact: true, ratio: 0.25, maxSwipes: 12 });
/* 批 W-2：`revealSweep` 交回的是**标题首次出现**那一帧，而四行标签天生排在标题**下方**——
 * 标题刚压着折叠线时那一帧里一行标签都还没有（真机第一轮 D-065 的假红形状：段标题=true ·
 * 三态标签=（无） · 说明句=false，而同一时刻的截图里「质量维度」正好卡在屏底）。
 * dump 只含视口 ⇒ "这一帧没有"分两种：界面上没画、画了没进屏。所以定位到段之后再按小步往下走
 * 三帧，把**同一段**的几帧并起来读；并帧不放宽判据——往下走进正文/图那几帧同样没有三态标签，
 * 真缺标签时照样红，只是不再把"还没滚到"读成"没画"。 */
const qualityLabelHits = (frame) => ['完整性', '唯一性', '有效性', '及时性']
  .filter((t) => new RegExp(`${t} · (通过|有缺口|未检查)`).test(frame));
let qualityFrames = xml;
const qualityNote = (frame) => /未检查\s*=\s*这轮没有证据/.test(frame);
for (let i = 0; i < 3 && qualityLabelHits(qualityFrames).length === 0
  && !qualityNote(qualityFrames); i++) {
  swipeUp(size, 0.2);
  await new Promise((r) => setTimeout(r, 900));
  const more = uiDump();
  if (more) qualityFrames += `\n${more}`;
}
const qualityLabels = qualityLabelHits(qualityFrames);
const qualityHere = findNodes(xml, '质量维度', { exact: true }).length > 0 &&
  qualityNote(qualityFrames) && qualityLabels.length >= 1;
recordSeen('质量四维在报告卡里（三态不冒充通过）', qualityHere,
  qualityHere
    ? `读到 ${qualityLabels.join(' / ')}；「未检查 = 这轮没有证据」也在`
    : `质量段标题=${findNodes(xml, '质量维度', { exact: true }).length > 0} · ` +
      `三态标签=${qualityLabels.join('/') || '（无）'} · 说明句=${qualityNote(qualityFrames)}`);
/* 报告内嵌图（P1-7）：图只从本轮事实取点——这份样本有分组聚合，必有一张「结构分布 · …」。
 * 只验"图进了界面"（标题在），点的数字与正文同源由引擎 agent-check 的派生判据钉住。
 * `revealSweep` 交回的是段标题「图表」首次出现那一帧，图标题在其下方——与 D-065 同形，
 * 定位到段后再按小步往下走最多三帧并起来读；不放宽为"看到段标题即绿"。 */
xml = await revealSweep('图表', { exact: true, ratio: 0.3, maxSwipes: 12 });
let chartFrames = xml;
for (let i = 0; i < 3 && chartCaptionOf(chartFrames) === null; i++) {
  swipeUp(size, 0.2);
  await new Promise((r) => setTimeout(r, 900));
  const more = uiDump();
  if (more) chartFrames += `\n${more}`;
}
const structureChart = chartCaptionOf(chartFrames);
evidence('报告内嵌图来自本轮事实（结构分布图在卡里）',
  judgePresence({
    found: structureChart !== null,
    captureFailed: captureFailed(),
    note: structureChart ? `图「${structureChart}」在屏上` : '报告卡里没看到「结构分布 · …」图（段标题帧 + 最多三帧并读）',
    staleNote: '扫遍这一程没采到「结构分布 · …」，而本轮出现过屏在变、树不变——采不到不等于图没画',
  }),
  '报告内嵌图来自本轮事实（本轮采集失效）');
/* 带走这一份（P1-1）：复制与分享都在报告卡里，且和报告历史共用同一份 Markdown
 * （同源由 ci-probe 的 report-shape 静态守；这里验入口可达）。 */
xml = await reveal('复制 Markdown', { exact: true, maxSwipes: 8, ratio: 0.3 });
const copyBtn = findNodes(xml, '复制 Markdown', { exact: true }).length > 0;
const shareBtn = findNodes(xml, '分享', { exact: true }).length > 0;
evidence('报告可复制 / 可分享',
  judgePresence({
    found: copyBtn && shareBtn,
    captureFailed: captureFailed(),
    note: copyBtn && shareBtn ? '「复制 Markdown」与「分享」都在正文之前' : `复制=${copyBtn} · 分享=${shareBtn}`,
    staleNote: `复制=${copyBtn} · 分享=${shareBtn}，而本轮出现过屏在变、树不变——采不到不等于入口不在`,
  }),
  '报告可复制 / 可分享（本轮采集失效）');
/* 结论先行（D3-D-049）：打开报告先看到"发现了什么"，而不是一屏执行口径。
 * 要点卡由引擎从本轮能力返回提炼——具体的数字来源由 agent-check 的派生判据钉住（两端各管一段）。
 * **这里判的是顺序而不是存在**：只查"文字在不在屏上"的话，正文排到要点前面也照样通过，
 * 判据名里的「在正文之前」就成了没人验的形容词。
 * 2026-10-28 的改法：报告卡比一屏长（要点 → 质量 → 图 → 正文），同一帧里已经没有正文可比 y，
 * 旧写法「同帧比 y」当场变成假红（屏上没有正文节点 ⇒ 无从比较）。改成**沿滚动方向的出现次序**：
 * 自动滚动停在卡片顶部（要点已在屏上），此后按小步往下扫，正文一旦进树就停止；
 * 若正文先于要点出现（要点一张都还没见到），就是排反了，照样判红。 */
/* 2026-11-22 模拟器轮：当前报告的要点区标题是「分析要点」+「要点 N」（InProcessReports.highlights），
 * 旧的语义标题清单（数据规模 / 主要结构 …）已不在界面上。判的仍是"要点区先于正文出现"。 */
const highlightCount = (frame) =>
  (findNodes(frame, '分析要点', { exact: true }).length > 0 ? 1 : 0) +
  (frame.match(/要点 \d+/g) ?? []).length;
/* 批 W-2：这条判的是**文档顺序**，前提是"从卡片顶部往下扫"。可它前面已经跑过三段往下扫
 * （质量 / 图 / 复制分享），视口早被带进正文里——从那儿继续往下扫，正文当然先于要点出现，
 * 量到的是**游标**的形状而不是**界面**的形状（真机第一轮 D-068 假红：同一时刻的截图里
 * 「分析要点」三张胶囊明明排在「质量维度」之上）。种也不许再取 `reportTop`：那条帧红得
 * 就是"压根不在屏上"（D-061），从一张不在屏的帧里数要点，数出来的"没有"不算数。
 * 所以先把视口带回报告卡抬头重新起量，带回的那一帧若已经含正文却还没有要点，再往上退两步。 */
xml = await revealSweep('分析要点', { exact: true, ratio: 0.25, maxSwipes: 12 });
for (let i = 0; i < 3 && highlightCount(xml) < 1 && findNodes(xml, '报告正文', { exact: true }).length; i++) {
  swipeDown(size, 0.3);
  await new Promise((r) => setTimeout(r, 900));
  const up = uiDump();
  if (up) xml = up;
}
let titlesSeenBeforeBody = highlightCount(xml) >= 1;
let bodyFound = false;
let bodyFrame = '';
for (let i = 0; i < 16; i++) {
  if (findNodes(xml, '报告正文', { exact: true }).length) {
    bodyFound = true;
    bodyFrame = xml;
    break;
  }
  swipeUp(size, 0.25);
  await new Promise((r) => setTimeout(r, 900));
  const next = uiDump();
  if (!next) continue;
  xml = next;
  if (highlightCount(xml) >= 2) titlesSeenBeforeBody = true;
}
/* 缺陷 H 的正身判据（**D3-D-046 / D5-T-075**）：报告正文必须**逐行成节点**，
 * 不许再有一个"把整份正文装进一个 text"的巨型节点。判的是**形状**而不是行数——
 * 行数随详尽程度与由谁生成变（简要 800 字 / 模型详尽 8,184 字），而缺陷本身就是那个形状：
 * 巨型节点的 bounds 被裁在视口里、内容与边界都不随滚动变 ⇒ `uiautomator` 会在页面
 * 仍在滚的时候反复交出逐字相同的一棵树（真机实测连着 12 帧 19,808 字节 / 33 节点），
 * 挡在它下面的「查看提示词」与追问卡**根本进不了这一棵树**，于是一条判据连红五轮。
 * 门槛 3,000 字两头都离得远：缺陷形态那一个是 8,184 字，拆行后屏上最长的单节点
 * 是提示词全文那一块（真机实测 2,049 字）——不是贴着现值画出来的尺子。
 * 两种引号都要认：属性值里含 `"` 时 uiautomator 改用单引号包（D5-T-075 的机器事实）。 */
if (!bodyFound) {
  /* 正文标题一次都没采到时，最后一张树可能是仍在增长的流式预览；
   * 把预览节点当成报告正文会造出 D5-T-075 的假红。正文是否存在由 D-070 判定，
   * 这一格只在正文真的进树后测量节点形态。 */
  skipGroup('报告正文节点形态（未采到正文）', ['报告正文逐行成节点（无吞掉整份正文的巨型文本节点）'],
    '未采到「报告正文」标题，无法测量正文节点形态；正文是否存在由 D-070 判定', 'not-run');
} else {
  const giantNodes = bodyFrame.match(/text=(?:"[^"]{3000,}"|'[^']{3000,}')/g) || [];
  record('报告正文逐行成节点（无吞掉整份正文的巨型文本节点）', giantNodes.length === 0,
    giantNodes.length === 0
      ? `这一帧 ${(bodyFrame.match(/<node /g) || []).length} 个节点里没有超过 3,000 字的单个 text`
      : `有 ${giantNodes.length} 个节点的 text 超过 3,000 字——正文又挤回一个节点了（D5-T-075 会复发）`);
}
/* 「在屏上」的口径仍是**用户摸得到**：报告卡比一屏长，正文在要点 / 质量 / 图之下，
 * 所以由上面那次下扫把它滚进树；扫不到才是红（界面缺东西或滚不动）。 */
evidence('报告正文在屏上',
  judgePresence({
    found: bodyFound,
    captureFailed: captureFailed(),
    note: bodyFound ? '「报告正文」标题已出现（沿滚动方向可达）' : '下扫 16 步仍没看到「报告正文」',
    staleNote: '下扫 16 步没把「报告正文」采进树，而本轮出现过屏在变、树不变——这一帧不算证据',
  }),
  '报告正文在屏上（本轮采集失效）');
/* 进程内路径只交调用计数与停因，不保留逐步方法；这里验证折叠摘要确实可展开。 */
xml = await reveal('调用轨迹', { exact: false, maxSwipes: 14, ratio: 0.25 });
const traceEntry = findNodes(xml, '调用轨迹', { exact: false })[0];
let traceOpened = false;
if (traceEntry) {
  adb(['shell', 'input', 'tap', String(traceEntry.x), String(traceEntry.y)], 30000);
  await new Promise((r) => setTimeout(r, 1000));
  xml = uiDump();
  traceOpened = findNodes(xml, '收起调用轨迹（', { exact: false }).length > 0;
}
evidence('调用轨迹默认折叠且计数摘要可展开',
  judgePresence({
    found: Boolean(traceEntry) && traceOpened,
    captureFailed: captureFailed(),
    note: traceOpened ? '折叠摘要可见，点开后读到「收起调用轨迹（N 步）」' : '轨迹入口没找到或点开后状态未切换',
    staleNote: '这一程没把轨迹入口采进树，而本轮出现过"屏在变、树不变"——采不到不等于入口不在',
  }),
  '调用轨迹默认折叠且计数摘要可展开（本轮采集失效）');
xml = await reveal('口径与依据', { exact: false, maxSwipes: 10, ratio: 0.25 });
const caliberNodes = findNodes(xml, '口径与依据', { exact: false }).length > 0;
evidence('执行口径收进可展开的「口径与依据」',
  judgePresence({
    found: caliberNodes,
    captureFailed: captureFailed(),
    note: caliberNodes ? '抬头元信息可展开核对' : '找不到口径与依据入口',
    staleNote: '滑了 10 次没采到「口径与依据」，而本轮出现过屏在变、树不变——这一帧不算证据',
  }),
  '执行口径收进可展开的「口径与依据」（本轮采集失效）');
/* 审计实况要读得到（T-AGENT-5）：点开「口径与依据」，抬头里必须落一条「写作审计：…」。
 * 这一轮的设置全在脚本手里——全程没有登录 Step Studio，由谁生成就是不使用 AI 模型；
 * 不使用 AI 模型**不写引用编号**、没有逐数溯源，正确的实况是「未跑」。
 * 判据断的是"不冒充"：读到「未跑」才算绿；写成「通过」等于把没做的事说成做了。 */
/* 批 CB（D5-T-339）：上一轮那句"点开了…也没读到"仍然替三种真相说话，而其中两处读数在替**别人**说话。
 * ① `表=已展开` 读的是裸的"收起"两个字——`D-071` 刚在同一屏留下「收起调用轨迹（N 步）」
 *    （再往后 `D-075` 那一格还有「收起提示词」），于是"这一下点空"被读成"表开了、是树里没写"。
 *    展开态改由**这个切换件自己报名字**的那一颗作证（折叠态那颗同理，两句文本互不覆盖）。
 * ② 要读的两行住在不同层：「写作审计」紧贴切换件（`AgentModule.kt:AuditFacts`），
 *    「由谁生成：…」却在展开区那块 `heightIn(max=300dp)` + `verticalScroll` 的**内层滚动框**里
 *    ——`stepx/lib/agent-runtime.js` 把「参考知识」「本轮模型」「由谁生成」push 进同一块 `reportHeader`，
 *    界面用**一个** Text 节点渲染它。入口压在下半屏时，展开后这两层整段在视口外；
 *    而 `swipeUp` 的起手点在屏高 80%，可能落进那块内层框——内层滚的是同一个文本节点
 *    （文本一字不变，只有可见的那一段换），树逐字相同 ⇒ `reveal` 的"到底"复核据此收手，
 *    目标行永远进不了视口。这一条**只是假设**，所以顺手量一次：拿那一颗的 `bounds` 与起手点比，
 *    落点进没进框由产物说，不靠推断。
 * ③ 两行各自来自第几帧没记账，"两帧拼成一屏"在产物里看不出来。
 * 这一批改的全是取数与记账：**通过条件一字未动**（仍是"按支读到那句实况"），
 * 支读不出仍走 `no-basis` 那条道（批 AP），不借"本轮采不到"。 */
const headerEntry = findNodes(xml, '口径与依据', { exact: false })[0];
/* 两颗切换件各认各的名字：展开态只有「收起口径与依据」这一颗，折叠态那一颗带着括号后缀。
 * 两句互不覆盖，所以"屏上有一个收起"不再能替这一格说"表开了"。 */
const sheetIsOpen = (frame) => findNodes(frame, '收起口径与依据', { exact: true }).length > 0;
const collapseToggle = (frame) => findNodes(frame, '收起口径与依据', { exact: true })[0] ?? null;
const expandToggle = (frame) => findNodes(frame, '口径与依据（由谁生成', { exact: false })[0] ?? null;
const frameSeqOf = (frame) => frameOrigin.get(frame) ?? 0;
/* 目标不在当前帧时**双向**小步找（单向的采样网格会整行跨过去，D5-T-071）；
 * 只有真含目标的那一帧才算证据——扫完仍不含就交回空串，不许拿"最后一帧"顶数。 */
const openedLineFrame = async (label) => {
  const swept = await revealSweep(label, { exact: false, ratio: 0.15, maxSwipes: 6 });
  return swept.includes(label) ? swept : '';
};
let auditShown = '';
let engineLine = '';
let auditFrame = '';
let auditLineFrame = '';
let branchFrame = '';
let openFrame = null;
let sheetOpen = false
let tapChanged = null
let toggleReTapped = false
let entryPlaced = ''
let gestureLanding = ''
let tappedAt = null
if (headerEntry) {
  let frame = xml
  let entry = headerEntry
  /* ⓪ 先把入口安置到上半屏再点：展开区长在它**下面**，压在下半屏时那两层都出不了视口（上面第②条）。
   *    已经读到展开态那颗就不再搬动——那一档要读的是内容，不该再来一次滑动。
   *    每一滑之后都重新问一次"入口在哪"：滑完还报不出名字的帧里，手上的坐标就是过期的，
   *    拿过期坐标点下去点的是别的东西（同族：批 AL「按位置认元素要有按内容认的退路」）。
   *    报不出名字就**退回去**（那一滑把它滑出上边缘了），别留着过期坐标往下走。 */
  let placementRolledBack = false
  for (let i = 0; i < 3 && !sheetIsOpen(frame) && entry.y > Math.round(size.h * 0.45); i++) {
    swipeUp(size, 0.2)
    await new Promise((r) => setTimeout(r, 800))
    const next = uiDump()
    const hit = next ? expandToggle(next) : null
    if (!hit) {
      /* 两种"这一帧没名字"都退回去：入口被滑出上边缘 / 这一帧压根没采到。
       * 手上的 `frame` 与 `entry` 仍是滑之前那一套，退回去才对得上——不退就是拿过期坐标点下去。 */
      swipeDown(size, 0.2)
      await new Promise((r) => setTimeout(r, 700))
      placementRolledBack = true
      break
    }
    frame = next
    entry = hit
  }
  /* 落点要**按内容现认**，不拿过期坐标：安置（或回退）之后重采一帧，谁还能报名字就点谁。
   * 这一帧没采到 ⇒ 沿用"入口最后报名字那一帧"的坐标（`点击前后帧` 那一读数会说清有没有位移）；
   * 采到了却谁都不报名字 ⇒ 不点，并如实写"这一格没点"——硬点一下过期坐标不是观测，是猜。 */
  const aim = uiDump()
  const aimed = aim ? expandToggle(aim) : null
  if (aimed) { frame = aim; entry = aimed }
  else if (aim) entry = null
  if (entry) {
    entryPlaced = `入口 #${entry.frame ?? 0} y=${entry.y}（屏高 ${Math.round((entry.y / size.h) * 100)}%·${size.measured ? '实测' : '兜底尺寸'}）· 滑动起手 ${Math.round(size.h * 0.8)}${placementRolledBack ? ' · 安置那一滑把入口滑出视口，已退回原位' : ''}${aim ? '' : ' · 临点那一帧没采到，沿用上一套坐标'}`
    /* ① 点开后先证表开没开；没开而**折叠那颗还原地可见**才补点一次（`input tap` 会被偶发吞掉，
     *    D5-T-071 同族）。折叠那颗不在了就别再点——那一格可能已被上一次点击翻成展开态，再点就是把它关掉。 */
    const beforeTap = frame
    adb(['shell', 'input', 'tap', String(entry.x), String(entry.y)], 30000);
    tappedAt = { x: entry.x, y: entry.y }
    await new Promise((r) => setTimeout(r, 1000));
    auditFrame = uiDump();
    tapChanged = beforeTap ? auditFrame !== beforeTap : null
    let openAtTap = sheetIsOpen(auditFrame)
    if (!openAtTap) {
      const again = expandToggle(auditFrame)
      if (again) {
        adb(['shell', 'input', 'tap', String(again.x), String(again.y)], 30000);
        tappedAt = { x: again.x, y: again.y }
        await new Promise((r) => setTimeout(r, 1000));
        const retapped = uiDump()
        if (retapped) auditFrame = retapped
        openAtTap = sheetIsOpen(auditFrame)
        toggleReTapped = true
      }
    }
    /* ② 两行各按各的帧读、各带各的帧号：不许把两帧文本拼起来当同一屏。
     *    表没开时不去扫——那两行只在展开之后才存在，那时读不到是"没有可比的那一侧"，不是"界面上没写"。 */
    auditLineFrame = auditFrame.includes('写作审计') ? auditFrame : (openAtTap ? await openedLineFrame('写作审计') : '');
    branchFrame = auditFrame.includes('由谁生成：') ? auditFrame : (openAtTap ? await openedLineFrame('由谁生成：') : '');
    openFrame = [auditFrame, auditLineFrame, branchFrame].find((f) => f && sheetIsOpen(f)) ?? null
    sheetOpen = Boolean(openFrame)
    auditShown = (String(auditLineFrame).match(/写作审计：[^"'<]{0,40}/) ?? [''])[0];
    engineLine = (String(branchFrame).match(/由谁生成：[^"<]{0,70}/) ?? [''])[0];
    /* ③ 假设的直接读数：那一块（与「由谁生成」同一个文本节点）的上下边界包住不包住滑动的起手点。
     *    包得住 ⇒ 那一程手势滚的是内层框、外层页没动，目标行当然进不了视口；
     *    包不住 ⇒ 这条假设当场死掉，剩下的只有"点空"与"界面上真没写"两种。 */
    const boxNode = findNodes(branchFrame || auditFrame, '由谁生成：', { exact: false })[0]
    const boxEdges = String(boxNode?.bounds ?? '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/)
    const swipeStart = Math.round(size.h * 0.8)
    gestureLanding = boxEdges
      ? (Number(boxEdges[2]) <= swipeStart && swipeStart <= Number(boxEdges[4])
        ? `起手点 ${swipeStart} 落进那一块的 ${boxEdges[2]}…${boxEdges[4]}（手势只滚内层）`
        : `起手点 ${swipeStart} 在那一块的 ${boxEdges[2]}…${boxEdges[4]} 之外（滚的是外层页）`)
      : '那一块没进树 ⇒ 落点量不了'
  } else {
    entryPlaced = '临点那一帧里没有「口径与依据（由谁生成…」那颗（被滑走，或界面换了形状）⇒ 这一格没点，也不拿过期坐标硬点一下冒充观测'
  }
}
const auditSeq = frameSeqOf(auditLineFrame)
const branchSeq = frameSeqOf(branchFrame)
const openSeq = frameSeqOf(openFrame ?? '')
/* 两处是不是同一屏，由帧号说，不由读的人猜（EX-11 第 6 步同一族）。 */
const frameTag = auditSeq && auditSeq === branchSeq
  ? `两处同一帧 #${auditSeq}`
  : `两处不同帧（写作审计 ${auditSeq ? `#${auditSeq}` : '没读到'} / 由谁生成 ${branchSeq ? `#${branchSeq}` : '没读到'}；展开态${openSeq ? `由帧 #${openSeq} 的「收起口径与依据」作证` : '一颗都没读到'}）`
/* 这一轮到底走的哪一支，从抬头那一行「由谁生成：…」现读（批 W-2）。
 * 不拿上一轮的形状当本轮的前提：真机第一轮就是吃了这个亏——台账读数错拿成昨天那份，
 * 于是"这一轮没走模型"被当成既定事实写进采证句，判据跟着按规则支的期望去量（D5-T-247）。
 * 认「不使用 AI 模型」/「Step Studio」/「真实模型」/「真实插件」/「模型智能体」这五句具名标签，不认单字"模型"——
 * 规则支那句本身就写着「本地不使用 AI 模型（无模型推理）」，含"模型"两字。 */
/* 非帧回退（2026-11-15 用户拍板"改读归档"）：由谁生成行藏在 heightIn(max=300dp) 内层滚动框，
 * 树冻结时帧读不到 ⇒ 改从 prefs report.history 最新一条归档读「- 由谁生成：…」（文件来源，不受冻结影响）。
 * 只在帧没交出时用；仍只认四句具名标签，读不出/认不出 ⇒ 保持空（no-basis），不猜。
 * 归档若陈旧，最坏造成对账矛盾而停手（安全），不会静默假绿。来源在 note 里标明。 */
let engineSource = '帧';
if (!engineLine) {
  /* S-1（2026-12-29）：归档在 files/reports/<hash>.json；优先读最新一份的辅助/正文，
   * 旧 APK 才退回 prefs `report.history` 的原文。两句都是同一形状 `- 由谁生成：…`。 */
  const latestArchive = readLatestArchivedReportRaw();
  const parsedArchive = latestArchive.raw ? parseArchivedReportJson(latestArchive.raw) : null;
  let hits = [];
  if (parsedArchive && parsedArchive.known) {
    hits = [...(`${parsedArchive.auxiliary}\n${parsedArchive.markdown}`).matchAll(/- 由谁生成：([^\n]{0,70})/g)];
  }
  if (!hits.length) {
    const prefsRaw = readAppFileViaRunAs('shared_prefs/datainsight.ui.xml');
    hits = prefsRaw ? [...String(prefsRaw).matchAll(/- 由谁生成：([^"'<\\\n]{0,70})/g)] : [];
  }
  if (hits.length) {
    /* 归档行序是**新在前**（ReportArchive.remember 把新条目放头部，encode 原序落盘）。
     * 取末条会读到最旧那份：2026-12-02 真机轮现场——闸说真模型、截图写「模型智能体 · auto」，
     * 回退却拿最旧的规则档对账 ⇒ 假矛盾提前收场。第一条才是本轮最新。 */
    engineLine = `由谁生成：${hits[0][1]}`;
    engineSource = '归档最新一条';
  }
}
const auditBranch = /不使用 AI 模型/.test(engineLine) ? 'rule'
  : /Step Studio|真模型|真实模型|真实插件|模型智能体/.test(engineLine) ? 'model' : '';
/* 「支读不出」这一形**不许借"本轮采不到"那条道**（w32 抓到，来历是批 AM 那条一致性红线自己响的）：
 * 引擎那一格没交出是哪一支，是我们**没有可比的那一侧**（没基准），不是无障碍树采不到。
 * 过去写成 `captureFailed: auditBranch === '' || …`，于是 judgePresence 的 invalid 分支自动给
 * 它贴了 `cause: 'capture'`，汇总立刻读出"有 1 格标成采不到而本轮一帧都没冻"——红得对：
 * 那不是工具的岔子被写成产品缺陷，是**账本上写错了来历**。分成两条道走之后：支读不出（含今后
 * 冒出的第三种支）⇒ 按 `no-basis` 宣布未跑；只有真冻结才走三态那条道（cause 仍由判定给，不手写）。
 * 三支的期望值仍然**各有各的一句**（批 W-2 的口径：两支共用一句期望，必有一支被说错）。 */
/* A1 第三源：拿报告由谁生成自己落在哪一支，反核闸当时的断言。矛盾就停手——继续跑只会把
 * "这一轮到底用了什么模型"的不可信归因写进台账与汇总（11-11 的 c 段正是这样被污染的：
 * 闸说走真模型、报告卡自陈不使用 AI 模型）。 */
const modelReconcile = reconcileModelObservation({ gate: modelIsolation, branch: auditBranch });
console.log(`  · [模型对账] ${modelReconcile.note}（由谁生成来源=${engineSource}${engineLine ? `「${engineLine.slice(0, 40)}」` : '·读不出'}）`);
if (modelReconcile.state === 'disagree') {
  finishEarly(`模型对账矛盾：${modelReconcile.note} —— 停在这里，不拿不可信的归因继续记账`);
}

if (auditBranch !== 'model' && auditBranch !== 'rule') {
  skipGroup('报告抬头写明写作审计实况（引擎没交可判的支，这一条判不了）',
    ['报告抬头写明写作审计实况（不使用 AI 模型=未跑）'],
    `支=${auditBranch || '读不出'}（${engineLine ? `那一行写着「${engineLine.slice(0, 40)}」，不落在模型/规则两支里` : '没有一帧交出「由谁生成」那一行'}）：${tappedAt
      ? `点开了口径与依据（表=${sheetOpen ? '已展开' : '没读到展开的切换件'}${toggleReTapped ? ' · 补点过一次仍未见展开态那颗' : ''} · 这一帧 ${String(auditFrame ?? '').length} 字节 / ${(String(auditFrame ?? '').match(/<node/g) ?? []).length} 节点 · 点击前后帧${tapChanged === null ? '无从比' : tapChanged ? '不同' : '逐字相同（这一下可能点空）'} · ${entryPlaced} · 滑动落点=${gestureLanding} · ${frameTag}）${auditShown ? `读到了「${auditShown}」，可认不出是哪一支` : '也没读到「写作审计」那一行'}`
      : (headerEntry ? entryPlaced : '连口径与依据入口都没找到')} —— 这是没有可比的那一侧，不是采不到`, 'no-basis');
} else {
  evidence('报告抬头写明写作审计实况（不使用 AI 模型=未跑）',
    judgePresence({
      found: auditBranch === 'model'
        ? /写作审计：(通过|未通过|未跑|状态未知)/.test(auditShown) && !/不使用 AI 模型/.test(auditShown)
        : auditBranch === 'rule'
          ? /写作审计：未跑/.test(auditShown)
          : false,
      /* 读到**别的**实况（例如冒充「通过」）是观察到的缺陷，冻结帧也不能替它开脱；
       * 只有一行都没读到时才谈"这一轮没采到"（EX-11 第 6 步）。 */
      captureFailed: !auditShown && captureFailed(),
      note: auditShown
        ? `支=${auditBranch} · ${engineLine || '（抬头没有「由谁生成」那行）'} · 读到「${auditShown}」 · ${frameTag}`
        : tappedAt ? `点开口径与依据后没读到「写作审计」那一行（${frameTag}）` : `口径与依据那一下没发出去：${entryPlaced || '入口没找到'}`,
      staleNote: '点开过口径与依据也没读到「写作审计」那一行，而本轮出现过屏在变、树不变——采不到不等于没写',
    }),
    '报告抬头写明写作审计实况（本轮采集失效）');
}
/* 抬头里"这一轮用了什么"那两行：批 L-3 的参考知识（行业口径来自哪份随包/自补文本，带 id@sha8）
 * 与批 M-1 的本轮模型用量（几次、成败、token、首字等待）。两行都要**在界面上读得到**，
 * 而不是只躺在结果 JSON 里等人展开——命中为零、一次模型没跑，也各有一句实话
 * （「本轮没有命中任何领域知识包」「这一轮没有模型调用」），所以这里不猜内容，只认这两行存在。 */
const headerScan = await reveal('参考知识', { exact: false, maxSwipes: 4, ratio: 0.2 });
/* 取数时刻要留着：批 AX 那格对账要说清"抬头是这一刻读的"，
 * 否则下一轮读到差额时，"两处不同步"与"两处口径不同"又分不开（D5-T-283）。 */
const headerReadAtMs = Date.now();
const knowledgeLine = (headerScan.match(/参考知识：[^"<]{0,80}/) ?? [''])[0];
/* 「本轮口径」那一段排在次数之后（`agent-runtime.js:modelUsageLine` 里 `parts.join(' · ')` 的第二件），
 * 80 格恰好只够读到「本轮模型：N 次（成 / 败）」——窗口边界被**探针自己的截断**吃掉（记忆里那条：别把 slice 截断读成 App 裁字）。
 * 这一行现在要交出 ISO 起止，所以按整句放宽；320 是"这一行再怎么写也不该超出一屏文本"的量级，
 * 放宽只影响读不读得全，不影响判定内容。 */
const runUsageLine = (headerScan.match(/本轮模型：[^"<]{0,320}/) ?? [''])[0];
evidence('报告抬头写明本轮参考知识与本轮模型用量',
  judgePresence({
    found: knowledgeLine !== '' && runUsageLine !== '',
    captureFailed: knowledgeLine === '' && runUsageLine === '' && captureFailed(),
    note: knowledgeLine && runUsageLine
      ? `读到「${knowledgeLine.slice(0, 44)}」与「${runUsageLine.slice(0, 44)}」`
      : `点开口径与依据后：参考知识=${knowledgeLine ? '读到' : '没读到'} · 本轮模型=${runUsageLine ? '读到' : '没读到'}`,
    staleNote: '点开过口径与依据也没读到这两行，而本轮出现过屏在变、树不变——采不到不等于没写',
  }),
  '报告抬头写明本轮参考知识与本轮模型用量（本轮采集失效）');
/* 批 BA（D7 `T-MODEL-HEADER-SCOPE-1`，立案 **D5-T-283** 的第二步）：上一批把两处权威并到同一行说差额，
 * 第十六轮读出 `+7` 并记成"没有环境可怪，是产品侧一格"；这一批读代码发现了更前面的事——
 * 抬头的次数来自**引擎这一次分析**的窗，而驱动数的是**自己那一段观察窗**（整段走查，含别次分析的账）。
 * 两个窗不同 ⇒ 那 `+7` 可能是纯口径差。修的不是"把差额豁免掉"，是**让抬头把自己数的是哪个窗说出来**，
 * 驱动再按那一对边界数行（同一把钟，连钟差都不需要）。抬头没声明就是产品侧欠的这一格红，
 * 与"那一行压根没读到"分两档走（后者由 `judgePresence` 按采集状态判，C-040）。 */
const headerScope = judgeModelHeaderScope({ headerLine: runUsageLine });
evidence('报告抬头把「本轮」的窗口边界写进文本，台账按这个窗数行',
  judgePresence({
    found: headerScope.state === 'declared',
    captureFailed: headerScope.state === 'unreadable' && captureFailed(),
    note: headerScope.note,
    staleNote: '点开过口径与依据也没读到「本轮模型」那一行，而本轮出现过屏在变、树不变——采不到不等于没声明窗口',
  }),
  '报告抬头把「本轮」的窗口边界写进文本，台账按这个窗数行（本轮采集失效）');
/* 台账那一侧改按**抬头声明的窗**数行；抬头没声明时退回旧的那一段观察窗（换算到设备钟），
 * 让 `D-145` 仍能交出两个读数——但它会红在"同窗对账不成立"上，而不是绿着把差额说成"只并列不定性"。 */
const declaredLedger = headerScope.state === 'declared'
  ? readUsageLedger(headerScope.fromMs, headerScope.toMs, 'device')
  : null;
const ledgerCountedAtMs = Date.now();
const countedWindow = declaredLedger
  ? { fromMs: headerScope.fromMs, toMs: headerScope.toMs, label: '抬头自己声明的那一次分析的窗（设备钟，与台账每行的 at 同一把，不需换算）' }
  : (deviceClockOffsetMs === null
    ? null
    : { fromMs: pollStartedAt + deviceClockOffsetMs, toMs: pollEndedAt + deviceClockOffsetMs, label: '驱动第 ⑫ 段的观察窗（宿主钟 + 钟差换算到设备钟）' });
const modelRecon = judgeModelCountReconciliation({
  headerLine: runUsageLine,
  ledgerRows: declaredLedger
    ? declaredLedger.inWindow
    : (deviceClockOffsetMs === null ? null : pollEndedLedger.inWindow),
  countedWindow,
});
/* 状态词表的唯一权威在 `device-guard.js:judgeModelCountReconciliation`（批 AM 立的口径）：
 * 这里**只念档位名，不再抄一份中文分档**——上一版在这里写 ternary 翻成"没被观察过 / 两处一致 / 差额已说破"，
 * 那句就是词表的第二处权威，档位增减时这里会悄悄失真。 */
console.log(`  · [模型对账] 状态=${modelRecon.state}：${modelRecon.note}` +
  `（数的是哪个窗：${countedWindow ? countedWindow.label : '驱动没交出窗 ⇒ 这一格按没被观察过走'}）`);
if (modelRecon.state === 'unreadable') {
  skipGroup('抬头与台账的模型计数对账', ['报告抬头的模型次数与引擎台账同窗行数互相说破差额'],
    modelRecon.note, 'not-run');
} else {
  record('报告抬头的模型次数与引擎台账同窗行数互相说破差额', modelRecon.state === 'consistent',
    `${modelRecon.note} · 抬头取数时刻 ${new Date(headerReadAtMs).toISOString()}` +
    ` · 台账取数时刻 ${new Date(ledgerCountedAtMs).toISOString()}` +
    ` · 窗=${countedWindow ? `${countedWindow.fromMs}→${countedWindow.toMs}` : '（没交出）'}` +
    `（日档 ${declaredLedger ? declaredLedger.files.length : pollEndedLedger.files.length} 份共 ${declaredLedger ? declaredLedger.rows : pollEndedLedger.rows} 行` +
    ` · 钟差 ${deviceClockOffsetMs === null ? '读不出' : `${Math.round(deviceClockOffsetMs / 1000)}s`}）`);
}
/* 收起：下面还要沿滚动方向找提示词入口与追问卡，别让抬头把卡片再撑长一截。
 * 批 CB：切换件在**哪一帧看得见**就按那一帧的坐标点——改完之后 `auditFrame` 只是点开后的第一帧，
 * 那两行原文可能来自别的帧，只按旧帧的坐标点就是在滑过之后点空处；
 * 而表压根没开时这一段整段不走（没有可收的东西，去滑一遍只是白等，还会把"没找到那颗"写成"已收起"）。 */
let headerCollapse = [auditFrame, auditLineFrame, branchFrame].map((f) => collapseToggle(f)).find(Boolean) ?? null;
if (!headerCollapse && openFrame) {
  headerCollapse = collapseToggle(await reveal('收起口径与依据', { exact: true, maxSwipes: 6, ratio: 0.25 }));
}
/* 同节拍对照（T-TAP-EFFECT-COMMON-1）：这颗「收起口径与依据」是**已知能生效**的对照组——
 * 它的前后对帧用来把"某一颗单独坏"与"整屏点击链坏了"分开。节拍与 D-153 一致：
 * 点前帧 → tap → 约 400ms 帧；判词只交"状态有没有变"，归因由调用方并排两格来谈。 */
const tapEffects = { control: null, expand: null };
if (headerCollapse) {
  const controlBefore = uiDump();
  adb(['shell', 'input', 'tap', String(headerCollapse.x), String(headerCollapse.y)], 30000);
  await new Promise((r) => setTimeout(r, 400));
  const controlNear = uiDump();
  tapEffects.control = judgeTapEffectPair({ before: controlBefore, after: controlNear });
  await new Promise((r) => setTimeout(r, 400));
}

/* 进程内路径不生成 prompt 文本；过程与调试信息默认折叠，原稿在这里可核对。 */
xml = await reveal('过程与调试信息', { exact: false, maxSwipes: 16, ratio: 0.2 });
const diagnosticsEntry = findNodes(xml, '过程与调试信息', { exact: false })[0];
if (diagnosticsEntry) {
  const diagnosticsBefore = uiDump();
  adb(['shell', 'input', 'tap', String(diagnosticsEntry.x), String(diagnosticsEntry.y)], 30000);
  await new Promise((r) => setTimeout(r, 400));
  const diagnosticsNear = uiDump();
  tapEffects.expand = judgeTapEffectPair({ before: diagnosticsBefore, after: diagnosticsNear });
  await new Promise((r) => setTimeout(r, 600));
  xml = uiDump();
  console.log(`  · [同节拍对照] 口径收起(对照)=${tapEffects.control ? tapEffects.control.state : '(本屏没有可收起项)'}` +
    `${tapEffects.control ? `：${tapEffects.control.note}` : ''} · 过程与调试信息展开=${tapEffects.expand.state}：${tapEffects.expand.note}`);
}
const diagnosticsOpened = findNodes(xml, '收起过程与调试信息', { exact: true }).length > 0;
if (!diagnosticsEntry && captureFailed()) {
  skipGroup('过程与调试信息（本轮采集失效）',
    ['过程与调试信息默认折叠且可展开'],
    '——这一帧采不到不等于界面上没有（D5-T-075）', 'capture');
} else if (diagnosticsEntry) {
  evidence('过程与调试信息默认折叠且可展开',
    judgePresence({
      found: diagnosticsOpened,
      captureFailed: captureFailed(),
      note: diagnosticsOpened ? '默认折叠入口可见，点开后读到「收起过程与调试信息」' : '入口可见但点开后状态未切换',
      staleNote: '这一程没把过程与调试信息入口采进树，而本轮出现过"屏在变、树不变"——采不到不等于入口不在',
    }),
    '过程与调试信息默认折叠且可展开（本轮采集失效）');
} else {
  skipGroup('过程与调试信息（本轮没有可展开项）',
    ['过程与调试信息默认折叠且可展开'],
    '模型未交出需要折叠保留的过程或调试内容，这一格没有可展开对象', 'not-run');
}

// 追问：滚到「继续追问」卡 → 在输入框打一句 → 点「继续追问」
/* 与上面提示词入口同一口径：行程跟着"报告可能有多长"走，不跟着上一次的运气走。
 * 这一条本轮是绿的，但绿的成因是"前一次滑到 8 屏已经替它滑过了"——把结论建立在
 * 上一次滑到哪，正是同类判据换个设备几何就红的根（C-030 末条：一处改了要一起清）。 */
xml = await reveal('继续追问', { exact: true, maxSwipes: 20 });
const followupCardSeen = findNodes(xml, '继续追问', { exact: true }).length > 0;
/* 批 AJ：这条动线一旦没跑，"送字走没走闸门"和"字读回来对不对"两格跟着没跑——过去只宣布前四条，
 * 于是 D-133/D-134 留成没人解释的欠账。名单收成**一份共用**：两个分岔各取自己的那一段
 * （`.slice(2)` 那份就是"输入框没定位到、但卡已经进屏"时真正没跑的六条），
 * 改一处不会漏另一处，台账与"跳过要宣布"那把尺子都认这种写法。
 * 名单与下面真会跑的 record 名逐条对得上——汇总会拿它们和实跑结果对账。 */
const FOLLOWUP_TITLES = ['追问卡在报告下方可达', '追问输入框可点', '点「继续追问」按钮',
  '追问在界面上得到回答', '追问回答不含过程性续写推理', '追问答复与报告同一套事实算法', '追问截图留证',
  '追问载荷只走安全子集（空白 / shell 元字符 / 非 ASCII 一律不发）',
  '追问载荷读回逐字相等（读到送字前那一格＝点名未落地）'];
/* 与提示词入口同一分岔（D5-T-075）：树冻结的时候，"没把卡采进树"是采集失效，
 * 不是卡不见了。这时整组追问动线一次按未跑入账，免得级联的 5 条被读成 5 个产品缺陷。 */
const followupStale = !followupCardSeen && captureFailed();
if (followupStale) {
  skipGroup('追问动线（本轮采集失效）',
    FOLLOWUP_TITLES,
    `无障碍树本轮冻结 ${staleTreeFrames} 帧（屏在变、树不变），滑遍 20 次也没把卡采进树里`, 'capture');
} else {
  recordSeen('追问卡在报告下方可达', followupCardSeen,
    followupCardSeen ? '「继续追问」已滚进视野' : '滑到页面底仍没找到');
}
/* 卡标题先进屏、输入框随后：标题一出现就取树，EditText 还在屏外，
 * 判据就会误报「卡里没有可点的 EditText」（2026-10-27 模拟器实抓）。
 * 继续小步滑到卡内真的定位到输入框为止——判据不变，只是把"用户再滑一下就看得到"验实。 */
let editors = findEditors(xml);
let box = followupCardSeen ? findFollowupEditor(xml, editors) : null;
for (let i = 0; followupCardSeen && !box && i < 4; i++) {
  swipeUp(size, 0.25);
  await new Promise((r) => setTimeout(r, 1100));
  xml = uiDump();
  editors = findEditors(xml);
  box = findFollowupEditor(xml, editors);
}
const canAsk = Boolean(box);
if (!followupStale) {
  recordSeen('追问输入框可点', canAsk,
    canAsk ? `在追问卡内定位输入框（共 ${editors.length} 个 EditText，不取最靠下的搜索框）` : '追问卡里没有可点的 EditText');
  if (!canAsk) {
    skipGroup('追问一轮（点按钮 / 得到回答 / 截图 / 沿用设定）',
      FOLLOWUP_TITLES.slice(2),
      '追问卡里没有可点的输入框', 'not-run');
  }
}
if (canAsk) {
  /* 送字**之前**的读数：批 Z 的对照基线。空框里屏上那句是 hint 原文，没有这份对照，
   * "读回了 topstore"与"读回了 hint"在产物里会写成同一句话。 */
  const editorsBefore = editorTexts(xml, box);
  adb(['shell', 'input', 'tap', String(box.x), String(box.y)], 30000);
  await new Promise((r) => setTimeout(r, 1200));
  // 只打 ASCII：adb input text 传不了中文；这一步的判据是"有没有答"，不是"问题写得多好"。
  /* 批 Y（T-INPUTSAFE-1）：这一处以前是**裸发**——`input text` 的实参要经过设备侧 shell 再解析
   * 一次， `'a b'` 会被截成 `a`、`'x$(echo ECHOED)y'` 会真的执行那条命令（D5-T-244 实测）。
   * 今天它是写死的字面量所以没出事，而"没出事是因为载荷恰好是字面量"不是守卫。
   * 这一格只钉**闸门放行没有**；"送进去的字到底是不是这一串"归 T-READBACK-1（读回逐字相等），
   * 两件事各自一条判据——并成一条的话，读回失败会顺手把闸门也洗白。 */
  const typed = typeText('topstore', '追问输入框');
  record('追问载荷只走安全子集（空白 / shell 元字符 / 非 ASCII 一律不发）', typed.sent,
    typed.sent ? `字面量「topstore」8 字通过闸门：${typed.verdict.note}` : `未发送：${typed.verdict.reasons.join('；')}`);
  /* 批 Z（T-READBACK-1）：闸门放行**不等于**字进了框。送完立刻读回那一格的 `text` 逐字比——
   * 载荷没落地时界面会拿**空问题**去答，「追问在界面上得到回答」照样绿（D5-T-243：
   * 那条判据的证据链没覆盖它自己的前提）。
   * 对照值是送字**之前**整帧的 EditText 读数：空框时 uiautomator 的 `text` 交出的是 **hint 原文**
   * （2026-11-01 复现），所以"读到了字"本身不证明落地，必须与送字前那一份比才知道。 */
  await new Promise((r) => setTimeout(r, 700));
  const rbFrame = uiDump();
  const rb = editorTexts(rbFrame, box);
  const readback = judgeTypedReadback({
    sent: typed.sent,
    /* 批 AD：对照值取**实际送出去那一串**（`typed.canonical`），不是字面量原文。今天是同一串
     * （`topstore` 没有可折的形）；将来载荷带空格时，按原话比会把"归一化改过形"报成"没落地"，
     * 而按 canonical 比报的才是真形状。字面量留在这里当注脚，别让它变成判定输入。 */
    expected: typed.canonical || 'topstore',
    before: editorsBefore.all,
    matches: rb.atBox,
    candidates: rb.all,
  });
  record('追问载荷读回逐字相等（读到送字前那一格＝点名未落地）', readback.ok,
    `${readback.note} · 送字前在场 ${editorsBefore.all.length} 格、送字后按坐标认出 ${rb.atBox.length} 格`);
  await new Promise((r) => setTimeout(r, 800));
  // 先收键盘再点按钮：键盘弹着时按钮在屏外，按坐标点过去落在键盘上，按钮永远不触发。
  // 只在 mInputShown=true 时按 BACK——键盘已收时 BACK 会直接退出追问卡。
  /* 先看按钮是否已经在屏上：在屏上就不按 BACK——第 ⑨ 步已关 IME，imeShown 可能仍报"键盘开着"，
   * 两次 BACK 会把整条聊天退掉，按钮当然找不到（2026-11-22 第 10 轮实抓）。 */
  const findAskButton = () => {
    const hits = findNodes(uiDump(), '继续追问', { exact: true }).sort((a, b) => a.y - b.y);
    return hits.length ? hits[hits.length - 1] : null;
  };
  let keyboardOpen = imeShown();
  let askButton = findAskButton();
  /* 键盘弹着时：按钮坐标在键盘下面，且 swipeUp 的起手点（65%）也落进键盘里——不先收键盘，
   * 点不中、也滑不动（uiautomator 树里仍能看到被遮挡的节点，所以不能"看到按钮"就跳过收起）。
   * 2026-11-22 第 16/17 轮截图：Gboard 弹着、报告卡停在中段、答案永远读不到。 */
  for (let i = 0; i < 2 && keyboardOpen; i++) {
    adb(['shell', 'input', 'keyevent', '4'], 30000);
    await new Promise((r) => setTimeout(r, 1000));
    keyboardOpen = imeShown();
  }
  if (keyboardOpen) {
    /* BACK 被输入法吞掉时：点一下报告正文（非输入区）清焦点，键盘跟着收。 */
    adb(['shell', 'input', 'tap', '600', '800'], 30000);
    await new Promise((r) => setTimeout(r, 900));
    keyboardOpen = imeShown();
  }
  /* 键盘的收放会整体挪动输入框与按钮：上面那颗 askButton 是**键盘弹着时**的坐标，
   * 收完键盘再去点它就落在正文上（2026-11-22 第 18 轮 y=1351 实抓）。收完必须重找。 */
  askButton = findAskButton();
  if (!(askButton && askButton.y < size.h - 200)) {
    for (let i = 0; i < 4; i++) {
      xml = uiDump();
      askButton = findAskButton();
      if (askButton && askButton.y < size.h - 200) break;
      swipeUp(size, 0.3);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  const askVisible = Boolean(askButton) && !keyboardOpen && askButton.y < size.h - 200;
  if (askVisible) adb(['shell', 'input', 'tap', String(askButton.x), String(askButton.y)], 30000);
  record('点「继续追问」按钮', askVisible,
    keyboardOpen === null ? '键盘状态读不到（dumpsys 没交出 mInputShown）：按"没开"走这一支，但没验过——不许写成"已收起"'
      : keyboardOpen ? '按了两次 BACK 键盘仍没收起，按钮被盖着'
        : askVisible ? `键盘已收起，点按钮（y=${askButton.y}，不是键盘）`
          : '收键盘后按钮仍不在屏内');
  /* 报告卡很长（十几屏）：无条件滑到底（多余的滑是空操作）。"滑到树不动"会被
   * "屏在变、树不变"骗停在中段（2026-11-22 第 16 轮实测）。 */
  for (let k = 0; k < 30; k++) {
    swipeUp(size, 0.6);
    await new Promise((r) => setTimeout(r, 200));
  }
  /* 计数前先取一帧现屏：上面 30 次滑动之后 `xml` 还是滑动前的旧帧，拿旧帧当基线会把
   * 报告卡里本来就在的「数字证据：」读成"新答复"。 */
  xml = uiDump();
  const answerMarksBefore = countFollowupEvidenceMarks(xml);
  let answerTag = '';
  /* 模型追问走 core `host.followup`（`InProcessAnalysis.kt:150-165`），答复不携带事实账本
   * 同源声明；规则追问实测也可能在 60 秒窗口后才落屏（2026-12-03 L1 截图：答复与
   * 「数字证据：Insufficient」已在屏上，20 轮窗已收场）。两档统一 60 轮（180 秒）。
   * 到达只认「数字证据：」行新增（每条已答追问必渲染一次，见 `ChatScreen.kt:500`），与文案解耦。
   * 循环上界保留字面量，`findLongUiWaitGaps` 才能按 60×3s 算预算。 */
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    if (i % 10 === 9) await wakeGuard('第 ⑫ 段等追问回答的长等待里');
    xml = uiDump();
    /* 2026-11-18 复验轮：回答**在屏上**（截图 `device-check-agent-followup.png` 有用户气泡与助手回答气泡），
     * 只是控件在认旧引擎时代的两句词（「复用上一轮结果 / 重新算了一遍」）。现屏回答里的稳定标是
     * 那句确定性说明「与那份报告同一套算法；这一问没有调用模型」。断言一字未动，只换认的标。 */
    const hit = (xml.match(/答案取自本仓事实账本|与那份报告同一套算法|没有额外调用能力/) ?? [''])[0];
    if (hit && !answerTag) answerTag = hit;
    if (countFollowupEvidenceMarks(xml) > answerMarksBefore || evidenceBelowQuestionOf(xml, 'topstore')) break;
    /* 2026-11-22：答复已经落盘（会话里 13 秒后就有），但气泡在折叠线下方——轮询只取帧不跟，
     * 60 秒也读不到。每轮小步往下带一点。 */
    swipeUp(size, 0.2);
    await new Promise((r) => setTimeout(r, 400));
  }
  /* 收口后复取一帧：答复可能恰在最后一轮的 dump 与截图之间落屏（2026-12-03 L1 实测）。 */
  await new Promise((r) => setTimeout(r, 1200));
  const lateFrame = uiDump();
  if (lateFrame && (countFollowupEvidenceMarks(lateFrame) > answerMarksBefore || evidenceBelowQuestionOf(lateFrame, 'topstore'))) xml = lateFrame;
  const answerMarksAfter = countFollowupEvidenceMarks(xml);
  const arrival = judgeFollowupArrival({
    before: answerMarksBefore,
    after: answerMarksAfter,
    deterministicTag: answerTag,
    allowModel,
    evidenceBelowQuestion: evidenceBelowQuestionOf(xml, 'topstore'),
  });
  recordSeen('追问在界面上得到回答', arrival.ok, arrival.note,
    '回答没被采进树，而本轮出现过"屏在变、树不变"——采不到不等于没回答');
  const followupPurity = judgeFollowupPurity({ frame: xml, question: 'topstore', arrived: arrival.arrived });
  if (followupPurity.state === 'invalid') {
    if (followupPurity.cause === 'no-basis') {
      skipGroup('追问回答纯净度（问题气泡身份读不出）',
        ['追问回答不含过程性续写推理'], followupPurity.note, 'no-basis');
    } else {
      skipGroup('追问回答纯净度（没有可核对的新回答帧）',
        ['追问回答不含过程性续写推理'], followupPurity.note, 'not-run');
    }
  } else {
    record('追问回答不含过程性续写推理', followupPurity.ok, followupPurity.note);
  }
  /* 批 BZ：答案块（`ReportBody(fold = false)`）排在按钮与三枚标签**下方**，一屏装不下——
   * 旧写法直接在当前帧里找「沿用设定：…」，把"还没滑到"报成了"没写"（真机第四/六轮，
   * 同一张追问截图的底边正切在答案第一行上）。先把它滑进视口再判；没有回答帧时这一格
   * **没做过**，账记在 D-079 那一侧，不许在这里再记一次红（同一件事只欠一次账）。 */
  if (!arrival.arrived) {
    skipGroup('追问同源（没有新回答帧可核对）', ['追问答复与报告同一套事实算法'],
      '新回答标没出现（上游 D-079 已把成因说清），这一格没有可核对的新答案帧', 'not-run');
  } else if (!answerTag && allowModel) {
    skipGroup('追问同源（模型通道无事实账本声明）', ['追问答复与报告同一套事实算法'],
      '模型通道追问不声称事实账本同源；本格由规则腿（不带 --allow-model）取证', 'not-run');
  } else if (!answerTag) {
    skipGroup('追问同源（新答复没有确定性声明）', ['追问答复与报告同一套事实算法'],
      '新答复帧没有确定性同源声明，这一格没有可核对的声明', 'not-run');
  } else {
    const sameSource = judgeFollowupSameSource({ answerTag, frame: xml, previousCount: answerMarksBefore, currentCount: answerMarksAfter, arrived: arrival.arrived });
    recordSeen('追问答复与报告同一套事实算法', sameSource.ok,
      sameSource.note + (sameSource.ok ? '' : '；进程内确定性追问不重写三轴文案，按本次新答复自身的事实算法声明取证'));
  }
  shotRecord('追问截图留证', 'agent-followup');
}
/* 报告历史（P1-1）：这一轮成功后应自动归档一份，入口在「分析」页列表**顶部**
 * （批 UI-CHAT-1：随工作台从概览搬来；概览现在是只读仪表盘，没有这一格）。
 * 此刻界面停在这条记录的聊天里：先点顶栏「返回分析列表」回列表，再回顶找那一格；
 * 返回没点动时仍走下面的回顶 + 反向扫描兜底，不把"没回到列表"伪装成"没有这一格"。 */
const backToList = findNodes(xml, '返回分析列表', { exact: false })[0];
if (backToList) {
  adb(['shell', 'input', 'tap', String(backToList.x), String(backToList.y)], 30000);
  await new Promise((r) => setTimeout(r, 1400));
  xml = uiDump();
} else {
  /* 2026-11-22 模拟器轮：聊天顶栏没有可点的「返回分析列表」节点（只有返回图标）⇒ 按系统返回。
   * 只按一次不够时再确认"还在聊天"才补一次，避免回到列表后又把列表按退出。 */
  adb(['shell', 'input', 'keyevent', '4'], 30000);
  await new Promise((r) => setTimeout(r, 1400));
  xml = uiDump();
  if (xml.includes('继续追问') || xml.includes('接着这份报告问一句')) {
    adb(['shell', 'input', 'keyevent', '4'], 30000);
    await new Promise((r) => setTimeout(r, 1400));
    xml = uiDump();
  }
}
/* 返回可能落到「概览」（一级页）：那里没有报告历史入口 ⇒ 点底部「分析」回列表再找。
 * 2026-11-22 实测：从聊天按 BACK 落的是概览，不是数据集页。 */
if (!xml.includes('报告历史（')) {
  const navAnalysis = findNodes(xml, '分析', { exact: true }).filter((n) => n.y > size.h * 0.8)[0];
  if (navAnalysis) {
    adb(['shell', 'input', 'tap', String(navAnalysis.x), String(navAnalysis.y)], 30000);
    await new Promise((r) => setTimeout(r, 1400));
    xml = uiDump();
  }
}
let historyEntry = findNodes(xml, '报告历史（', { exact: false })[0];
/* 批 Y：找不到就**先回顶**再找。这一格排在整页最上面，而 D-061 修好之后视口停在报告卡上——
 * "没滚到"与"界面上没有"是两件事（M3-C-091），上一版把前者报成了后者（三条红同根）。 */
if (!historyEntry) {
  xml = await revealTop();
  historyEntry = findNodes(xml, '报告历史（', { exact: false })[0];
}
if (!historyEntry) {
  xml = await revealSweep('报告历史（', { exact: false, ratio: 0.3, maxSwipes: 24 });
  historyEntry = findNodes(xml, '报告历史（', { exact: false })[0];
}
recordSeen('分析成功后自动归档进报告历史', Boolean(historyEntry),
  historyEntry ? `入口「${(historyEntry.text || historyEntry.desc).slice(0, 40)}」在「分析」页列表顶部`
    : '已回顶（全屏幅度手势推不动）并往回扫过 24 步，仍没有「报告历史（」这一格');
let historyDialog = '';
let historyActions = [];
/* 批 AJ：「预览里有没有 Markdown」这一格有三种收场，只有第一种能谈红绿——
 *  ① 真点了预览 ⇒ 读到的那一帧算证据（读到=绿，读不到且树是活的=红，读不到但树冻了=未跑）；
 *  ② 弹窗开了却没有「预览」这颗按钮 / ③ 弹窗压根没开 ⇒ 这一格**没做过**，账在 D-083 那一侧。
 * 旧写法只有一个 `record` 两态，第十一轮（工具侧 dump 冻结）把①的"没读到"写成了产品缺陷。 */
let previewOpened = false;
let previewIdentity = { state: 'no-basis', ok: false, note: '没有可核对的预览帧' };
if (historyEntry) {
  adb(['shell', 'input', 'tap', String(historyEntry.x), String(historyEntry.y)], 30000);
  await new Promise((r) => setTimeout(r, 1200));
  xml = uiDump();
  historyDialog = (xml.match(/报告历史（\d+ 份）/) ?? [''])[0];
  historyActions = ['预览', '复制', '分享', '删除', '关闭']
    .filter((t) => findNodes(xml, t, { exact: true }).length > 0);
  const previewBtn = findNodes(xml, '预览', { exact: true })[0];
  if (previewBtn) {
    previewOpened = true;
    adb(['shell', 'input', 'tap', String(previewBtn.x), String(previewBtn.y)], 30000);
    await new Promise((r) => setTimeout(r, 900));
    xml = uiDump();
    /* 预览默认阅读版，原文经「原文」开关。归档只存正文：先从原文帧提取一段真实正文，
     * 再切回阅读版并滚动核对同一段，标题、列表与普通段落都适用。 */
    const rawBtn = findNodes(xml, '原文', { exact: true })[0];
    if (rawBtn) {
      adb(['shell', 'input', 'tap', String(rawBtn.x), String(rawBtn.y)], 30000);
      await new Promise((r) => setTimeout(r, 700));
      xml = uiDump();
    }
    const rawModeOpened = Boolean(rawBtn && findNodes(xml, '阅读版', { exact: true })[0]);
    const previewText = (frame) => String(frame ?? '')
      .replace(/&#10;/g, '\n').replace(/&#13;/g, '\r')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const previewNodeTexts = (frame) => parseFrameNodes(frame)
      .flatMap((n) => [n.text, n.desc])
      .filter(Boolean)
      .map(previewText);
    const rawTexts = previewNodeTexts(xml);
    const rawSnippet = markdownPreviewSnippet(rawTexts);
    const readingBtn = findNodes(xml, '阅读版', { exact: true })[0];
    if (readingBtn) {
      adb(['shell', 'input', 'tap', String(readingBtn.x), String(readingBtn.y)], 30000);
      await new Promise((r) => setTimeout(r, 700));
      xml = uiDump();
    }
    const readingSweep = rawSnippet !== ''
      ? await revealSweep(rawSnippet, { exact: false, ratio: 0.2, maxSwipes: 8 })
      : '';
    const readingTexts = previewNodeTexts(readingSweep);
    previewIdentity = judgeMarkdownPreview({ rawModeOpened, rawSnippet, readingTexts });
    // 收起预览，再关弹窗（弹窗不关，下面的 Tab 点击会落在遮罩上）。
    const collapsePreview = findNodes(xml, '收起', { exact: true })[0];
    if (collapsePreview) {
      adb(['shell', 'input', 'tap', String(collapsePreview.x), String(collapsePreview.y)], 30000);
      await new Promise((r) => setTimeout(r, 700));
      xml = uiDump();
    }
  }
  /* 批 CC（新格 `D-155`，D7 `T-UI-DESTRUCTIVE-1`，走查 B-2 / P0-②）：清空那颗按钮在**按下之前**
   * 就该把代价说出来（走查抓的是它与「关闭」并排同权重、确认框按下去才出现）。
   * 这一程只走到**确认句**为止：真机清库无常备许可 ⇒ 永远不许碰「确认清空」；读完确认句立刻点「取消」，
   * 再用取消之后的标题份数证明"取消真的没删东西"——安全结论由读数给，不由脚本注释宣称（**C-105** 同一族）。
   * 份数一律走 `countOf`：读不到交回 `null`，**不许**让 `Number('')` 把它折成 0（本仓第七次踩这一族）。 */
  const countOf = (s) => {
    const m = String(s ?? '').match(/(\d+)\s*份/);
    return m ? Number(m[1]) : null;
  };
  const clearBtn = findNodes(xml, anchorText('clear-history-button'), { exact: false })[0];
  const buttonCount = clearBtn ? countOf(clearBtn.text || clearBtn.desc) : null;
  let confirmText = '';
  let afterCancelCount = null;
  if (clearBtn) {
    adb(['shell', 'input', 'tap', String(clearBtn.x), String(clearBtn.y)], 30000);
    await new Promise((r) => setTimeout(r, 900));
    const confirmFrame = uiDump();
    confirmText = (String(confirmFrame).match(/(清空全部|报告历史已经是空的|这一格份数)[^"<]{0,140}/) ?? [''])[0];
    const cancelBtn = findNodes(confirmFrame, '取消', { exact: true })[0];
    if (cancelBtn) {
      adb(['shell', 'input', 'tap', String(cancelBtn.x), String(cancelBtn.y)], 30000);
      await new Promise((r) => setTimeout(r, 800));
      const backFrame = uiDump();
      afterCancelCount = countOf((String(backFrame).match(/报告历史（\d+ 份）/) ?? [''])[0]);
      xml = backFrame;
    }
  }
  const preview = judgeDestructivePreview({
    titleCount: countOf(historyDialog),
    buttonCount,
    confirmCount: countOf(confirmText),
    confirmHasLatest: /最近一份是 \d{2}-\d{2}/.test(confirmText) || confirmText.includes('最近一份的时刻没读到'),
    latestNote: /最近一份是 \d{2}-\d{2}/.test(confirmText)
      ? `最近一份的时刻在场（${(confirmText.match(/最近一份是 [^。]{0,16}/) ?? [''])[0].trim()}）`
      : (confirmText.includes('最近一份的时刻没读到') ? '界面明说"最近一份的时刻没读到"（没编一个时刻）' : ''),
    confirmSaysIrreversible: confirmText.includes('不可恢复') || confirmText.includes('不会删除任何东西'),
    afterCancelCount,
    prefsCount: history.known ? history.count : null,
    prefsScope: `本轮自动归档之前读的，${history.note}`,
  });
  if (preview.state === 'unreadable') {
    skipGroup('清空历史的代价预告（弹窗那几处份数没交出，这一条判不了）',
      ['清空历史在按下之前交出代价（份数三处一致、确认句带最近一份与不可恢复、取消后一份没少）'],
      `${preview.note} · 按钮命中 ${clearBtn ? '有' : '没有'} · 确认句 ${confirmText ? brief(confirmText, 60) : '没读到'}`, 'no-basis');
  } else {
    evidence('清空历史在按下之前交出代价（份数三处一致、确认句带最近一份与不可恢复、取消后一份没少）',
      judgePresence({
        found: preview.state === 'agree',
        /* 读到句子而三处对不上＝观察到的缺陷，冻结帧不能替它开脱（批 W-2 同一口径）；
         * 只有一行都没读到时才谈"这一轮没采到"。 */
        captureFailed: confirmText === '' && captureFailed(),
        note: `${preview.note} · 确认句原文「${brief(confirmText, 90)}」`,
        staleNote: '点开了清空确认也没读到那句代价预告，而本轮出现过屏在变、树不变——采不到不等于界面上没写',
      }),
      '清空历史在按下之前交出代价（本轮采集失效）');
  }
  /* 批 CE（新格 `D-157`，D7 `T-UI-ROW-DELETE-1`）：逐行「删除」原本一按就删，而同一屏「清空历史」要两下——
   * 同一张列表里删一条比删全部更容易，两处还都不说会没哪一份。现在对齐成同一套形状：第一下只武装那一行，
   * 读到点名那句之后点「取消」，再重采一次标题份数证明一份没少。
   * 真机侧同样**不真删**（清库无常备许可）：脚本永远不许走到「确认删除」，安全结论由那份数说出来。
   * 行身份取自**按下之前**那一帧的几何邻居（标题 + 保存时刻），确认句取自**之后**那一帧——
   * 两侧不同源，确认句才不至于自己核对自家措辞（**C-105**）；几何只用来配对身份，不做判定（EX-11 第 6 步）。 */
  const topOfNode = (n) => {
    const m = String(n?.bounds ?? '').match(/\[\d+,(\d+)\]\[\d+,\d+\]/);
    return m ? Number(m[1]) : null;
  };
  const rowDelHits = findNodes(xml, '删除', { exact: true });
  const rowDel = rowDelHits[0] ?? null;
  let rowTitle = '';
  let rowTime = '';
  if (rowDel) {
    const y = topOfNode(rowDel);
    const above = parseFrameNodes(xml)
      .filter((n) => n.text && topOfNode(n) !== null && y !== null && topOfNode(n) < y)
      .sort((a, b) => topOfNode(b) - topOfNode(a));
    const labelIdx = above.findIndex((n) => /\d{2}-\d{2} \d{2}:\d{2}/.test(n.text));
    if (labelIdx >= 0) {
      rowTime = (String(above[labelIdx].text).match(/\d{2}-\d{2} \d{2}:\d{2}/) ?? [''])[0];
      /* `above` 按 top **降序**（离按钮最近的在最前）⇒ 标题在 label 的**下一个**，不是上一个。
       * 第一版写成 `labelIdx - 1`（真机第十轮 `wr23-10-run.txt` 的 D-157 就是弱绿：
       * 确认句点名了「数据分析师 · 真机回归样本」，而这一格读到空标题、把点名核对静默跳过）。
       * 再远一个就是对话框标题，所以拿到的必须不是「报告历史（…」。 */
      const titleNode = above[labelIdx + 1];
      const titleText = titleNode ? String(titleNode.text ?? '').trim() : '';
      if (titleText && !/^报告历史（/.test(titleText)) rowTitle = titleText;
    }
  }
  const titleCountBefore = countOf((String(xml).match(/报告历史（\d+ 份）/) ?? [''])[0]);
  let rowConfirm = '';
  let afterRowCancelCount = null;
  if (rowDel) {
    adb(['shell', 'input', 'tap', String(rowDel.x), String(rowDel.y)], 30000);
    await new Promise((r) => setTimeout(r, 900));
    const rowFrame = uiDump();
    rowConfirm = (String(rowFrame).match(/确认删除[^"<]{0,220}/) ?? [''])[0];
    const rowCancelBtn = findNodes(rowFrame, '取消', { exact: true })[0];
    if (rowCancelBtn) {
      adb(['shell', 'input', 'tap', String(rowCancelBtn.x), String(rowCancelBtn.y)], 30000);
      await new Promise((r) => setTimeout(r, 800));
      const backRowFrame = uiDump();
      /* 取消之后那份数必须**重采一次**：拿武装前那个数顶替就是自己给自己作证（恒真的那种绿）。 */
      afterRowCancelCount = countOf((String(backRowFrame).match(/报告历史（\d+ 份）/) ?? [''])[0]);
      xml = backRowFrame;
    }
  }
  const rowPreview = judgeRowDeleteConfirm({
    titleCount: titleCountBefore,
    rowTitle,
    rowTime,
    confirmText: rowConfirm,
    afterCancelCount: afterRowCancelCount,
  });
  if (rowPreview.state === 'unreadable') {
    skipGroup('逐行删除的点名（那一行的身份或确认句没读到，这一条判不了）',
      ['报告历史逐行删除先点名再删（确认句带标题与保存时刻、取消之后一份没少）'],
      `${rowPreview.note} · 「删除」命中 ${rowDelHits.length} 颗 · 时刻「${rowTime || '没读到'}」`, 'no-basis');
  } else {
    evidence('报告历史逐行删除先点名再删（确认句带标题与保存时刻、取消之后一份没少）',
      judgePresence({
        found: rowPreview.state === 'agree',
        /* 读到句子而点名的那一行对不上＝观察到的缺陷，冻结帧不能替它开脱；只有一行都没读到时才谈"本轮没采到"。 */
        captureFailed: rowConfirm === '' && captureFailed(),
        note: `${rowPreview.note} · 确认句原文「${brief(rowConfirm, 90)}」`,
        staleNote: '点开了逐行删除也没读到那句点名，而本轮出现过屏在变、树不变——采不到不等于界面上没写',
      }),
      '报告历史逐行删除先点名再删（本轮采集失效）');
  }
  tapNode(xml, '关闭', { exact: true });
  await new Promise((r) => setTimeout(r, 800));
}
recordSeen('报告历史页能预览 / 复制 / 分享 / 删除 / 关闭', historyDialog !== '' && historyActions.length >= 4,
  historyDialog ? `${historyDialog} · 动作 ${historyActions.join(' / ')}`
    /* 归因不许替下一轮编根因：入口根本没找到时，这一步**没做过**，不能写成"入口在但点了没反应"
     * ——那是一句本轮没有证据支撑的断言（真机第二轮的 D-083 就是这么说的，而它自己上游那条
     * D-082 报的正是"找不到入口"）。 */
    : (historyEntry ? '历史页没打开（入口在、也点了，页没出来）' : '没有历史入口，这一步根本没做（不是"点了没反应"）'));
/* 批 AJ 第一条（真机第十一轮 2026-11-02 的假红）：这一格断言的是"点预览之后的那一帧里**有**
 * Markdown 原文标记"。"没读到"有两种成因——界面上真没画，与本轮的树冻住（屏在变、树不变）。
 * 两态的 `record` 只有后一种能翻身，于是把尺子的采样形状报成了产品缺陷（同一条屏的截图里
 * 预览正文是在的）。走三态：读到 ⇒ 绿；没读到 + 本轮采证失效 ⇒ 未跑（分母不缩）；
 * 没读到 + 树是活的 ⇒ 才是红。而"没有可点的预览按钮"是**这一步没做过**，账记在 D-083，
 * 不在这里再记一遍（同一件事只欠一次账，与 D-128/D-129 那一族同形）。 */
if (!previewOpened) {
  skipGroup('历史预览（没有可点的预览按钮，这一格没做过）',
    ['历史预览就是带走的那份 Markdown'],
    historyDialog ? '弹窗开了，可「预览」这颗按钮没被点着：没有可核对的预览帧'
      : '弹窗没开（上游 D-083 已给出这一格的成因），没有可核对的预览帧', 'not-run');
} else if (previewIdentity.state === 'no-basis') {
  skipGroup('历史预览内容核对（原文或阅读版没有可核对内容）',
    ['历史预览就是带走的那份 Markdown'], previewIdentity.note, 'no-basis');
} else {
  evidence('历史预览就是带走的那份 Markdown',
    judgePresence({
      found: previewIdentity.ok,
      captureFailed: captureFailed(),
      note: previewIdentity.note,
      staleNote: '点了预览之后这一帧没有回到同一段正文，而本轮出现过"屏在变、树不变"——采不到不等于界面上没有',
    }),
    '历史预览就是带走的那份 Markdown（本轮采集失效）');
}
/* 真机归档正文纯净度：预览只证明"展示层读了同一份"，这一格直接读盘上那份 Markdown，
 * 防模型在正文中段插入"用户可能在此处被截断…"之类续写推理后仍被预览判据放行。
 * S-1（2026-12-29）：归档在 files/reports/*.json；旧 APK 才读 prefs `report.history`。 */
const latestArchiveForPurity = readLatestArchivedReportRaw();
const archivedLatest = latestArchiveForPurity.raw !== null
  ? parseArchivedReportJson(latestArchiveForPurity.raw)
  : parseLatestArchivedReport(readAppFileViaRunAs('shared_prefs/datainsight.ui.xml') ?? '');
const archivedPurity = judgeArchivedReportPurity(archivedLatest);
if (archivedPurity.state === 'invalid') {
  skipGroup('最新归档正文纯净度（归档读不出，这一条判不了）',
    ['最新归档正文不含过程性续写推理'], archivedPurity.note, 'no-basis');
} else {
  record('最新归档正文不含过程性续写推理', archivedPurity.ok, archivedPurity.note);
}
// 回概览页留主界面截图（追问前已把键盘收起，这里不必再发 ESC）
await new Promise((r) => setTimeout(r, 800));
xml = uiDump();
tapNode(xml, '概览', { bottom: true });
await new Promise((r) => setTimeout(r, 1200));

// 收场：把回归导入的那份样本删掉，不在用户手机上留垃圾
const fixtureOwned = datasetId !== "" && Array.isArray(beforeIds) && !beforeIds.includes(datasetId);
if (fixtureOwned) {
  /* `confirmId` 那套三级风险确认住在**产品的删除**里（界面 → AppViewModel → 沙箱三件）。
   * 这一处以前打引擎的 `insight_delete_dataset`，2026-10-31 那次红出来的是"缺少必填参数：confirmId"
   * （D5-T-197 / D-085）——协议补上之后它仍然只删副本：CT-0a-D 之后清理回归样本走沙箱，
   * 漏删的后果不是判据难看，是**每跑一轮就在用户机上留一份样本**。 */
  const del = deleteSandboxDataset(datasetId);
  record('清理回归样本', del.ok, del.ok ? `已删除沙箱那一枚 ${datasetId}（${del.note}）` : `${datasetId} 没删干净：${del.note}`);
} else {
  /* 批 AJ：这一格的守卫是"本轮导入过样本"。没导入时它过去既不进账也不宣布——那是汇总里
   * "谁也没宣布、可它没跑"那一类记账缺陷（比判据红更严重：分母悄悄少一格）。 */
  skipGroup('回归样本清理（本轮没导入出编号）', ['清理回归样本'],
    datasetId
      ? `编号 ${datasetId} 在第 ⑦ 步的导入前快照里已在 ⇒ 不是本轮造的，删它就是删别人的数据（本轮零删除）`
      : 'datasetId 为空：导入那一步没走到、或本轮没有可比的那一侧 ⇒ 没有属于本轮的样本可删', 'not-run');
}

// [13] 界面在屏上 + 截图留证
console.log('\n[13/17] 界面在屏上 + 截图留证');
const resumed = adb(['shell', 'dumpsys', 'activity', 'activities'], 60000);
const onScreen = /mResumedActivity[^\n]*zcx\.datainsight/.test(resumed.out) ||
  /topResumedActivity[^\n]*zcx\.datainsight/.test(resumed.out);
record('主界面在前台', onScreen, onScreen ? 'MainActivity resumed' : '没找到 resumed 的 DataInsight 活动');
fs.mkdirSync(shotsDir, { recursive: true });
/* 这一张过去走的是本地 try/catch + 字节数，不进 `shotsLog`：于是 D-136 那把汇总尺子数的是
 * "另外 6 张"，主界面这张全屏黑也没人报。批 AC 把它并回同一个快门口径。 */
shotRecord('截图留证', 'home');

// [14] 界面走查：设置页（存储 / 模型服务 / 诊断包与图片留存 / 只读能力清单）
console.log('\n[14/17] 界面走查：设置页的存储、模型服务、诊断包导出与只读能力清单');
/** 把动作按钮滚进底部安全带之上再点（D5-T-061 同族）：2400 高的真机上，展开卡里的按钮常只露几像素，
 * 中心落进底部导航/手势区，直点会切到别的页（2026-11-30 真机轮 D-098/D-129 的实际形状）。
 * `labels` 是所有可接受的文案变体；命中后取可点祖先的坐标，不点文字子节点。 */
const actionXY = (node) => {
  const anc = node?.clickableAncestorXY;
  return anc && Number.isFinite(anc.y) ? { x: anc.x, y: anc.y } : { x: node?.x, y: node?.y };
};
/* 点前用最新帧重定位稳定引用；重定位失败才退回调用点原坐标，并把结果留在帧读数里。 */
const currentActionPoint = (ref, fallbackNode, where) => {
  const latest = uiDump();
  if (ref) {
    const relocated = relocateCurrent(ref, latest, where);
    if (relocated.state === 'relocated') return { xy: actionXY(relocated.node), frame: latest, state: relocated.state };
  }
  return { xy: actionXY(fallbackNode), frame: latest, state: 'fallback' };
};
const bringActionIntoBand = async (labels, { exact = true, maxSwipes = 10, ratio = 0.22 } = {}) => {
  const find = (frame) => labels.flatMap((t) => findNodes(frame, t, { exact }))[0] ?? null;
  let frame = uiDump();
  let node = find(frame);
  for (let i = 0; i < maxSwipes; i++) {
    if (node) {
      const p = actionXY(node);
      if (Number.isFinite(p.y) && p.y <= size.h - 300) {
        observeFrame(frame, `band:${labels[0]}`);
        return { frame, node, xy: p, ref: captureStableRef(node, parseFrameNodes(frame)) };
      }
    }
    swipeUp(size, ratio);
    await new Promise((r) => setTimeout(r, 700));
    const next = uiDump();
    if (!next) break;
    frame = next;
    node = find(frame);
  }
  observeFrame(frame, `band-end:${labels[0]}`);
  return { frame, node, xy: node ? actionXY(node) : null, ref: node ? captureStableRef(node, parseFrameNodes(frame)) : null };
};
await wakeGuard('第 ⑭ 步（设置页那一簇之前）');
xml = uiDump();
const toSettings = tapNode(xml, '设置', { bottom: true });
evidence('切到设置页',
  judgePresence({
    found: toSettings,
    captureFailed: captureFailed(),
    note: toSettings ? '点按底部导航「设置」' : '界面树里找不到「设置」',
    staleNote: '这一帧里没有底部导航「设置」，而本轮出现过屏在变、树不变——采不到不等于导航不在',
  }),
  '切到设置页（本轮采集失效）');
await new Promise((r) => setTimeout(r, 1500));
/* T-UI-1：设置页把三张"参考信息"卡（引擎 / 存储 / 诊断）默认收起，只留标题行加一句摘要；
 * 常看的诊断包动作、只读能力清单、模型通道仍摊开（批 BN 第二刀起「插件」卡已下架，名单跟着回正）。
 * 这两条判据盯的是收起这件事的两面——
 * **真收起了**（卡内实况不在树里）且**一点就回来**（收进二级不能变成摸不到，D5-T-082）。 */
xml = uiDump();
/* 批 BF（真机 UI 走查 **P0-① / 清单 B-3**，新格 **`D-151`**，D7 `T-UI-HITZONE-1`）：
 * 走查在设置页实测到——「引擎」那一行的可点框 `[104,458][1096,614]` 把「重启引擎」`[424,458][672,614]`
 * 与「刷新」`[685,458][1018,614]` **整框包住**（同一 y 带），于是一次"想展开"的落点 (600,536)
 * 挨的那一下其实是**重启引擎**（pid `13320 → 29414`，见走查报告 §0 那两处外溢）。
 * 产品侧把行的 `clickable` 摘掉之后（`ui/Components.kt` 的 `SectionCard`），这一格由**真帧**证它真的不叠了：
 * 只看代码不读屏就是两处权威（批 BA 记过那一形），而这一族的后果是**不可逆动作**，不配"应该没事"。
 * 去向按**这一格自己的观测**给（**D5-T-316 那一形不重犯**：判定层有 `state`，记账层就得有一一对应的出口，
 * 不许把"没读到"折成红、也不许折成绿）：`clean`=绿 / `nested`=红 / `no-actions` 与 `unreadable`＝按 `no-basis` 宣布未跑。 */
const storeExpand = findNodes(xml, '展开存储', { exact: true })[0];
const collapsed = !xml.includes('已用份数') && Boolean(storeExpand);
evidence('设置页的参考卡默认收起',
  judgePresence({
    found: collapsed,
    /* 批 AJ 第二条（真机第十一轮的假红）：这里原来是 `collapsed && captureFailed()`——
     * 采证失效只在"它自证收起"时才谈未跑，于是**红的那一支永远不许说"没采到"**。
     * 第十一轮冻住的那一帧既没有存储明细、也没有「展开存储」那颗按钮，两个"不在场"合成一句
     * 产品缺陷（"卡收起了，但界面上找不到展开入口"），而同屏的截图里卡是收着的、入口也在。
     * 这一格的绿与红都建立在"某样东西**不在**树里"上，采集失效时两种"不在"同样不可信：
     * 未跑既不会把没采到凑成绿，也不会凑成红（EX-11 第 6 步：采不到 ≠ 不存在，也 ≠ 已收起）。 */
    captureFailed: captureFailed(),
    note: xml.includes('已用份数') ? '存储实况仍整摊在页面上（收起没生效）'
      : storeExpand ? '「存储」只剩标题行 + 一句摘要，卡内明细不在树里' : '卡收起了，但界面上找不到展开入口',
    staleNote: '这一帧里既没有存储明细、也没有展开入口，而本轮出现过屏在变、树不变——两个"不在场"都采不到，既不能当"已收起"也不能当"没入口"',
  }),
  '设置页的参考卡默认收起（本轮采集失效）');
if (storeExpand) {
  adb(['shell', 'input', 'tap', String(storeExpand.x), String(storeExpand.y)], 30000);
  await new Promise((r) => setTimeout(r, 900));
  const storeOpenFrame = uiDump();
  evidence('点一下就把存储实况摊开',
    judgePresence({
      found: storeOpenFrame.includes('已用份数'),
      captureFailed: captureFailed(),
      note: storeOpenFrame.includes('已用份数') ? '展开后「已用份数」在树里' : '点了展开仍看不到存储明细',
      staleNote: '点了展开也没采到存储明细，而本轮出现过屏在变、树不变——这一帧不算证据',
    }),
    '点一下就把存储实况摊开（本轮采集失效）');
  /* 收回原状再往下走：下面几步要在同一页上找自证入口、诊断包动作与只读能力清单，
   * 多摊开一张卡就把它们推出视口了（判据不变，只是别自己给自己加行程）。 */
  const storeCollapse = findNodes(storeOpenFrame, '收起存储', { exact: true })[0];
  if (storeCollapse) {
    adb(['shell', 'input', 'tap', String(storeCollapse.x), String(storeCollapse.y)], 30000);
    await new Promise((r) => setTimeout(r, 700));
  }
} else {
  /* 批 AJ：上一格走未跑时，这一格**没有可点的按钮**——它过去既不进账也不宣布（第十一轮汇总里
   * 那句"有 4 条既没跑也没人宣布跳过"就有它一条）。谁也没宣布可它没跑，是记账缺陷，
   * 比判据红更严重：分母里它悄悄少了一格，读的人会把"少了 4 格"读成"只坏了 4 格"。 */
  skipGroup('存储实况展开（收起卡里没有可点的展开入口）',
    ['点一下就把存储实况摊开'],
    '界面上没找到「展开存储」这颗按钮：这一格没有可点的入口，成因已记在上一格（D-089）', 'not-run');
}
/* P6.3：模型配置已收进「模型与接入」二级页——设置页只有入口卡，
 * 页内「模型接入」卡才是配置面。判据仍是"可达 + 不再有动作效果核对"，只是多一跳。 */
const modelsEntryFrame = await reveal('打开模型与接入', { exact: true, maxSwipes: 12, ratio: 0.22 });
const modelsEntry = findNodes(modelsEntryFrame, '打开模型与接入', { exact: true })[0];
let modelsPageFrame = '';
if (modelsEntry) {
  adb(['shell', 'input', 'tap', String(modelsEntry.x), String(modelsEntry.y)], 30000);
  await new Promise((r) => setTimeout(r, 1500));
  modelsPageFrame = uiDump();
}
const modelServiceEntry = findNodes(modelsPageFrame, '模型接入', { exact: true })[0];
evidence('设置页「模型与接入」入口可达，页内「模型接入」卡在且不再展示动作效果核对',
  judgePresence({
    found: Boolean(modelServiceEntry),
    captureFailed: !modelServiceEntry && captureFailed(),
    note: modelServiceEntry
      ? '设置页入口「打开模型与接入」→ 二级页「模型接入」卡在屏上'
      : (modelsEntry ? '进了模型与接入页仍没看到「模型接入」卡' : '滑了 12 次仍没看到「打开模型与接入」入口'),
    staleNote: '没采到模型接入卡，而本轮出现过屏在变、树不变——采不到不等于卡不在',
  }),
  '设置页「模型与接入」入口可达，页内「模型接入」卡在且不再展示动作效果核对（本轮采集失效）');
if (modelsEntry) {
  /* 回到设置页：后面的诊断包与只读能力清单都在那一页上。 */
  adb(['shell', 'input', 'keyevent', '4'], 30000);
  await new Promise((r) => setTimeout(r, 1200));
  xml = uiDump();
}
/* 批 BN 第三、四刀（2026-11-06，D3-D-057 口径 2b）把这一页的**读数区**下架了：
 * 「运行诊断」的今日调用 / 审计那五行与「模型用量台账」那七行都不再上屏，对应两格台账
 * `D-091` / `D-122` 按**留号不引用**处置（条目留在台账、挂 `retired` 写原因，期望集不再数它们）。
 * 底层一字未动：引擎照旧写审计与用量台账，`/health` 照旧交出 `calls` / `audit` / `usage` /
 * `modelUsage`，报告抬头的「本轮模型：…」与同窗对账 `D-123` / `D-145` 仍是原判据在读——
 * 所以这里**删的是取证**（屏上没的东西没法按屏上判），不是放宽任何一条要求。
 * 留在这一页上、下面照常取证的是两个动作：导出诊断包（证据仪器）与清除识别原图（隐私控制）。 */

/* 「清除识别原图」与「导出诊断包」两个动作的取证从下面开始，位置未变。 */
/* 原图留存的**删除入口**（D3-D-056 第 5 条）：留存只为"同一张图重跑 / 换列重试"，
 * 所以除了 12 张 / 24 小时那把自动剪刀，必须有一个"我现在就清掉"的按钮摸得到。 */
const ocrClearFrame = await reveal('清除识别原图', { exact: false, maxSwipes: 8, ratio: 0.25 });
const ocrClear = findNodes(ocrClearFrame, '清除识别原图', { exact: false }).length > 0;
evidence('设置页给出「清除识别原图」入口',
  judgePresence({
    found: ocrClear,
    captureFailed: !ocrClear && captureFailed(),
    note: ocrClear
      ? `入口在屏上（读到「${(ocrClearFrame.match(/清除识别原图[^"]{0,12}/) ?? [''])[0]}」）`
      : '滑了 8 次没找到「清除识别原图」——只剩自动剪等于没有删除入口',
    staleNote: '滑了 8 次没把「清除识别原图」采进树，而本轮出现过屏在变、树不变——采不到不等于入口不在',
  }),
  '设置页给出「清除识别原图」入口（本轮采集失效）');
/* 导出按钮可能在卡片底部之外：滑进视野再点；半露时中心点会落到导航栏上，先让整颗进屏。 */
xml = await reveal('导出诊断包', { maxSwipes: 5 });
let exportNode = findNodes(xml, '导出诊断包', { exact: true })[0];
if (exportNode && exportNode.y > size.h - 300) {
  swipeUp(size, 0.2);
  await new Promise((r) => setTimeout(r, 900));
  xml = uiDump();
  exportNode = findNodes(xml, '导出诊断包', { exact: true })[0];
}
evidence('设置页给出「导出诊断包」按钮',
  judgePresence({
    found: Boolean(exportNode),
    captureFailed: captureFailed(),
    note: exportNode ? `按钮在屏上（y=${exportNode.y}）` : '滑了 5 次仍没看到导出按钮',
    staleNote: '滑了 5 次没把导出按钮采进树，而本轮出现过屏在变、树不变——采不到不等于按钮不在',
  }),
  '设置页给出「导出诊断包」按钮（本轮采集失效）');
const settingsHitZones = captureFailed() ? [] : [modelsEntryFrame, ocrClearFrame, xml]
  .map((frame) => judgeClickableNesting({ nodes: parseFrameNodes(frame), actionLabels: SETTINGS_ACTION_LABELS }));
const observedHitZones = settingsHitZones.filter((z) => z.state === 'clean' || z.state === 'nested');
const nestedPairs = observedHitZones.flatMap((z) => z.pairs);
const foundLabels = new Set(observedHitZones.flatMap((z) => z.foundLabels));
const missingLabels = SETTINGS_ACTION_LABELS.filter((label) => !foundLabels.has(label));
const hitZone = settingsHitZones.length === 0
  ? { state: 'unreadable', note: '本轮出现过界面帧采集失效：D-151 的三帧不作为可点区证据' }
  : observedHitZones.length === 0
    ? settingsHitZones[0]
    : nestedPairs.length
      ? {
        ok: false, state: 'nested', pairs: nestedPairs,
        note: `设置页 ${settingsHitZones.length} 帧逐帧核对当前动作按钮：被可点祖先整框包住 ${nestedPairs.length} 处（${nestedPairs.map((p) => p.action).join('、')}）`,
      }
      : missingLabels.length
        ? { ok: false, state: 'no-actions', pairs: [], note: `设置页三帧只覆盖 ${foundLabels.size}/${SETTINGS_ACTION_LABELS.length} 颗当前动作按钮，缺 ${missingLabels.join('、')}：这一格不构成完整证据` }
        : {
          ok: true, state: 'clean', pairs: [],
          note: `设置页 ${settingsHitZones.length} 帧逐帧核对当前动作按钮：${foundLabels.size}/${SETTINGS_ACTION_LABELS.length} 颗全部读到，且没有可点祖先整框包住`,
        };
if (hitZone.state === 'clean' || hitZone.state === 'nested') {
  record('设置页动作按钮的可点框不被别的可点框整框包住', hitZone.state === 'clean', hitZone.note);
} else {
  skipGroup('动作按钮的可点框没读到（这一屏不构成证据）',
    ['设置页动作按钮的可点框不被别的可点框整框包住'], hitZone.note, 'no-basis');
}
/* 清场用：记下导出前已有的包，跑完只删**这次新增的**——不去动用户自己导出的东西。 */
const listExports = () => {
  const r = adb(['shell', 'run-as', PACKAGE, 'ls', 'files/export'], 30000);
  if (r.code !== 0) {
    const parent = adb(['shell', `run-as ${PACKAGE} sh -c 'ls files 2>/dev/null'`], 30000);
    const absent = parent.code === 0
      && !String(parent.out).split(/\r?\n/).map((s) => s.trim()).includes('export');
    if (absent) return { safe: true, names: [], bundles: [], note: 'files/export 不存在（按空基线结）' };
    return { safe: false, names: [], bundles: [], note: `files/export 读不回（exit=${r.code}）` };
  }
  const names = String(r.out).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const bundles = names.filter((n) => /^DataInsight-diagnostics-.*\.zip$/.test(n));
  return { safe: true, names, bundles, note: `${names.length} 个文件 / ${bundles.length} 个诊断包` };
};
const canExportDiagnostics = () => {
  if (!exportsBaseline || !exportsBaseline.safe) return { ok: false, note: '轮前导出基线读不回：不能安全区分用户既有包与本轮新增包' };
  const now = listExports();
  if (!now.safe) return { ok: false, note: `导出前清单读不回：${now.note}` };
  if (now.bundles.length >= EXPORT_MAX) return { ok: false, note: `已有 ${now.bundles.length} 个诊断包，达到上限 ${EXPORT_MAX}：再导出会淘汰轮前包，本轮不导出` };
  return { ok: true, note: `现有 ${now.bundles.length}/${EXPORT_MAX} 个诊断包，导出不会触发淘汰` };
};
function registerCreatedExport(name) {
  const value = String(name ?? '').trim();
  if (!value || !exportsBaseline?.safe || exportsBaseline.names.includes(value)) return false;
  const now = listExports();
  if (!now.safe || !now.bundles.includes(value)) return false;
  createdExportNames.add(value);
  return true;
}
function cleanupExports() {
  if (!exportsBaseline) return null;
  if (!exportsBaseline.safe) return { ok: false, state: 'gap', note: `轮前导出基线读不回：${exportsBaseline.note}，不删任何文件` };
  const after = listExports();
  if (!after.safe) return { ok: false, state: 'gap', note: `收场读不回 files/export：${after.note}，不把读不出当没有新增包` };
  const missingBaseline = exportsBaseline.names.filter((n) => !after.names.includes(n));
  if (missingBaseline.length) return { ok: false, state: 'invalid', note: `轮前既有文件缺失：${missingBaseline.join('、')}（可能被保留策略淘汰）` };
  const unowned = after.bundles.filter((n) => !exportsBaseline.bundles.includes(n) && !createdExportNames.has(n));
  if (unowned.length) return { ok: false, state: 'invalid', note: `发现本轮未登记的新诊断包：${unowned.join('、')}，不按目录差集误删` };
  const created = [...createdExportNames].filter((n) => !exportsBaseline.names.includes(n));
  const removed = created.filter((n) => after.bundles.includes(n)
    && adb(['shell', 'run-as', PACKAGE, 'rm', '-f', `files/export/${n}`], 30000).code === 0);
  const recheck = listExports();
  if (!recheck.safe) return { ok: false, state: 'gap', note: `删后读不回 files/export：${recheck.note}` };
  const left = recheck.bundles.filter((n) => created.includes(n));
  const ok = left.length === 0 && removed.length === created.length;
  return { ok, state: ok ? 'clean' : 'invalid', note: `轮前 ${exportsBaseline.bundles.length} 个诊断包 · 本轮新增 ${created.length} 个 · 删掉 ${removed.length} 个 · 删后重读还剩 ${left.length} 个` };
}
exportsBaseline = listExports();
let receipt = false;
let createdBundle = '';
/* 批 AJ 第三、四条（真机第十一轮 2026-11-02 的同一簇假红）：导出按钮那一格走未跑时，这两格
 * **没有可点的按钮**——可 D-093 把"那 30s 一次都没等过"写成了"等 30s 没有新诊断包"（替没做过的
 * 步骤编了一个失败原因），D-094/D-095 跟着一起红。上游那一格的账已经记过，这里只许宣布"没跑"，
 * 不许再记一遍缺陷（与 D-128→D-129 那一族同形：入口没找到时不重复开罚单）。 */
const exportAdmission = canExportDiagnostics();
if (!exportNode || !exportAdmission.ok) {
  skipGroup('导出回执与三行（导出按钮没滑进屏，没有可点的按钮）',
    ['导出回执写明「已先脱敏后落盘」', '回执给出包名/体积/条目'],
    !exportNode
      ? '上一格「设置页给出「导出诊断包」按钮」已经给出这一簇的成因：没有按钮可点 ⇒ 没有包、没有回执、也没有可核对的三行'
      : exportAdmission.note, 'not-run');
} else {
  adb(['shell', 'input', 'tap', String(exportNode.x), String(exportNode.y)], 30000);
  /* 引擎要读审计尾巴 / logcat 再打包，实测几秒。**等待条件是"包已落盘"**——
   * 回执在卡片下方，包刚生成时它可能还在屏幕外，按文本轮询会把成功读成失败。 */
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const now = listExports();
    if (!now.safe) continue;
    const created = now.bundles.filter((n) => !exportsBaseline.bundles.includes(n));
    if (created.length) {
      createdBundle = created[created.length - 1];
      break;
    }
  }
  if (createdBundle) {
    await new Promise((r) => setTimeout(r, 800));
    xml = await reveal('已先脱敏后落盘', { exact: false, maxSwipes: 4 });
    receipt = xml.includes('已先脱敏后落盘');
    const receiptName = (xml.match(/DataInsight-diagnostics-[\d-]+\.[\d]+\.zip/) ?? [''])[0].trim();
    if (receiptName) registerCreatedExport(receiptName);
  }
  const diagError = (xml.match(/诊断包导出失败[^"]{0,60}/) ?? [''])[0];
  /* 这条的红现在只剩两种成因，且各有各的正面证据：包落盘了却没有回执（树是活的），
   * 或点了导出、`files/export` 30s 内没新增（读的是磁盘清单，与树冻没冻无关）。
   * "采不到"那一支折成未跑，不再冒充前两种。 */
  evidence('导出回执写明「已先脱敏后落盘」',
    judgePresence({
      found: receipt,
      captureFailed: captureFailed(),
      note: receipt ? (xml.match(/已先脱敏后落盘[^"]{0,30}/) ?? [''])[0]
        : createdBundle ? `包已生成（${createdBundle}），但界面上没找到脱敏回执`
          : (diagError || '点了导出、等 30s，files/export 没有新增包'),
      staleNote: '这一帧里没有脱敏回执，而本轮出现过"屏在变、树不变"——采不到不等于回执没写',
    }),
    '导出回执写明「已先脱敏后落盘」（本轮采集失效）');
  /* 回执是「包名 / 体积 / 条目 / 脱敏」竖排：reveal 把「脱敏」滚进视野时，
   * 最上面的「包名」标签可能刚出视口（2026-10-27 真机实测：同一份回执上一轮可见、
   * 这一轮滚多了一行就判红）。判据要的是"回执给出了这三件事"，
   * 不是"它们必须挤在同一帧"——回滑一点逐帧并覆盖（D5-T-061 同一口径，EX-11 第 6 步）。 */
  const RECEIPT_LABELS = ['包名', '体积', '条目'];
  const receiptCover = receipt
    ? await coverReveal(RECEIPT_LABELS, { maxSwipes: 4, ratio: 0.25, from: xml, dir: 'down' })
    : { observed: [], frames: 0 };
  /* 通过条件一字未动：仍然是"有回执，且这三行都露过面"。改的是取证方式（EX-11 第 6 步）——
   * 不再把两帧字符串拼成一串来用，而是往回滑着逐帧并覆盖；
   * 缺项时也分得清"回执没写全"（红）与"这一轮没采到"（按未跑入账）。 */
  const receiptItem = receipt
    ? coverList({ required: RECEIPT_LABELS, observed: receiptCover.observed, captureFailed: captureFailed(), frames: receiptCover.frames })
    : judgePresence({
      found: false,
      captureFailed: captureFailed(),
      note: '没有回执可核对（包就没生成）',
      staleNote: '包没生成、这一轮也采不到树：回执三行没观察到',
    });
  evidence('回执给出包名/体积/条目', receiptItem, '回执给出包名/体积/条目（本轮采集失效）');
}
/* 真机这份诊断包的**内容**核对（D5-T-070）。闸门用的塞的是假 cookie，而真机上会话文件里
 * 躺的是引擎从站点读回来的真 cookie——`_islogin=true` 曾被当成一枚凭据，于是包里每一个
 * `true` 都被打成 `***`，四份 JSON 全废，可回执照样写"已先脱敏后落盘"、条目数也对。
 * 也就是说"回执好看"证明不了"包还能用"。把包拉回宿主、逐份解析，才量得到这一层。 */
let bundleBytes = Buffer.alloc(0);
let bundlePullError = '';
if (createdBundle) {
  try {
    /* 必须 exec-out：`shell` 会把 LF 翻成 CRLF，拉回来的 zip 直接坏掉（D5-T-066）。 */
    bundleBytes = execFileSync(ADB, ['-s', serial, 'exec-out', 'run-as', PACKAGE, 'cat', `files/export/${createdBundle}`], {
      timeout: 120000,
      maxBuffer: 32 * 1024 * 1024,
    });
  } catch (e) {
    bundlePullError = String(e?.stderr ?? e?.message ?? e).split(/\r?\n/)[0].slice(0, 120);
    guardFromError(e);
  }
}
/* 批 AJ 第五条（真机第十一轮）：这一格量的是**包的内容**，而它过去把三种"没有内容可量"统一记成
 * 产品缺陷——"exec-out 没拉回任何字节（包不在或 run-as 读不到）"这一句里，"包不在"有两种：
 * 这一轮压根没点导出（按钮没滑进屏），与点了导出但 30s 没落盘；两种都是**这一步没做过**，
 * 红已记在 D-092/D-093 那一侧。"run-as 读不到"则是**我们没读到**：既不能说包是坏的，
 * 也不能说它是好的 ⇒ 按未跑入账并带上报错原文。只有字节真拉回来了，这一格才有资格谈红绿。
 * 两种"没得量"合用**一个**宣布点（名单只挂一次）：分成两处写，静态那把尺子就数不出漏了哪一处
 * ——它认的是"这一格有没有人说过"，说两遍与说一遍等价，漏一遍却查不出来。 */
if (!createdBundle || bundleBytes.length === 0) {
  /* 组名写死成字面量，"是哪一种没得量"放在第三参数里说：台账与"跳过要宣布"那把尺子都是按
   * `skipGroup('字面组名', 名单, 为什么)` 这个形状抠名单的，组名里塞三元表达式 = 名单没人认得出，
   * 这一格就重新变成"没人宣布的欠账"（假红之外另一种骗法）。 */
  skipGroup('诊断包内容核对（没有可核对的包，或包读不回字节）',
    ['真机诊断包内每份 JSON 仍可解析且标注已脱敏'],
    createdBundle
      ? `包在清单里、exec-out 却没读回字节：run-as cat ${createdBundle} ${bundlePullError ? `报错：${bundlePullError}` : '拉回 0 字节'}——这是我们这一侧读不到，不是产品说"包坏了"`
      : exportNode
        ? '点了导出、files/export 30s 内没有新增包：这一格没有可核对的对象，账已记在「导出回执写明『已先脱敏后落盘』」那一格'
        : '导出按钮没滑进屏：这一格没有可核对的对象，成因记在「设置页给出『导出诊断包』按钮」那一格',
      createdBundle ? 'no-basis' : 'not-run');
} else {
  /* 2026-11-13 真机轮把这格的口径重定了两次，两次都因为"读数量的是我自己"：
   * ① 原来写死"文档数 === 5"——引擎那一路的清单本来就该由 `manifest.entries` 说，写死就是把某一刻的真值当现值；
   * ② 更糟的是本地头走法在**被截短的缓冲**上照样解得出前几条（真机 `exec-out run-as cat` 实测：
   *    回执那枚包 35093 字节、拉回 9351），于是"我们这一侧没读全"被记成"包里少了一份"⇒ **产品假红**。
   * 现在：先要中央目录齐（不齐 ⇒ `no-basis` 宣布未跑，不判红），齐了再按清单点货。 */
  const bundleZip = readZipCentral(bundleBytes);
  if (!bundleZip.ok) {
    skipGroup('诊断包内容核对（拉回的字节不是完整包）',
      ['真机诊断包内每份 JSON 仍可解析且标注已脱敏'],
      `${bundleBytes.length} 字节拉回但${bundleZip.reason}——非 root 真机上 exec-out 读大二进制会截短，`
        + '这是这一侧没读全，不能读成"包里缺件"（回执那一格仍然单独判产品有没有落盘）',
      'no-basis');
  } else {
    const entries = bundleZip.entries;
    const bundleDocs = entries.filter((e) => /\.(json|jsonl)$/.test(e.name));
    const bundleManifest = entries.find((e) => e.name === 'manifest.json');
    let manifestObj = null;
    try {
      manifestObj = JSON.parse(bundleManifest.data.toString('utf8'));
    } catch {
      manifestObj = null;
    }
    const bundleBroken = bundleDocs.filter((e) => !parsable(e.name, e.data.toString('utf8')));
    /* 两任生成器的清单不一样：本机那份（`DiagnosticsLocal`）有 `entries` + `missing`，
     * 引擎那份（`stepx/lib/diagnostics.js`）**没有** `entries`（现读键只有 format/generator/redaction/payload/process/notes）。
     * 所以"该有几份文档"没有跨两路的权威出处——原来那个 `=== 5` 是把引擎那一路某一刻的真值当成了产品承诺。
     * 这一格只判它标题里承诺的事：**每份都在、每份都解得开、并且标注过脱敏**；
     * 清单真写了 `entries` 时才额外点一次货（缺件就是真红）。 */
    const declared = Array.isArray(manifestObj?.entries)
      ? manifestObj.entries.filter((n) => /\.(json|jsonl)$/.test(n)) : [];
    const absent = declared.filter((n) => !entries.some((e) => e.name === n));
    record('真机诊断包内每份 JSON 仍可解析且标注已脱敏',
      entries.length > 0 && bundleDocs.length >= 1 && bundleBroken.length === 0
        && manifestObj?.redacted === true && absent.length === 0,
      `中央目录 ${entries.length} 条逐条解出（${bundleZip.reason}）· 其中文档 ${bundleDocs.length} 份`
        + `（${bundleDocs.map((e) => e.name).join('、')}）· 解不开 ${bundleBroken.length}`
        + ` · manifest.redacted=${manifestObj ? manifestObj.redacted : '清单读不出'}`
        + ` · 清单点名 ${declared.length} 份、缺 ${absent.length ? absent.join('、') : '无'}`
        + ` · 拉回 ${bundleBytes.length} 字节（份数不再写死 5：两路生成器的清单本来就不同）`);
  }
}
shotRecord('设置页截图留证', 'settings');
/* 批 CH（**D3-D-057** 减法第一刀）：权限体检整卡下架 ⇒ 台账 `D-097` 同步作废，这一页不再有它的取证段。
 * 留这一行是给下一轮读驱动的人一个落点：这一段的消失是**有记录的减法**，不是被谁顺手删掉。 */
/* 批 BN 第五刀（新格 **`D-154`**，D7 `T-SCOPE-1` 第一包最后一项，口径 **D3-D-057 口径 2b** 的可观测性那一格）：
 * 设置页那张**只读**本机能力清单。卡默认收起 ⇒ 先要看得见"展开本机能力清单（只读）"这颗开关（标题权威在 InProcessCatalog.title，2026-11-14 现读）
 * （`Components.kt:159` 那句 `contentDescription = "展开$title"` 是它的唯一出处），点开之后才谈得上读里面。
 * 判的三件事：这一张在、它说自己只读、里面是引擎目录现出的分组行（两段实词都取自锚点表，
 * 分组行认「这一组」那一段——条数是数字，不写死进锚点）。
 * **"卡里不许有动作件"不在这里判**：那一维由 `ci-probe` 的静态锁 `readonly-manifest` 判源码——
 * 设备帧分不清"这屏没按钮"与"这一帧没采到按钮"，而源码里有没有 `onClick` 是确定的（两格各管一维，
 * 与 D-152 / D-153 同一分法，不互相冒领）。 */
const manifestLabel = '展开本机能力清单（只读）'
xml = await reveal(manifestLabel, { maxSwipes: 6, ratio: 0.25 });
/* 2026-12-02 AVD 轮 14：`reveal` 可能停在开关、计数行在视口外（同一枚包轮 13 绿、轮 14 红）。
 * 有界寻数：最多 3 次小步上滑，把收起态的「共 N 条声明」带进帧；读完由下面的 findNodes 重定位开关。 */
for (let countTries = 0; countTries < 3 && !xml.match(/共 (\d+) 条声明/); countTries++) {
  swipeUp(size, 0.25);
  await new Promise((r) => setTimeout(r, 700));
  xml = uiDump();
}
/* 条数那一行只在**收起态**读得到：展开后 SectionCard 把 collapsedHint 换成正文，这行就没了。
 * 2026-11-18 现读：收起帧「共 5 条声明 · 落位与风险级这一路不声明」，展开后同一句消失。
 * 旧写法把「这一组」写进 required——那是旧目录的分组标题，现屏上已不存在（D-154 每轮停在 2/3）。 */
const manifestCountM = xml.match(/共 (\d+) 条声明/)
const manifestCountLine = manifestCountM ? `共 ${manifestCountM[1]} 条声明` : ''
const manifestRequired = [...anchorChunks('readonly-ability-manifest'), ...(manifestCountLine ? [manifestCountLine] : [])]
const manifestToggle = findNodes(xml, manifestLabel, { exact: true })[0];
if (!manifestToggle) {
  /* 开关没滑进屏 ⇒ 这一格没有可点的对象：按未跑入账，成因就在上一句，不折成红也不折成绿。 */
  skipGroup('只读本机能力清单没滑进屏',
    ['设置页给出只读本机能力清单（标题、只读声明与分组条数都在场）'],
    `滑了 6 次没找到「${manifestLabel}」这颗开关，这一格没有可点的入口`, 'not-run');
} else {
  adb(['shell', 'input', 'tap', String(manifestToggle.x), String(manifestToggle.y)], 30000);
  await new Promise((r) => setTimeout(r, 900));
  /* 从**收起帧**起扫：条数那一行只在收起态存在（展开后消失），后续帧补标题与只读声明。 */
  const manifestCover = await coverReveal(manifestRequired, { maxSwipes: 6, ratio: 0.25, from: xml });
  evidence('设置页给出只读本机能力清单（标题、只读声明与分组条数都在场）',
    manifestCountLine
      ? coverList({ required: manifestRequired, observed: manifestCover.observed, captureFailed: captureFailed(), frames: manifestCover.frames })
      : { fromFrame: true, ok: false, state: 'failed', note: '收起帧没读到「共 N 条声明」这一行：分组条数不在场' },
    '设置页给出只读本机能力清单（本轮采集失效）');
  /* 收回原状再往下走：这张卡摊开是三十行，会把后面的模型后端那一簇一起推出视口
   * （同族：上面「收起存储」那一手，与"修好一条判据会搬游走标"那一课）。 */
  const manifestCollapse = findNodes(uiDump(), '收起本机能力清单（只读）', { exact: true })[0];
  if (manifestCollapse) {
    adb(['shell', 'input', 'tap', String(manifestCollapse.x), String(manifestCollapse.y)], 30000);
    await new Promise((r) => setTimeout(r, 700));
  }
}

/* 批 CI（**D3-D-057** 减法第二刀）：设置页「诊断」卡整卡下架 ⇒ 台账 `D-156` 同步作废，
 * 「最近一次执行」那一行的取证段与展开/收起两步一起退休（RunHistoryWording 与其 JVM 单测同批删）。 */

/* 模型后端页（D3-D-041）：设置页的入口要真能把人送到那一页，且页面上说的是实况。
 * "实况"包括登录态本身：这台手机 2026-10-27 走过一次真短信登录，所以那一页现在
 *  应该显示「已登录」那一支——判据的期望值因此从**本机权威**取（批 CT-1-f 前是引擎 `/studio/status`），
 * 不写死"没登录"（写死就把正确行为判成缺陷，D5-T-072）。批 CT-1-f 之后实况取本机权威。 */
/* 「模型后端」卡在诊断包动作卡**上方**，而上面几步已经把视口停在页面底部。
 * 旧写法往页顶回滑，却只判"文本『模型后端』出现了没"——标题一进视口就停手，
 * 按钮还在下面一帧里，findNodes 于是拿不到节点 ⇒ 判据红（2026-10-27 真机实抓；
 * 模拟器同一段代码同帧装得下，78/78 全绿，所以这条红只在真机露出来——D5-T-061 同族）。
 * 改的是取帧策略：**滑到按钮本身进屏**为止；判据文本与断言强度一字未动。 */
/* 批 CT-1-f：那颗键的文案随本机供给改口（ModelChannelRows.localButtonLabel 现读四支），
 * 「打开模型后端（引擎未就绪）」已不存在——留着它会让查找名单里有一个屏上永远没有的词。 */
/* 🔴 2026-11-18 现读补：那颗键生在「模型通道」卡**内部**，卡默认收起（expandedByDefault=false），
 * 只回滑永远读不到（实测 8×0.3 屏仍为空）。用户的手指路径是先点卡标题展开、再点那颗键。
 * 下面按这条路径走：回顶 → 小步向下把卡带到屏内 → 点「展开模型通道」→ 再把键滚进屏。
 * 判据一字未动（仍是"设置页点得到模型后端入口"）。 */
/* P6.3：设置页只剩一个「模型与接入」入口；Studio 登录在同页的 Step Studio 签页。 */
const STUDIO_LABELS = ['打开模型与接入'];
const reachModelsEntry = async () => {
  const frame = await reveal(STUDIO_LABELS[0], { exact: true, maxSwipes: 12, ratio: 0.22 });
  let node = findNodes(frame, STUDIO_LABELS[0], { exact: true })[0];
  if (node && actionXY(node).y > size.h - 350) {
    swipeUp(size, 0.25);
    await new Promise((r) => setTimeout(r, 900));
    const next = uiDump();
    node = findNodes(next, STUDIO_LABELS[0], { exact: true })[0];
    return { frame: next, node };
  }
  return { frame, node };
};
let studioFrame = await revealTop();
let studioEntry = findNodes(studioFrame, STUDIO_LABELS[0], { exact: true })[0];
if (!studioEntry) {
  const reached = await reachModelsEntry();
  studioFrame = reached.frame;
  studioEntry = reached.node;
}
let studioRef = studioEntry ? captureStableRef(studioEntry, parseFrameNodes(studioFrame)) : null;
xml = studioFrame;
evidence('设置页给出「模型与接入」入口',
  judgePresence({
    found: Boolean(studioEntry),
    captureFailed: captureFailed(),
    note: studioEntry ? '「模型接入」卡内展开 Studio 后读到登录/管理入口' : '回顶后逐屏找模型接入卡，仍没把 Studio 入口滑进屏',
    staleNote: '模型接入卡内仍没把 Studio 入口采进树，而本轮出现过屏在变、树不变——采不到不等于入口不在',
  }),
  '设置页给出「模型与接入」入口（本轮采集失效）');
if (!studioEntry) {
  skipGroup('模型后端页动线（可达 / 登录态与实况一致 / 口径与边界 / 截图 / 返回）',
    ['模型后端页可达且按本机实况渲染登录分支', '登录态标注与本机实况一致', '模型后端页截图留证',
      '模型后端页的口径与边界可读', '从模型后端页返回设置页'],
    '设置页入口没滑到，那一页无处可进', 'not-run');
}
let onStudio = false;
if (studioEntry) {
  const studioPoint = currentActionPoint(studioRef, studioEntry, 'studio-before-tap');
  xml = studioPoint.frame;
  const p = studioPoint.xy;
  console.log(`  · [stale-ref] 模型后端=${studioPoint.state}`);
  adb(['shell', 'input', 'tap', String(p.x), String(p.y)], 30000);
  await new Promise((r) => setTimeout(r, 2200));
  xml = uiDump();
  /* 设置页卡片较长时按钮可能只露半颗，首击会落在底栏上：回到顶部重新滚进可点带再点一次。 */
  if (!findNodes(xml, 'Step Studio', { exact: true })[0] && !xml.includes('配置 API 服务商')) {
    console.log('  · [重试] 入口首击后仍在设置页：回顶重新滚入可点带再点一次');
    await revealTop();
    const again = await reachModelsEntry();
    if (again.node) {
      const xy = actionXY(again.node);
      adb(['shell', 'input', 'tap', String(xy.x), String(xy.y)], 30000);
      await new Promise((r) => setTimeout(r, 2000));
    }
    xml = uiDump();
  }
  /* P6.3：统一页默认落在「接入」签页；切到「Step Studio」签页看登录与开关。 */
  const studioTab = findNodes(xml, 'Step Studio', { exact: true })[0];
  if (studioTab) {
    adb(['shell', 'input', 'tap', String(studioTab.x), String(studioTab.y)], 30000);
    await new Promise((r) => setTimeout(r, 1200));
    xml = uiDump();
  }
  /* 实况要等一等：状态卡是进页后现读本机登录件才填上的，两秒多可能还在
   * 「读取中」。判据不许把"还没读到"当成"界面标错了"——轮询到状态卡落定为止。 */
  for (let i = 0; i < 6 && !(xml.includes('已登录') || xml.includes('未登录')); i++) {
    await new Promise((r) => setTimeout(r, 900));
    xml = uiDump();
  }
  /* 登录分支的期望值取**本机实况**，不取"这台手机大概没登录"。
   * 旧的两条判据写死了 `短信验证码 / 粘贴登录态 / 未登录` 三个串——2026-10-27 这台真机
   * 已经走过一次真短信登录（`files/studio/session.json` 的 `source:sms` + `verifiedStudio:true`），
   * 页面按实况收起两张登录卡、换成「已登录」摘要，那是**正确**行为，于是同页五条里
   * 红两条、绿三条，自相矛盾（D5-T-072）。改成两态都判：界面上那一支必须是
   * 引擎那一态对应的那一支，对不上才算红——覆盖严格比原来大（未登录分支仍由模拟器取证，
   * 已登录分支第一次上机）。 */
  /* 批 CT-1-f 换源：实况取**本机权威**（files/studio/config.json + session.json），不再问引擎。 */
  const studioLive = readLocalStudioAuthority();
  const live = studioLive.ok === true ? studioLive.result ?? null : null;
  const localLoggedIn = Boolean(live && live.ready === true);
  const pageIdentity = xml.includes('模型与接入') && xml.includes('Step Studio');
  const signedOutBranch = xml.includes('登录 Step Studio') && !xml.includes('退出登录');
  const signedInBranch = xml.includes('已登录') && xml.includes('退出登录');
  onStudio = pageIdentity && (localLoggedIn ? signedInBranch : signedOutBranch);
  /* 这一格有两个来源：界面帧（页到没到、渲染的是哪一支）与**本机实况**（studio 配置与会话）。
   * 实况没答上来时是"没有可比的那一侧"——按 `no-basis` 宣布未跑，与下面 `D-100` 同一口径
   * （旧写法把"没基准"混在产品红里，判据说的事比它知道的多）。
   * 有实况时这一格本质是**界面帧上的形状** ⇒ 走 `recordSeen`（批 AS 第二跳照出的五条之一：
   * 两态写法会把"这一帧没采到"说成"页面坏了"）。 */
  if (live === null) {
    skipGroup('模型后端页可达（本机没给实况，按哪一支渲染无从判）',
      ['模型后端页可达且按本机实况渲染登录分支'],
      `本机权威这一轮没读上来（${String(studioLive.error ?? '未知').slice(0, 60)}）：没有基准就不判界面，这一格没做过`, 'no-basis')
  } else {
    recordSeen('模型后端页可达且按本机实况渲染登录分支', onStudio,
      !pageIdentity ? '点了入口，但没看到「模型与接入 / Step Studio」页（标题与签页不在屏上）'
        : localLoggedIn ? `实况=已登录（来源 ${live.source || '未知'}）⇒ 页面走「已登录 + 退出登录」那一支：${signedInBranch ? '对得上' : '对不上'}`
          : `实况=未登录 ⇒ 页面给出「登录 Step Studio」入口且没有退出登录：${signedOutBranch ? '对得上' : '对不上'}`,
      '模型后端页那一屏没读到副标题，而本轮出现过"屏在变、树不变"——采不到不等于页面没渲染');
  }
  const screenSays = xml.includes('已登录') ? '已登录' : xml.includes('未登录') ? '未登录' : '没标登录态';
  if (live === null) {
    /* 「没有实况可对账」是从无判定：引擎侧那一格本轮没读到实况，界面写什么都不许拿去比——
     * 旧写法把它折成一条产品红，而这一轮其实一次也没核对过（没做过的事不许记成缺陷，与 D-083 那一形同族）。 */
    skipGroup('登录态对账（本机侧没给实况）', ['登录态标注与本机实况一致'],
      '引擎的登录实况这一轮没读到：没有基准就不判界面，这一格没做过', 'no-basis')
  } else {
    recordSeen('登录态标注与本机实况一致',
      screenSays === (localLoggedIn ? '已登录' : '未登录'),
      `本机=${localLoggedIn ? '已登录' : '未登录'} · 界面=${screenSays}`,
      '界面这一帧既没读到「已登录」也没读到「未登录」，而本轮出现过"屏在变、树不变"——采不到不等于界面标错')
  }
  shotRecord('模型后端页截图留证', 'studio');
  /* 口径卡是页尾那张长卡：标题进屏时正文还在屏外，所以要扫多帧才取得全（同上 D5-T-061 口径）。
   * 锚点跟着产品文案换了一次：旧口径卡写「需要一次真实登录来取证」，2026-10-27 真机
   * 第 ⑦ 轮之后那句话成了假话（真登录已走过、真模型报告已产出），界面改成写明"哪一条
   * 还没在真实站点上走过"。判据断的仍是同一件事——**口径卡必须落在屏上并说出一条未取证
   * 的边界**——强度没动，也没为凑绿放宽（D5-T-071 记着这次"产品改了、尺子跟着改锚点"的口径）。 */
  xml = await reveal('口径与边界', { maxSwipes: 8, ratio: 0.3 });
  const HONESTY_LABELS = ['口径与边界', '还没在真实站点上走过'];
  const honestyCover = await coverReveal(HONESTY_LABELS, { maxSwipes: 5, ratio: 0.3, from: xml });
  /* 断言内容一字未动（两处都要出现过），改的是取证方式：不再把两帧拼成一串（EX-11 第 6 步）。
   * 拼串在"只查文本在不在"这一层看着等价，但它把"这是两帧"这件事抹掉了——
   * 下一个接手的人很容易顺手拿它比 y，那正是本步要堵的形状。 */
  evidence('模型后端页的口径与边界可读',
    coverList({ required: HONESTY_LABELS, observed: honestyCover.observed, captureFailed: captureFailed(), frames: honestyCover.frames }),
    '模型后端页的口径与边界可读（本轮采集失效）');
  /* 返回用屏上的箭头（content-desc「返回」），不用 KEYCODE_BACK：
   * ① 它才是用户手指能做的事；② 顶栏常驻，不管列表滚到哪都点得中。
   * 判据用两页**常驻的副标题**——上一版拿卡片标题「模型后端」当锚点，
   * 而模型后端页自己的顶栏标题也叫「模型后端」，返回失败也能判绿（假绿）。
   * 批 BO 补一条同族约束：**身份锚点不许列举卡片**。旧副标题「运行诊断、存储实况与插件登记」
   * 写的是页面上有哪几张卡，而减法一批批要砍卡——锚点跟着卡清单走，就会把"产品收窄"
   * 报成"页面回不去"（假红），且三刀要改三次锚点。当前副标题是
   * 「本机材料、模型接入、运行日志与诊断」（AppRoot.kt 是同一条串的唯一出处）。 */
  const backHit = findNodes(xml, '返回', { exact: true })[0];
  if (backHit) adb(['shell', 'input', 'tap', String(backHit.x), String(backHit.y)], 30000);
  let backXml = '';
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 900));
    backXml = uiDump();
    if (backXml.includes('本机材料、模型接入、运行日志与诊断')) break;
  }
  const backOnSettings = backXml.includes('本机材料、模型接入、运行日志与诊断');
  const stillOnStudio = backXml.includes('退出登录') || backXml.includes('登录 Step Studio');
  recordSeen('从模型后端页返回设置页',
    Boolean(backHit) && backOnSettings && !stillOnStudio,
    backOnSettings && !stillOnStudio ? '点顶栏「返回」回到设置页（副标题是设置页那句）'
      : stillOnStudio ? '还停在模型与接入页（登录区还在屏上）'
        : backHit ? '点了返回，但 4.5s 内没等到设置页' : '模型后端页顶栏上没有「返回」箭头');
}
/* [15] 图片 OCR 端到端（批 AP · `T-PICKER-1` 接线）：系统文件选择器**由脚本驱动**。
 *
 * 这一段驱动的是别人的 App（`com.google.android.documentsui`），所以它与界面走查有一条根本区别：
 * **落点由归因层定，不由这里的分支定**。批 AF 把六种落点先立成纯函数（那天它一个调用点都没有，
 * 但已经被证伪过），今天它第一次有调用点——脚本只交出读数（焦点、树、标志、动作、产品侧回执），
 * 未跑的来历由 `mapPanelStepCause` 查 `PANEL_STEP_CAUSES` 那张表（批 AM 的词表口径，一处权威）。
 *
 * 三条设计上的硬边界（都是先前几轮踩过或明确过的）：
 *   ① **系统级授权按钮一次都不点**：看到就停在 `unauthorized` 那一档，按没许可入账并说清停在哪
 *      （授权的主体是人，C-092）；每一次点面板都记进 `safTaps`，让"没点过"有证据不是承诺；
 *   ② 认条目按 `content-desc` 前缀，不按 `text`（实测文件名住在 desc；只按 text 找的第一版探针
 *      把它读成了"不在"）；树读不到时先 settle 重试，一次 `null root node` 会被写成"面板没内容"；
 *   ③ 识别**质量**不由这一格下结论（D7 T-PICKER-1 约束第 3 条：那张图认得准不准归人眼）——
 *      这里只断"面板交回 URI ⇒ App 进入识别/预览那一支 ⇒ 确认后库里多出一份"。
 *      唯一算产品红的是：预览那一格根本没出现或明写"识别没成"，那是要发生的事没发生。
 *
 * 改了设备外部状态（往 `/sdcard/Download/` 推了一枚夹具）⇒ **每条退出路径都要还原**：
 * 正常收场与 `finishEarly` 都调 `removeSafFixture()`，只删本轮推上去的那一枚。 */
console.log('\n[15/17] 图片 OCR 端到端（系统文件选择器由脚本驱动）');
await wakeGuard('第 ⑮ 段（驱动系统文件选择器之前）');
const SAF_TITLES = [
  '系统文件选择器可达并读到它的面板树',
  '面板里按内容认到本轮推上去的那枚夹具',
  '选定后 URI 交回 App，界面进入识别与预览那一支',
  '确认后库里多出这一轮识别出来的那一份数据集',
  '面板那一步一次都没点系统级授权按钮',
  '本轮结束时系统文件选择器没有留在前台',
];
/* 上面那份数组只给 `skipGroup` 的名单用（台账认 `const 数组 = [字面量…]` 这种形状）；
 * **进账那五格必须把标题写在调用点的字面量里**——第一版写成 `record(SAF_TITLES[0], …)`，
 * 台账当场报"登记在案却没有调用点"，那正是它要堵的"标题藏进变量 ⇒ 这条判据可以不登记就领工资"
 * （D5-T-263 同一族：台账认形状，不认作者的动机）。 */
/* 第 ⑮ 段整段是**跨 App 动线**：系统文件选择器本来就住在别的进程里（`com.android.documentsui` /
 * `PickActivity`），所以这一段"前台不是我们"是**预期内离席**，不许被当成采集失效的因——
 * 否则这六格自己就会把自己折成未跑（口径②）。进出各置一次，`finally` 形状靠守卫而不是异常路径。 */
expectForeignFocus = true;
const safFlow = await runSafOcrFlow();
expectForeignFocus = false;
/* **前台窗口也是外部状态**（w31 学的）：这一轮如果停在面板还开着的地方，下一轮的模型闸会读到
 * "读不到模型后端状态"——而日志里不会有任何一句说"因为前台是别人的 App"。w31 那次早停就是这么
 * 来的（我做侦察探针时留下的 PickActivity 在屏上一压就是几十分钟）。所以这一段自己收场：
 * 面板若还在前台就按 BACK 退出，最多两次，再把结果记成一格（只在面板真起来过时有主体）。 */
let panelUpAtEnd = isPanelFocus(focusLine());
for (let i = 0; panelUpAtEnd && i < 2; i++) {
  adb(['shell', 'input', 'keyevent', '4'], 30000);
  await new Promise((r) => setTimeout(r, 1500));
  panelUpAtEnd = isPanelFocus(focusLine());
}
const safVerdict = panelStepVerdict(safFlow);
/* 键盘开没开与"这一屏到底是谁的"同权：底部那条带空着，可能因为导航不在，也可能因为键盘把
 * 导航抬走了——不把这两种写成一句（读不出记 `null`，不折成"没开"）。 */
const panelIme = imeShown(panelAdb);
/* 那两下点击落在哪儿（批 AV / **D5-T-280**）：`导航点过 2 次` 只说"有东西被点过"，
 * 说不出点中的是不是底部导航那一颗——判定在**点的那一段里**算一次（`runSafOcrFlow` 交出
 * `landing`），这里只念它，不重新算第二遍（两处调用＝两份权威，同一件事会各自漂）。 */
const panelNav = safFlow.landing ?? { state: 'unreadable', identityState: 'unreadable', note: '那一段没交出落点读数：这一格没被观察过，不说结论' };
/* 批 BI 两格的原料（纯层已经算完，这里只兜"那一段根本没走到"的那种缺）：
 * 缺读数≠有反证，所以兜底对象一律落在 `unreadable` 那一档，由下面的 skipGroup 宣布未跑。 */
const panelProfile = safFlow.profile ?? { state: 'unreadable', note: '那一段没交出被点那颗的可点性画像：这一格没被观察过，不说结论' };
const panelEffect = safFlow.effect ?? { state: 'unreadable', note: '那一段没交出点后连采的两帧：这一格没被观察过，不说结论' };
const safCause = mapPanelStepCause({ code: safVerdict.code });
const safWhy = safFlow.note ? `｜原因=${brief(String(safFlow.note), 96)}` : '';
console.log(`  · [面板] 落点=${safVerdict.code}｜来历=${safCause.cause || '（绿或产品红，不进未跑清单）'}${safWhy}`);
console.log(`  · [面板] 焦点=${brief(String(safFlow.focus ?? '（没读到）'), 88)}｜读树试了 ${safFlow.tries ?? 0} 次｜标志性文本读到 ${(safFlow.seen?.markers ?? []).length}/${(safFlow.markers ?? SAF_FIXTURE.markers).length}｜点过 ${safTaps.length} 次｜导航点过 ${safNav.taps} 次${safNav.emptyFrames ? `（读树空帧 ${safNav.emptyFrames} 次）` : ''}｜导航落点=${panelNav.state}（${panelNav.note}）｜可点性画像=${panelProfile.state}（${panelProfile.note}）｜点后两帧=${panelEffect.state}（${panelEffect.note}）｜软键盘=${panelIme === null ? '读不到' : panelIme ? '开着（底部带会被抬高，空带不代表导航不在）' : '没开'}`);
if (!safCause.ok) console.log(`    [!] 面板来历映射不上号：${safCause.note}`);
const safAuthTapped = safTaps.filter((t) => /允许|全部允许|始终允许|仅限媒体|ALLOW/i.test(String(t.desc ?? '')));
const newIds = safFlow.listAfter && safFlow.listAfter.safe === true
  ? (safFlow.listAfter.ids ?? []).filter((id) => !safFlow.idsBefore.has(id)) : [];
if (safVerdict.state === 'passed') {
  record('系统文件选择器可达并读到它的面板树', true,
    `焦点落在 ${panelPkgOf(safFlow.focus) || '包名没读到'}，第 ${safFlow.tries} 次 dump 读到 ${String(safFlow.picked.xml ?? '').length} 字节的树`);
  record('面板里按内容认到本轮推上去的那枚夹具', true,
    `按 content-desc 前缀「${SAF_FIXTURE.name}」命中：${brief(safFlow.target.desc ?? '', 60)}`);
  record('选定后 URI 交回 App，界面进入识别与预览那一支', true,
    `回到 App 后读到「${brief(safFlow.preview || anchorText('ocr-preview-title'), 60)}」，确认按钮${safFlow.confirm ? '在并按下' : '没在场'}`);
  record('确认后库里多出这一轮识别出来的那一份数据集', newIds.length >= 1,
    newIds.length
      ? `本轮新增 ${newIds.length} 份：${newIds.join('、')}（识别质量不由这一格判定，人眼看的事仍归人）`
      : `确认之后库里没有新增编号（再读一次仍是 ${(safFlow.listAfter?.ids ?? []).length} 份）：预览走到而落库没走到`);
  record('面板那一步一次都没点系统级授权按钮', safAuthTapped.length === 0,
    safTaps.length ? `共点 ${safTaps.length} 次面板落点，命中授权针的 ${safAuthTapped.length} 次（落点：${safTaps.map((t) => brief(String(t.desc ?? ''), 26)).join(' / ')}）` : '面板那一步没产生任何点击');
  record('本轮结束时系统文件选择器没有留在前台', !panelUpAtEnd,
    panelUpAtEnd ? '按过 BACK 之后焦点仍在那个 App 上：下一轮会读到"前台是别人的 App"那种假账' : '焦点已回到我们自己（面板不留在前台）');
} else if (safVerdict.state === 'failed') {
  /* 能落到 `product-red` 这一档，说明前面几步**都是真做过的**（面板起来了、树读到了、条目按
   * content-desc 认到了、也点下去了）⇒ 那两格照实记绿，不许跟着后面那一格一起红，也不许
   * 跟着一起不说——批 AO 的 `D-135` 就是这个形状（换一种走法 ⇒ 整格没人宣布）。
   * "没点过授权按钮"在这一支也有主体（确实产生过点击），所以它记绿而不是跳过。 */
  record('系统文件选择器可达并读到它的面板树', true,
    `焦点落在 ${panelPkgOf(safFlow.focus) || '包名没读到'}，第 ${safFlow.tries} 次 dump 读到树（红在下面那一格，不在"读不到"上）`);
  record('面板里按内容认到本轮推上去的那枚夹具', true, `按前缀「${SAF_FIXTURE.name}」命中并点下：${brief(safFlow.target.desc ?? '', 60)}`);
  record('选定后 URI 交回 App，界面进入识别与预览那一支', false, safVerdict.note);
  record('面板那一步一次都没点系统级授权按钮', safAuthTapped.length === 0,
    `共点 ${safTaps.length} 次面板落点，命中授权针的 ${safAuthTapped.length} 次`);
  record('本轮结束时系统文件选择器没有留在前台', !panelUpAtEnd,
    panelUpAtEnd ? '按过 BACK 之后焦点仍在那个 App 上：下一轮会读到"前台是别人的 App"那种假账' : '焦点已回到我们自己（面板不留在前台）');
  skipGroup('图片 OCR 端到端（URI 交回后没落库）',
    ['确认后库里多出这一轮识别出来的那一份数据集'],
    `面板动线走通、URI 已交回，但产品侧那一支没接住（${safVerdict.note}）⇒ 这一格没有可取证的现场`, 'not-run');
} else {
  /* 落到 gap 的那几种（没起来 / 树读不到 / 认不出这一屏 / 需要授权 / 没点着）：
   * **一格都不记红**，整组按未跑入账，来历由表给——"那个 App 的界面变了"不许冒充我们的缺陷，
   * 也不许把"停在授权之前"写成"点了没反应"（D5-T-251 同一族）。
   * 组名写死成**字面量**：带插值的组名会让台账与"跳过要宣布"那把尺子一起认不出名单，
   * 于是已宣布的格子被报成欠账（D5-T-261）——落点那一档说在第三参数里。 */
  skipGroup('图片 OCR 端到端（系统文件选择器这一步没走成）',
    SAF_TITLES,
    `落点 ${safVerdict.code}：${safFlow.note ? `${safFlow.note}｜` : ''}${safVerdict.note}`,
    mapPanelStepCause({ code: safVerdict.code }).cause);
}
/* 批 BD（**D5-T-311** / D7 `T-NAV-TARGET-IDENT-1`）：**落点身份单独进账（`D-150`）**。
 * 为什么这一格值得独立成一格：第十七轮·重跑把焦点、软键盘、帧在场、冻结四支解释全排除之后，
 * 第 ⑮ 段仍然回不到数据集页——那时产物能说的是"落在带内"，说不出"落在的是哪一颗"。
 * 而同一帧底部那条带现读是「复制 Markdown / 分享 / 加密分享」（报告卡的动作行）：
 * **几何是一种证据，身份是另一种**，"带内"这一个词同时替两种事实作保。
 * 三档各有各的去向：相符=绿；不符=红（这是"我们点错了那颗"或"导航真不在这一屏"的现场，
 * 由这一格点名，**根因仍不在这里宣布**）；身份没交出=按 `no-basis` 宣布未跑——
 * 那一档**不许**悄悄读成"点的就是导航项"（C-040）。 */
/* 批 CF（**D5-T-315** / D7 `T-SKIP-WORDING-1`）：下面三格（`D-150` / `D-152` / `D-153`）的"没走到"
 * 必须由**这一格自己看过的东西**给。旧写法读的是 `safVerdict.state`（面板整条动线成没成）⇒
 * 第十八轮的现场是"导航点过 2 次、落点 marks 2 条"，可它印的是「那两下根本没走到」，
 * 与同一份产物上一行的读数直接矛盾。面板整条动线只能决定"这一格值不值得继续谈"，
 * 不许决定"这句话怎么说"：两下点出去过 ⇒ 是那一位没交出（`no-basis`）；两下真没点出去 ⇒
 * 才叫没走到（`not-run`）。三格共用这两处观测与这一个判词，不各读各的。 */
const navTaps = Number(safNav.taps) || 0;
const navMarks = Number(panelNav.listed ?? 0) || 0;
const navMissed = navTaps === 0 || navMarks === 0;
if (panelNav.identityState === 'matches-nav' || panelNav.identityState === 'not-nav') {
  record('导航落点交出被点那颗的身份，并与要点的那颗名字对得上或点名不符', panelNav.identityState === 'matches-nav',
    `要点的那颗叫「${NAV_TARGET}」·${panelNav.note}`);
} else if (navMissed) {
  skipGroup('落点身份无从比（第 ⑮ 段那两下确实没点出去）',
    ['导航落点交出被点那颗的身份，并与要点的那颗名字对得上或点名不符'],
    `落点 ${safVerdict.code}：${safVerdict.note}｜导航点过 ${navTaps} 次 · 落点 marks ${navMarks} 条 ⇒ 这一格没被观察过`, 'not-run');
} else {
  skipGroup('落点身份没交出（那两下点出去了，可落点没自报身份）',
    ['导航落点交出被点那颗的身份，并与要点的那颗名字对得上或点名不符'],
    `落点 ${safVerdict.code}：${safVerdict.note}｜导航点过 ${navTaps} 次 · 落点 marks ${navMarks} 条 ⇒ 点到了、身份没交出（不是"没走到"）`, 'no-basis');
}
/* 批 BI 第一格（`D-152` / **D5-T-328**）：被点那一颗**接不接这一下**要有自己的读数。
 * 第二十轮的 `可点=否·可点祖先=上 1 层` 一句话同时罩着"外层收事件不转发"与"它当时被禁用"，
 * 而这两条的修法完全不同（前者改点目标，后者是产品态）。四档里两档算绿（有接收者：自身可点、
 * 或祖先可点且我们知道差几层），两档算红（链上没有可点节点／那颗当时被禁用）——
 * **红的都是形状，不是根因**；`unreadable` 一律走未跑，不折绿也不折红（C-040 / D5-T-316）。 */
if (panelProfile.state !== 'unreadable') {
  record('被点那颗交出可点性画像（自身可点／祖先可点／链上无可点／禁用四档之一）',
    panelProfile.state === 'self-clickable' || panelProfile.state === 'ancestor-clickable',
    panelProfile.note);
} else if (navMissed) {
  skipGroup('可点性画像无从取（第 ⑮ 段那两下确实没点出去）',
    ['被点那颗交出可点性画像（自身可点／祖先可点／链上无可点／禁用四档之一）'],
    `落点 ${safVerdict.code}：${safVerdict.note}｜导航点过 ${navTaps} 次 · 落点 marks ${navMarks} 条 ⇒ 这一格没被观察过`, 'not-run');
} else {
  skipGroup('可点性画像没交出（那两下点出去了，可那一下没交可点性）',
    ['被点那颗交出可点性画像（自身可点／祖先可点／链上无可点／禁用四档之一）'],
    `导航点过 ${navTaps} 次 · 落点 marks ${navMarks} 条 ⇒ 点到了、画像没交出（不是"没走到"）· ${panelProfile.note}`, 'no-basis');
}
/* 批 BI 第二格（`D-153`）：点了导航之后**连采两帧**，把"没换页"与"换了页而副标题迟到"分开。
 * 旧形状等 1400ms 采一次，两种事实共用一句"没读到顶栏副标题"（第十七~二十轮那六格就是这么悬着的）。
 * 绿＝短帧就有 或 短帧没有而长帧有（迟到也是"换了"）；红＝两帧都真采到而都没有锚点——
 * **红的是"点了而不换页"这个形状**，根因仍不归这一格说（D5-T-237）；
 * 任一帧没真采到＝`unreadable`，此时"没换页"这句没有读数，既不放行也不定罪。 */
if (panelEffect.state !== 'unreadable') {
  record('点了导航之后连采两帧，说清副标题是即时、迟到、没来，还是这一格没采到',
    panelEffect.state === 'arrived-near' || panelEffect.state === 'arrived-late',
    panelEffect.note);
} else if (navMissed) {
  skipGroup('点后两帧无从采（第 ⑮ 段那两下确实没点出去）',
    ['点了导航之后连采两帧，说清副标题是即时、迟到、没来，还是这一格没采到'],
    `落点 ${safVerdict.code}：${safVerdict.note}｜导航点过 ${navTaps} 次 · 落点 marks ${navMarks} 条 ⇒ 这一格没被观察过`, 'not-run');
} else {
  skipGroup('点后两帧没采齐（那两下点出去了，可那两帧里至少一帧是空的）',
    ['点了导航之后连采两帧，说清副标题是即时、迟到、没来，还是这一格没采到'],
    `导航点过 ${navTaps} 次 · 落点 marks ${navMarks} 条 ⇒ 点到了、帧没采齐（不是"没走到"）· ${panelEffect.note}`, 'no-basis');
}
/* 采证（不动分母）：那枚数据集卡片在界面上写的行列数、以及夹具里那几个 token 有没有露面。
 * 只报观测，不据此判红——认成什么质量归人眼（T-PICKER-1 约束第 3 条）。 */
if (safFlow.appBack) {
  const card = uiDump();
  const shape = (card.match(/text="(\d+) 行"/g) ?? []).map((s) => s.replace(/\D/g, '')).join('、');
  const cols = (card.match(/text="(\d+) 列"/g) ?? []).map((s) => s.replace(/\D/g, '')).join('、');
  const hits = SAF_FIXTURE.tokens.filter((t) => card.includes(t));
  console.log(`  · [采证·OCR] 数据集页读到的行数列数=${shape || '（没读到）'} / ${cols || '（没读到）'}；夹具里的 ${SAF_FIXTURE.tokens.length} 枚 token 在界面上露面 ${hits.length} 枚（${hits.join('、') || '无'}）——识别质量由人眼判，这一行只报形状`);
}
const safCleanup = removeSafFixture();
if (safCleanup.ran) console.log(`  · [还原] ${safCleanup.note}`);

/* [16] 空态「导入样例并立即分析」（P1-3）：从一台**没有任何数据集**的手机，
 * 一次点按走到报告。清场删的是**沙箱那三件**（`deleteSandboxDataset`，口径等于产品 `remove()`），
 * 然后整应用重启——空态是这条动线的起点，也是新用户第一次打开的样子。
 *
 * 三条改造（D12 EX-01 / D11 F01），都是为了"这一条判据到底验没验"：
 *   ① 清单必须读全才谈清空：旧写法 `... : []` 把"没答 / 只给了半份 / 形状不对"
 *      全折成空清单，于是"没读到"直接冒充"本来就是空的"——判据绿，实际什么都没清（C-023）。
 *      批 CT-0a-D 之后出处从引擎换成 `ls files/datasets`，这一条**不换判据只换读数**：
 *      读不出 / 目录没建 / 有孤儿三档各归各的，只有"目录读全且没有 ds_ 件"才叫空库。
 *   ② 只删本轮造出来的：datasetId 由内容 sha256 决定，重导同一份表格回到同一个编号，
 *      所以"我导入过"证明不了"这枚是我造的"，必须和第 ⑦ 步的导入前快照做集合差。
 *      全量清场要 --allow-wipe **且**目标是登记过的专用模拟器；用户手机上永远不清。
 *   ③ 删完重读一遍并做集合比对，而不是 `cleared.length === existingIds.length`
 *      （计数相等能同时掩盖"删错一份"和"漏删一份"）。清不到"证明是空的"就不跑新用户动线，
 *      整组按未覆盖记账——在没清干净的库上"跑通了空态"是假的。 */
console.log(`\n[16/17] 空态一键「${anchorText('sample-analyze')}」（P1-3）`);
/* 段首复查：这一段是"备份 → 过闸 → 真删 → 冷启动 → 新用户动线 → 还原"，屏幕若在冷启动那
 * 一分半里锁掉，D-106 之后四条全成黑帧上的假账，而其中一条的代价是**清过场却没走到还原**。
 * 段首查一次，长轮询里再各查一次（下面那两处 `i % 12 === 11` / `i % 15 === 14`）。 */
await wakeGuard('第 ⑮ 段（清场与空态动线之前）');
const EMPTY_JUDGMENTS = [
  '回归前清空数据集（空态是新用户起点）',
  '重启后切到「分析」页（空态）',
  '空态给出一键「导入样例并立即分析」',
  '一键导入样例后自动跳到报告（空态到报告一次点按）',
];
/* 清场前后的清单一律以**沙箱**为准（CT-0a-D）：`planCleanup` / `verifyRemoval` 的入参形状不变，
 * 换的只是这份读数来自哪儿。确认闸对照（下面那一格）现在也走本机沙箱 + 界面，
 * ⇒ "本机有几份"与"不按下确认就不许少"两处都不再问引擎。 */
const preWipe = sandboxInventory();
/* 批 X · 真机清场这条支路。**顺序不能倒**：先备份（全是只读动作），再拿备份回执去过五件闸，
 * 两道都过了才让 `planCleanup` 进 wipe 模式。任何一道没过 ⇒ 一份都不删，空态那组按未跑入账，
 * 而这两格本身仍然**记账**（红/绿都要留下是谁拒的、拒在哪一件上）。
 * 为什么把备份放在许可之前：许可那一问里就有"备份齐不齐"这一件；先判许可再备份，
 * 那个回答只能是"还没备份所以不齐"，闸就永远关着——那是把顺序写反的代价。 */
let realWipe = { admitted: false, note: '本轮没请求 --allow-wipe-real（真机清场默认关）' };
if (allowWipeReal && !emulatorMode) {
  const backup = datasetBackup ?? { receipt: judgeBackupReceipt({ listed: undefined }), dir: '', inventory: preWipe, rows: [] };
  const entry = wipePick.entry;
  const admission = realWipeAdmission({
    target: { ...target, qemu: qemuProp },
    entry,
    now: Date.now(),
    requestedScope: ['datasets'],
    backup: backup.receipt,
  });
  record('真机清场前已全量备份且逐份哈希与设备侧同一枚', backup.receipt.complete,
    `${backup.receipt.note}${backup.dir ? ` · 备份落在 ${path.relative(ROOT, backup.dir)}` : ''}`);
  record('真机清场许可五件齐（在表 / 型号自证 / 未过期 / 范围覆盖 / 备份齐）', admission.proceed,
    admission.proceed ? `${admission.note} · 凭据出处：${wipePick.note}`
      : `零删除：${admission.reasons.join('；')}${wipePick.skipped.length ? ` · 表里被跳过的格：${wipePick.skipped.join('；')}` : ''}`);
  if (admission.proceed === true && backup.receipt.complete === true) {
    wipeState = { rows: backup.rows, dir: backup.dir };
    realWipe = { admitted: true, note: admission.note };
  } else {
    realWipe = { admitted: false, note: `拒：${admission.reasons.join('；') || backup.receipt.note}` };
    /* 批 AA-2：许可给了但被拒时，下游那格（还原）也要**宣布**为什么没跑——上一版只在
     * "没请求开关"时宣布，于是"请求了而被拒"这一形把 D-132 留成了没人解释的欠账。 */
    skipGroup('真机清场后的逐字节还原（本轮没清成场）',
      ['真机清场后数据集逐字节还原成备份（不只看长度）'],
      `请求了 --allow-wipe-real 但五件闸拒了：${admission.reasons.join('；')}`, 'no-permission');
  }
} else if (allowWipeReal && emulatorMode) {
  console.log('  [许可] --allow-wipe-real 与 --emulator 同时给了：真机那条许可不借给模拟器（两条路各自一套闸），本轮按不采纳处理');
}
/* 没请求清场时，那三格要**有人宣布跳过并写清为什么**（真机第二轮的台账把它们列进
 * "既没跑也没人宣布跳过"那一串＝欠账：分母上它们是缺席，不是没验证过——这两件事必须分开）。
 * 与 D-110 / D-121 同一族：那两格只在专用模拟器上做，真机轮同样该由这里宣布。 */
if (!allowWipeReal) {
  skipGroup('真机清场三格（备份 / 五件许可 / 逐字节还原）', [
    '真机清场前已全量备份且逐份哈希与设备侧同一枚',
    '真机清场许可五件齐（在表 / 型号自证 / 未过期 / 范围覆盖 / 备份齐）',
    '真机清场后数据集逐字节还原成备份（不只看长度）',
  ], '本轮没请求 --allow-wipe-real：清场没发生，三格无处取证（许可表里那一格也已过期）', 'no-permission');
}
const plan = planCleanup({
  inventory: preWipe,
  beforeIds,
  target: { ...target, qemu: qemuProp },
  allowWipe: (allowWipe && wipeGate.proceed) || realWipe.admitted,
  externalAdmission: realWipe.admitted ? { proceed: true, note: realWipe.note } : undefined,
});
let emptyProven = false;
/* EX-11 第 4 步：清场的三项证据各自成像（协议 / 归属 / 复查），由 `judgeCleanupScope` 判。
 * 原来只有下面那条总结论（拿 `verifyRemoval` 的话说话），三件不同的事捆在一条里互相顶包。
 * 其中①"不带 confirm 的那一次"从来没做过——于是"能力文档写了 confirmRequired"就成了
 * 唯一证据，判据其实什么都没验。补上对照调用，但**只对 `plan.ids[0]` 打**，而且只在已经
 * 拿到删它的许可之后：那一枚在 owned 模式下是本轮导入造的、在 wipe 模式下三重许可已生效，
 * 真被误删也只删掉我们本就同意删的那份，碰不到用户的数据。这是这条探针敢上设备的前提。 */
let cleared = [];
let probe;
let removalVerdict;
if (plan.mode === 'refused') {
  console.log(`  [许可] ${plan.why}`);
  skipGroup('空态一键动线（清空 → 空态卡 → 一键到报告）', EMPTY_JUDGMENTS, plan.why, 'no-permission');
} else {
  /* ① 确认闸对照（本机版，批 CT-1-f 第六片）：这三处原来打的是引擎那条删除接口的 `confirm` 位。
   * 本机侧**协议层没有确认位**（`platform/dataset/DatasetSandbox.kt` 现读 `confirm` 0 命中），
   * 确认闸住在界面：「更多动作」→「删除」→ 那句点名「名字（编号）＋同步后果＋唯一恢复途径」的确认
   * （`DestructiveWording.deleteDataset`）→ 不按下它，盘上就一份也不能少。
   * 🔴 脚本永远不许点「确认删除」：不可逆 UI 动线走四拍 读—核对点名—点—读回，绝不连点（D5-T-416 的教训）。
   * 🔴 对象只取**本轮自己造的那一枚**（在第 ⑦ 步快照之外、且确实在本轮清理计划里）；取不到就不试——
   *   宁可那一格按未跑入账，也不去点别人卡上的删除。
   * 交给 `judgeCleanupScope` 的三件形状一字未改（attempted / rejected 三态 / inventoryUnchanged），
   * 变的只是这些读数**从哪儿来** ⇒ 那条臂不加档，也不许留成一档"恒未跑"（§7.2）。 */
  /* 对象＝**清理计划里任何一枚本轮造的**（在第 ⑦ 步快照之外），不再限定"必须是第 ⑨ 步那枚夹具"：
   * 第 ⑫ 步收场的「清理回归样本」已经把夹具删了，到第 ⑯ 步它根本不在清单里
   * （2026-11-14 第三轮诊断现读：plan.ids 里没有 datasetId）。性质一字未变——只试自己造的那一枚。 */
  const a16Target = Array.isArray(beforeIds)
    ? ((plan.ids ?? []).find((id) => !beforeIds.includes(id)) ?? '') : '';
  if (!a16Target) {
    /* 拒绝要说得出**是哪一个条件不成立**：只说"没有自己造的那一枚"时，
     * 2026-11-14 那轮 D-022 明明造出了编号、这一格却报没有，四个条件按现读都该成立，
     * 而日志里没有任何一个值可供定位 ⇒ 只能再跑一轮猜。把四个输入原样打出来。 */
    console.log(`  [确认闸] 对照不跑（不去点别人的卡）。四个条件现读：` +
      `datasetId=${datasetId || '（空）'} · beforeIds=${Array.isArray(beforeIds) ? `[${beforeIds.join(', ')}]` : String(beforeIds)} · ` +
      `plan.mode=${plan.mode} · plan.ids=[${(plan.ids ?? []).join(', ')}] ⇒ ` +
      `不在快照外=${Array.isArray(beforeIds) && beforeIds.includes(datasetId)} · 不在计划里=${!(plan.ids ?? []).includes(datasetId)}`);
  } else {
    const a16Before = sandboxInventory();
    let a16Frame = uiDump();
    if (!a16Frame.includes('的更多动作')) {
      tapNode(a16Frame, NAV_TARGET, { bottom: true });
      await new Promise((r) => setTimeout(r, 1800));
      a16Frame = uiDump();
    }
    a16Frame = await reveal(a16Target, { exact: true, maxSwipes: 12 }) ?? a16Frame;
    /* 按卡归属绑定，不点第一颗：用卡面上印着的那枚编号切出这张卡的纵向区间（编号由内容 sha256 决定，同名数据顶不掉它），
     * 区间里恰好一颗「…的更多动作」才点（`bindCardButton`，与 D-051 同一把尺、同一条口径）。 */
    /* 绑法（2026-11-14 第五轮几何取证后改）：「⋯ 更多动作」在卡标题**上方**
     * （现读 标题 y=2159 / 按钮 y=2125），而 `bindCardButton` 的区间规则要求按钮 y > 标题 y
     * （它是为 D-051 那颗"标题下方的主按钮"写的）⇒ 拿它绑这颗恒 button-absent。
     * **不改 bindCardButton**（D-051 还在用它，改它等于动另一格的判据），本处单开一条：
     * 取 |Δy| 最小且 < 200 的那颗；标题不唯一、或最近距离并列 ⇒ 不点，按没观察到入账。 */
    const a16Titles = findNodes(a16Frame, a16Target, { exact: true });
    const a16MenuNodes = findNodes(a16Frame, '的更多动作', { exact: false });
    const a16Cands = a16Titles.length === 1
      ? a16MenuNodes.map((n) => ({ n, d: Math.abs(n.y - a16Titles[0].y) })).filter((x) => x.d < 200).sort((a, b) => a.d - b.d)
      : [];
    const a16Bind = (a16Cands.length === 1 || (a16Cands.length > 1 && a16Cands[0].d < a16Cands[1].d))
      ? { ok: true, node: a16Cands[0].n, code: 'bound-nearest', note: `按 |Δy| 最近绑定（Δy=${a16Cands[0].d}）` }
      : { ok: false, node: null, code: a16Titles.length !== 1 ? 'title-ambiguous' : 'button-absent',
        note: `卡标题 ${a16Titles.length} 颗 / 更多动作 ${a16MenuNodes.length} 颗，容差内 ${a16Cands.length} 颗` };
    let a16Confirm = '';
    let a16Exit = '菜单没打开';
    if (!a16Bind.ok) {
      /* 几何取证（D4 2026-11-14 挂的那条）：bindCardButton 要求按钮 y > 卡标题 y，
       * 而「⋯ 更多动作」在标题那一行或上方 ⇒ 永远落区间外。把这一帧的 y 分布原样打出来，
       * 下一轮就能分清是"同一行/上方"还是"根本不在这一屏"，不猜。 */
      const a16TitleY = findNodes(a16Frame, a16Target, { exact: true }).map((n) => n.y);
      const a16Menus = findNodes(a16Frame, '的更多动作', { exact: false })
        .map((n) => `y=${n.y}${n.desc ? `「${String(n.desc).slice(0, 24)}」` : ''}`);
      console.log(`  [确认闸·几何] 卡标题 y=[${a16TitleY.join(',')}] · 更多动作 ${a16Menus.length} 颗（${a16Menus.join(' / ') || '无'}）· 绑定判定=${a16Bind.code}`);
    }
    if (a16Bind.ok) {
      adb(['shell', 'input', 'tap', String(a16Bind.node.x), String(a16Bind.node.y)], 30000);
      await new Promise((r) => setTimeout(r, 1200));
      const a16Del = findNodes(uiDump(), '删除', { exact: true })[0] ?? null;
      if (a16Del) {
        adb(['shell', 'input', 'tap', String(a16Del.x), String(a16Del.y)], 30000);
        await new Promise((r) => setTimeout(r, 1200));
        const a16Dlg = uiDump();
        /* 点名核对只看**确认句那一行**：编号同时也印在它身后那张卡上，整帧 includes 会把卡面当证据。 */
        a16Confirm = parseFrameNodes(a16Dlg)
          .map((n) => String(n.text ?? '')).filter((t) => t.includes('删除是同步动作'))[0] ?? '';
        const a16Cancel = findNodes(a16Dlg, '取消', { exact: true })[0] ?? null;
        if (a16Cancel) {
          adb(['shell', 'input', 'tap', String(a16Cancel.x), String(a16Cancel.y)], 30000);
          a16Exit = '点了取消';
        } else {
          /* 看不见出口就**不再点任何东西**：按一次 BACK 走 `onDismissRequest`（等价于不删），
           * 而不是在看不见「取消」的情况下继续试——那正是 D5-T-416 那一刀的成因。 */
          adb(['shell', 'input', 'keyevent', '4'], 30000);
          a16Exit = '确认框里没有「取消」，按了一次 BACK';
        }
        await new Promise((r) => setTimeout(r, 1200));
      } else a16Exit = '菜单里没有「删除」那一项';
    }
    const a16After = sandboxInventory();
    const a16BothSafe = a16Before.safe === true && a16After.safe === true;
    const a16StillThere = a16BothSafe ? a16After.ids.includes(a16Target) : undefined;
    probe = {
      attempted: true,
      /* 三态不许折两态：少了一份＝"不确认也删"（红）；一份没少**且确认句点过这枚编号的名**才叫闸拦住了；
       * 其余（卡没找到 / 菜单没开 / 确认框没出现 / 清单读不回）一律 `undefined`＝这一轮没观察到。 */
      rejected: a16StillThere === false ? false
        : (a16StillThere === true && a16Confirm.includes(a16Target) ? true : undefined),
      reason: a16Confirm ? brief(a16Confirm, 48) : `${a16Exit}：${a16Bind.ok ? '没读到那句点名确认' : a16Bind.note}`,
      inventoryUnchanged: a16BothSafe ? setDiff(a16Before.ids, a16After.ids).equal : undefined,
    };
  }
  /* ② 真正的清场：删沙箱那一枚的三件，口径等于产品 `remove()`。
   * 每枚删完读回目录核对，不看调用返回码就说"没了"。 */
  for (const id of plan.ids) {
    const r = deleteSandboxDataset(id);
    if (r.ok) cleared.push(id);
    else console.log(`  [清场] ${id} 没删干净：${r.note}`);
  }
  const after = sandboxInventory();
  const verdict = verifyRemoval({ plan, before: preWipe, accepted: cleared, after });
  removalVerdict = verdict;
  record('回归前清空数据集（空态是新用户起点）', verdict.ok, `${plan.mode} 模式：${verdict.note}`);
  emptyProven = after.safe === true && after.state === 'known-empty';
  if (!emptyProven) {
    skipGroup('空态界面动线（切到「分析」页 / 空态卡 / 一键到报告）', EMPTY_JUDGMENTS.slice(1),
      after.safe
        ? `清理后库里仍有 ${after.ids.length} 份：空态没被证明，不在非空库上假装跑过新用户动线`
        : `清理后清单读不全（${after.note}）：读不到不等于空，这一组没处跑`,
      after.safe ? 'not-run' : 'no-basis');
  } else {
    console.log(`  [清场] ${plan.why}`);
    adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
    adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);
    /* 冷启动等两件事：底部导航画出来（与 [11] 同一口径）+ 引擎就绪。
     * 一键样例要打引擎；在「启动中」就点，会把"还在解压"误记成"导入失败"，
     * 而用户在新装首启时同样会先看到引擎卡。 */
    let emptyFrame = '';
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      if (i % 12 === 11) await wakeGuard('第 ⑮ 段冷启动等导航的那 36 秒里');
      emptyFrame = uiDump();
      const navReady = findNodes(emptyFrame, NAV_TARGET, { exact: true }).some((n) => n.y > size.h - 320);
      if (navReady && emptyFrame.includes('就绪')) break;
    }
    const toEmptyDatasets = tapNode(emptyFrame, NAV_TARGET, { bottom: true });
    recordSeen('重启后切到「分析」页（空态）', toEmptyDatasets, toEmptyDatasets ? `点按底部导航「${NAV_TARGET}」` : `界面树里找不到「${NAV_TARGET}」`,
      '这一帧的底部导航里没有「数据集」，而本轮出现过"屏在变、树不变"——采不到不等于导航不在');
    let sampleBtnFrame = '';
    const emptyTitle = anchorText('empty-title');
    const sampleCta = anchorText('sample-analyze');
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      sampleBtnFrame = uiDump();
      if (sampleBtnFrame.includes(emptyTitle)) break;
    }
    const sampleBtnFirst = findNodes(sampleBtnFrame, sampleCta, { exact: true })[0];
    /* 两件事分开量，不许搅在一起（2026-11-10 收口轮实测：两格同时红，而红话说的是同一句谎）。
     * ① 这一格断的是**第一屏就点得到**：空态是新用户的起点，P1-3 的承诺就是"一键"，
     *    要滚一下才露脸的按钮不该被记成绿 ⇒ 判据只认第一帧那一枚，滚动不救它。
     * ② 下一格（空态 → 报告那条动线）断的是**这条链跑得通**，用户本来就会滚，
     *    所以驱动滚到它为止是诚实的前置，不是放宽判据。
     * 帧数进红话：读的人要分得清"界面上没有"与"在下面没露脸"，上一版把后者写成前者，
     * 于是把一条布局问题报成了功能缺失。 */
    let ctaScrolls = 0;
    while (!sampleBtnFirst && ctaScrolls < 4) {
      swipeUp(size, 0.35);
      ctaScrolls += 1;
      await new Promise((r) => setTimeout(r, 900));
      sampleBtnFrame = uiDump();
    }
    const sampleBtn = findNodes(sampleBtnFrame, sampleCta, { exact: true })[0];
    recordSeen('空态给出一键「导入样例并立即分析」',
      sampleBtnFrame.includes(emptyTitle) && Boolean(sampleBtnFirst),
      sampleBtnFirst ? '空态卡上有一颗按钮：导入 + 选数据 + 开跑，一次点完（第一屏就在）'
        : sampleBtn ? `空态在、按钮也在，但**要往上滚 ${ctaScrolls} 帧才露脸** ⇒ 第一屏点不到：这个视口上"一键"不成立（页面上方新增的导入入口把它顶下去了）`
        : sampleBtnFrame.includes(emptyTitle) ? `空态在，滚了 ${ctaScrolls} 帧仍找不到「${sampleCta}」` : '清空后数据集页没进空态');
    let ranFromEmpty = false;
    let ranFrame = '';
    if (sampleBtn) {
      adb(['shell', 'input', 'tap', String(sampleBtn.x), String(sampleBtn.y)], 30000);
      /* 等报告卡：自动滚动把卡片顶部（分析要点 + 自动调用 N 步）拉进视野，与 [12] 同一口径；
       * 不使用 AI 模型实测 5~9s，给 90s。报告抬头必须带样报名——否则读到的可能是历史报告。 */
      const failBanner = failureAnchors();
      const sampleName = anchorText('sample-report-name');
      const reportStatus = anchorText('chat-report-status');
      const errorPrefix = anchorText('agent-error-banner');
      const hasHighlights = () => findNodes(ranFrame, '报告正文', { exact: true }).length > 0;
      const hasSample = () => ranFrame.includes(sampleName);
      const hasReport = () => findNodes(ranFrame, reportStatus, { exact: true }).length > 0;
      const hasAgentError = () => ranFrame.includes(errorPrefix);
      for (let i = 0; i < 45; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        if (i % 15 === 14) await wakeGuard('第 ⑮ 段一键样例等报告的那 90 秒里');
        ranFrame = uiDump();
        /* 报告状态、样报名、结论要点三件事同帧才算到齐。样报名也出现在顶栏，
         * 所以它只证明"当前数据集是样例"，不能单独证明报告已经生成。 */
        if (hasReport() && hasHighlights() && hasSample()) break;
        if (failBanner.some((b) => ranFrame.includes(b)) || hasAgentError()) break;
      }
      ranFromEmpty = hasReport() && hasHighlights() && hasSample();
      if (ranFrame) {
        fs.mkdirSync(shotsDir, { recursive: true });
        fs.writeFileSync(path.join(shotsDir, `device-check-d109-${logStamp}.xml`), ranFrame);
      }
    }
    const d109Error = ranFrame.includes(anchorText('agent-error-banner'))
      ? (parseFrameNodes(ranFrame).map((n) => n.text).find((t) => t.includes(anchorText('agent-error-banner'))) ?? anchorText('agent-error-banner'))
      : '';
    recordSeen('一键导入样例后自动跳到报告（空态到报告一次点按）', ranFromEmpty,
      ranFromEmpty
        ? `顶栏「${anchorText('chat-report-status')}」＋样报名「${anchorText('sample-report-name')}」＋结论要点同帧在屏上`
        : !sampleBtn
          ? `根本没点到按钮（滚了 ${ctaScrolls} 帧仍没有那颗 CTA）：这一格没有可跑的动线，不许写成"点了却没等到报告"`
          : d109Error
            ? `分析失败：${d109Error}`
            : findNodes(ranFrame, anchorText('chat-report-status'), { exact: true }).length > 0
              ? `报告已生成，但同帧缺：要点=${findNodes(ranFrame, '分析要点', { exact: true }).length > 0} / 样报名=${ranFrame.includes(anchorText('sample-report-name'))}`
              : (ranFrame.match(new RegExp(`${failureAnchors()[0]}[^"']{0,60}`)) ?? [''])[0] ||
                '点了按钮，90s 内没等到「有报告」状态，也没见动线失败横幅');
  }
}
/* 三项证据各自进台账（放在许可分支之外：没有许可时它们不是"没做"，而是"无处可取"，
 * 由 `judgeCleanupScope` 的 refused 早退折成三个 invalid 走单条 skipGroup——
 * 把"这一场什么都没删"折成"归属成立"是 trivially true，不是被验的那件事。 */
const cleanupEvidence = Object.fromEntries(judgeCleanupScope({
  plan, beforeIds, accepted: cleared, probe, verdict: removalVerdict,
}).items.map((i) => [i.key, i]));
evidence('删除受界面确认闸约束：不按下确认就一份没少', cleanupEvidence.protocol);
evidence('清场只动本轮造的：删除集合与导入前快照互斥', cleanupEvidence.ownership);
evidence('删后重读清单并逐枚比对：余集与期望完全一致', cleanupEvidence.recheck);
/* 批 X：真机清过场就必须在这里回到原样——**逐字节**，不是逐长度。
 * 这一格与 D-121 同一族：`verifyBackup()` 至今只比字节数，而"改了一个字段、长度没变"
 * 那种还原恰好从长度尺子底下走过去。`judgeRestoreByteEqual` 会把这种文件单独点名。
 * 还有一条要写清：还原写回的是**磁盘上那几份**，引擎的内存索引要到下次启动才重读
 * ⇒ 下一轮开头那次 `insight_list_datasets` 会再核一遍，本轮不声称"界面已经看得到"。 */
/* 数据集、prefs、会话与导出包的最终还原统一移到第 ⑰ 步之后；提前退出走 finishEarly 的同一套 finalizer。 */
/* 专用模拟器上的收场：本轮产出的报告历史写进了 prefs，跑完还原成备份（用户手机还原许可恒 false）。
 * 先还原、再停机，但**停机不是无害的**：进程被停时 Android 会把 SharedPreferences 内存里那一份刷回盘上，
 * 那一刷正盖在我们刚写的这份之上——所以这里停机之后还要再对一次哈希，被盖掉就补写一次
 * （这时候已经没有活进程会再盖它了）。2026-10-31 首跑实测：第一次写回后设备侧哈希仍对不上，
 * 差的正是这最后一次 flush。 */
/* prefs 还原统一移到第 ⑰ 步之后，由 restoreUiState 与正常/提前路径共用。 */
/* 批 AA：真机这一路的许可本身也要有一格账——**是五件齐了才回写，还是哪一件不成立所以没回写**。
 * 没有这一格，"界面上没还原"与"按许可本来就不该还原"在产物里同形（C-040 那一族）。 */
if (!emulatorMode && allowWipeReal) {
  record('真机上回写 prefs 走的是有凭据的许可（型号自证 / 未过期 / 范围含 prefs / 备份逐字节）',
    prefsAdmission.proceed === true,
    prefsAdmission.proceed === true
      ? `${prefsAdmission.note} · 备份回执：${prefsReceipt.note}`
      : `不回写：${prefsAdmission.reasons.join('；') || '备份回执不齐'}`);
  /* 下游那两格（prefs 还原 / 逐字节同哈希）的宣布挪到下面统一做：按它们**自己的守卫**
   * `canRestoreUi` 说，不再分是哪条分支拒的（批 AJ）。 */
} else {
  /* 批 AO（模拟器替代轮 w28 照出来的一条欠账）：这一格原来的守卫是 `!emulatorMode`，于是走模拟器时
   * 两支都不进——`D-135` 既不进账也没人宣布，汇总里落成 `[!] 有 1 条既没跑也没人宣布跳过`，
   * 而 `[采证分档]` 那句"未跑共 3 格"与末行"未跑 4"差的正是它。按批 AJ 那条口径改成"谁没跑谁说"：
   * 模拟器上这一格**结构上**不在它的数据中心（它量的是真机 prefs 回写的那套有凭据许可），来历＝没许可。
   * 组名仍是字面量，可变的那半句放进第三参数（D5-T-261：名单要靠字面形状被数到）。 */
  skipGroup('真机 prefs 回写那一格（有凭据的许可）',
    ['真机上回写 prefs 走的是有凭据的许可（型号自证 / 未过期 / 范围含 prefs / 备份逐字节）'],
    emulatorMode
      ? '本轮走的是登记的专用模拟器：这一格量的是**真机**上回写 prefs 的那套有凭据许可（型号自证 / 范围含 prefs / 备份逐字节），模拟器上没有它可取证的现场（不是失败，是结构上没做）'
      : '本轮没请求 --allow-wipe-real：真机回写 prefs 的许可不生效（不是失败，是没做）', 'no-permission');
}
/* 批 AJ（真机第十一轮汇总里那句"有 4 条既没跑也没人宣布跳过"的其中两条）：
 * 这两格的守卫是 `canRestoreUi`，可宣布却挂在"真机 + 许可被拒"那一支里——于是"本轮没请求
 * --allow-wipe-real"那种最常见的走法把它们留在了**没人解释的欠账**里：分母悄悄少两格，
 * 读的人会把"少了 2 格"读成"只坏了 2 格"。改成按各自的守卫宣布：谁没跑谁说，说得对上号。 */
if (!canRestoreUi) {
  skipGroup('prefs 还原两格（本轮没有还原许可）',
    ['本轮的 UI 状态写入已还原成备份（专用模拟器）', '还原写回的 prefs 与备份同哈希（逐字节，不只看长度）'],
    emulatorMode
      ? 'prefs 没备份成功：没有可信的备份就没有还原目标，这两格无处取证'
      : `${allowWipeReal ? `五件闸没过（${prefsAdmission.reasons.join('；') || '备份回执不齐'}）` : '本轮没请求 --allow-wipe-real：真机不回写 prefs'}${uiBackupOk ? '' : '；prefs 备份也没成功'}`, 'no-permission');
}
/* 会话清理移到第 ⑰ 步之后，确保追问新写的会话也进入本轮清理集合。 */
/* 收场第二件：把音量与铃声模式逐格还原成开跑前的备份，再读回来核对（2026-11-01 硬约束的
 * 后半段——只置静不还原，等于把用户的设备留在"测试状态"）。还原动作与提前收场那条路共用
 * 同一个 `restoreAudio()`（备份是 `null` 的那一格用 `settings delete` 退回"没写过"，
 * 而不是 `put` 一个我们凭空选的数：还原的目标是**回到原样**，不是"看起来正常"）。 */
const audioRestore = restoreAudio();
record('跑完音量与铃声模式已逐格还原成备份', audioRestore.ok, audioRestore.note);
/* 批 AX（`T-STAYON-1` / **D5-T-284**）：与静音同一族的最后一件——本轮写过的**设备设置**逐格写回原值并读回。
 * 立案那一轮这一格是空的：`svc power stayon true` 发出去就没人管，跑完留在 15 上。
 * `restoreDeviceWrites()` 一条都没写过时返回 `null` ⇒ 那种轮次**不会**留下一条"还原成功"的绿。 */
const writesRestore = restoreDeviceWrites('normal');
if (writesRestore) {
  record('本轮写过的设备设置都还原成动笔前的原值（读回逐字相等）', writesRestore.ok, writesRestore.note);
} else {
  skipGroup('本轮的设备设置写与还原', ['本轮写过的设备设置都还原成动笔前的原值（读回逐字相等）'],
    '本轮没写成任何一格（读不到原值的键不去写）：还原没发生，这一格无处取证', 'not-run');
}
const imeRestore = restoreIme();
if (imeRestore) console.log(`  · [还原·输入法] ${imeRestore.note}`);
/* 批 AB：留证截图的有效性汇总。真机第六轮那张 1200×2670 的**全黑图**在"字节数 > 5000"这把
 * 尺子下打了 ✓——一张没有任何内容的画面不能当"用户看得到这一屏"的证据。
 * 这里不替换各条留证判据本身（它们仍在），而是补一格总账：只要有一张是黑帧/读不出，
 * 这一格就红，并把是哪几张、实测值多少列出来。 */
const blankShots = shotsLog.filter((s) => !s.ok);
record('本轮留证截图没有全黑帧（亮像素占比与平均亮度实测）', blankShots.length === 0,
  blankShots.length === 0
    ? `${shotsLog.length} 张都有内容（最暗的一张：${shotsLog.map((s) => s.note).sort((a, b) => a.localeCompare(b))[0] || '（无）'}）`
    : `${blankShots.length}/${shotsLog.length} 张不是有效画面：${blankShots.map((s) => `${s.name}（${s.note}）`).join('；')}`);
/* 回归导出包清理移到第 ⑰ 步之后，覆盖设置页与进程内诊断包两次导出。 */

/* 批 CV（2026-11-15）：**「引擎日志（证据）」与「引擎生命周期留证」两整段退役**。
 * 立案形状：它们按 11 条引擎生命周期日志模式 + `启动 Node` / `解压 payload` 数命中，
 * 而那些日志的发出方（`EngineSupervisor` / `EngineLauncher`）已随 CT-1-f 删除——
 * 现读 app 源码对那 10 条模式**全部零命中**。于是这两段每轮只能印出 11 个 0 加
 * 「引擎启动轮次 0 … 看门狗重启 ⇒ 代号推进 ⇒ 令牌换新」，最后那句机制也已不存在。
 * 真机轮产物实证（`android/build/cu-real-round-3.txt`）逐行就是那些 0。
 * 这正是 CT-1-f 设计件警告过的**空壳段落**：「步骤还在、里面什么都不测」比一个已知阻塞的驱动更坏。
 * 它们**不进分母**（从来只 console.log、不 record），所以退役不动台账；
 * 崩溃留证（下面那段 `AndroidRuntime:E`）自己独立读 logcat，与本段无关，一条不动。
 * 取代者＝无：进程内那一路的生命周期由第 ⑰ 段那九格承担，不在这里造一份空证据。 */

/* ---------------------------------------------------------------------------
 * [17/17] 进程内那一路（T-DEVICE-INPROCESS-1）
 *
 * 为什么这一段必须存在：`device-check.mjs` 在此之前**零处**提到 `in-process` / `analysisPath`
 * ——CT-1 整条迁移的目标路径没有任何自动设备判据，而 CT-1-f 那天要删掉另一条路径。
 * 先立取代格、再退役旧格（D7 执行纪律③），所以这段是删除刀的**前置**，不是收尾后的补账。
 *
 * 三条记账纪律（与前面各段同一口径，不新造规矩）：
 * · 凡取值来自界面帧的格子一律走 `evidence()` / `recordSeen()` / `recordGone()`——它们会把自己
 *   登记成界面帧证据，冻结帧在场时按未跑折走而不是产品红（批 AJ / D5-T-392 那一族）；
 * · 读 prefs / 会话 / zip 的是**文件**，不是帧，所以那些格用 `record()`，并且"没读到"一律
 *   交 `null` 再单独一档，不折成 0 也不折成 false（C-040）；
 * · 破坏性动作（切用户开关）只允许发生在登记过的专用机上；不合规就整段按 `not-run` 宣布，
 *   而不是"顺手放宽一档"。
 * ------------------------------------------------------------------------- */
console.log('\n[17/17] 进程内那一路：开关 → 报告 → 追问 → 会话 → 诊断包 → 目录 → 自证 → 还原');
await wakeGuard('第 ⑰ 步（进程内那一段之前）');
/* 这一段两次都在段首读到「前台不是本应用（`com.wanderingfatfish.app`）」，于是九格整组按未跑记账
 * （2026-11-13 模拟器两轮实录）。那个结论本身是对的（宁可未跑也不编绿），但**还没试过把页拉回来**：
 * 别的应用抢到前台是这一轮的对手，不是产品的界面。所以先按其他地方同一条做法 `am start` 拉一次，
 * 再把"拉了几次、拉回没有"原样写进 note——拉不回来仍走采集失效那一档，不硬判。 */
let ipFocusPulls = 0;
let ipFocusState = focusProbe('第 ⑰ 步：段首归属（拉回之前）').state;
while (ipFocusState === 'foreign' && ipFocusPulls < 2) {
  ipFocusPulls += 1;
  adb(['shell', 'am', 'start', '-n', ACTIVITY], 60000);
  await new Promise((r) => setTimeout(r, 2500));
  ipFocusState = focusProbe(`第 ⑰ 步：第 ${ipFocusPulls} 次拉回之后`).state;
}
const ipFocusNote = `段首归属 ${ipFocusState}（为拉回它 ` +
  (ipFocusPulls > 0 ? `按了 ${ipFocusPulls} 次 am start` : '不需要拉页') + '）';
/* 本段自己的屏幕尺寸。它原先定义在"找分析路径开关"那段前置里，批 CT-1-f 第四片拆闸时
 * 把定义一起拆掉了，而下面三处 swipeUp / 按钮在不在屏内还在用它 ⇒ 第 ⑰ 段从那天起
 * 一跑到追问就 `ReferenceError: size17 is not defined`（2026-11-14 模拟器轮实抓）。
 * 教训：拆一段前置时要把它**声明过的名字**逐个列出来，看还有谁在用——`node --check` 抓不到这种。 */
function seedInProcessFixture() {
  if (!emulatorMode || !target.dedicated) return { ok: false, note: '不是登记的专用模拟器：不直写私有沙箱' };
  const rows = Array.isArray(a9Typed.rows) ? a9Typed.rows.map((r) => r.canonical).filter(Boolean) : [];
  if (rows.length !== 5) return { ok: false, note: `第 ⑨ 步载荷只有 ${rows.length} 行，不能重建第 ⑰ 段夹具` };
  const csv = rows.join('\n');
  const columns = rows[0].split(',');
  const now = Date.now();
  const id = 'ds_' + crypto.createHash('sha256').update(`${REGRESSION_FIXTURE}\u0000${now}\u0000${csv}`).digest('hex').slice(0, 12);
  const doc = { schema: 1, id, name: REGRESSION_FIXTURE, importedAt: now, rawCSV: csv, storedRows: 4, sourceRows: 4, columns, preserved: false, partial: false, scope: '完整数据', origin: null };
  const meta = { id, name: REGRESSION_FIXTURE, importedAt: now, rows: 4, columns };
  adb(['shell', `run-as ${PACKAGE} sh -c 'mkdir -p files/datasets'`], 30000);
  for (const [suffix, body] of [['.json', JSON.stringify(doc)], ['.csv', csv], ['.meta.json', JSON.stringify(meta)]]) {
    const wrote = adb(['shell', `run-as ${PACKAGE} sh -c 'cat > files/datasets/${id}${suffix}'`], 60000, Buffer.from(body));
    if (wrote.code !== 0) {
      deleteSandboxDataset(id);
      return { ok: false, note: `重建夹具写 ${suffix} 失败（exit=${wrote.code}）` };
    }
  }
  const inv = sandboxInventory();
  if (!inv.safe || !inv.ids.includes(id)) {
    deleteSandboxDataset(id);
    return { ok: false, note: '重建夹具后重读沙箱清单没有这一枚：第 ⑰ 段不跑' };
  }
  adb(['shell', 'am', 'force-stop', PACKAGE], 30000);
  sleepSync(1200);
  adb(['shell', 'am', 'start', '-n', ACTIVITY], 30000);
  sleepSync(1800);
  inProcessFixtureId = id;
  datasetId = id;
  return { ok: true, id, note: `第 ⑯ 步清场后重建专用夹具 ${id}（${REGRESSION_FIXTURE}）` };
}

function cleanupInProcessFixture() {
  if (!inProcessFixtureId) return null;
  const id = inProcessFixtureId;
  inProcessFixtureId = null;
  const removed = deleteSandboxDataset(id);
  return { ok: removed.ok, note: removed.note };
}

const size17 = screenSize();
const INPROCESS_TITLES = [
  '进程内那一路出的报告抬头与由谁生成各归各',
  '不使用 AI 模型档的追问在界面上答得出（不写失败横幅）',
  '追问的问题与回答都落进本机会话',
  '本机会话把这份报告挂上（reportId 与归档同枚）',
  '诊断包在本机生成并点名缺席材料',
  '能力清单卡念 core 的声明而不是引擎目录',
];


/** 文件读不出与"读出来是空"分开：`null` 一路交出去，由调用方单独一档，不折成 0 / false。 */
function readAppFileViaRunAs(rel) {
  const r = adbCat(rel, 30000);
  if (r.code !== 0) return null;
  try {
    return r.buf.toString('utf8');
  } catch {
    return null;
  }
}

/** 应用把 access.selected 落在 FilePrefsStore（files/agent/prefs/<hex>.kv）；SharedPreferences 不再有这个键。 */
function readAccessSelectedFromFile() {
  const key = Buffer.from('access.selected').toString('hex');
  const raw = readAppFileViaRunAs(`files/agent/prefs/${key}.kv`);
  if (raw === null) return null;
  const text = raw.trim();
  /* adbCat 会把 cat 的报错并进 stdout；"文件不存在"不是"选中了这串错误"。 */
  if (!text || /No such file|Permission denied|^cat:/m.test(text)) return null;
  return text;
}

/** 最新那份会话：`ls -t` 交顺序、`adbCat` 交字节；读不回来一律 `null`，不折成"空会话"。 */
function readLatestSessionJson() {
  const listed = adb(['shell', 'run-as', PACKAGE, 'ls', '-t', 'files/sessions'], 30000);
  if (listed.code !== 0) return null;
  const first = listed.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.endsWith('.json'))[0];
  if (!first) return null;
  const raw = readAppFileViaRunAs(`files/sessions/${first}`);
  if (raw === null) return null;
  try {
    JSON.parse(raw);
    return raw;
  } catch {
    return null;
  }
}

/** S-1 起报告归档落在 `files/reports/*.json`；目录读不回与"0 份"分开，不折成同一个数。 */
function readReportArchiveListing() {
  const r = adb(['shell', 'run-as', PACKAGE, 'ls', '-t', 'files/reports'], 30000);
  if (r.code !== 0) return { ok: false, names: [], output: r.out };
  const names = r.out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.endsWith('.json'));
  return { ok: true, names, output: r.out };
}

/** 报告历史条数：读盘上 `.json` 份数；旧 APK 没有该目录时退回 prefs `report.history`。 */
function readHistoryCount() {
  const listing = readReportArchiveListing();
  if (listing.ok) {
    return {
      known: true,
      count: listing.names.length,
      note: `报告历史 ${listing.names.length} 条（files/reports/*.json，不设上限；20 份起只提醒）`,
    };
  }
  const prefsRead = adbCat('shared_prefs/datainsight.ui.xml');
  const legacy = parseHistoryCount(prefsRead.code === 0 ? prefsRead.buf.toString('utf8') : '');
  if (/No such file/i.test(listing.output)) {
    return legacy.known && legacy.count > 0
      ? legacy
      : { known: true, count: 0, note: '没有报告归档目录（也没有旧 report.history）：本机一份报告都没存过' };
  }
  return { known: false, count: null, note: `报告归档目录读不出（${brief(listing.output, 60) || '无输出'}）` };
}

/** 最新一份归档：`ls -t` 交顺序、`adbCat` 交原文；读不回交 `null` 与空文件名。 */
function readLatestArchivedReportRaw() {
  const listing = readReportArchiveListing();
  if (!listing.ok || listing.names.length === 0) return { raw: null, name: '' };
  const first = listing.names[0];
  return { raw: readAppFileViaRunAs(`files/reports/${first}`), name: first };
}

/** 段内共用的行程：进某一页 → 回顶。`reveal` 只会把内容往上推，
 *  而这一段的每一步都可能在**别的页、且视口停在底部**开始（D-165 / D-160 两轮实测就是这样丢的）；
 *  没有这两步，"界面上找不到那颗键"读的是我方的行程，不是产品有没有。 */
async function ipGoto(tabLabel) {
  let entered = false;
  for (let attempt = 0; attempt < 2 && !entered; attempt++) {
    const frame = uiDump();
    const nav = findNodes(frame, tabLabel, { exact: true }).sort((a, b) => a.y - b.y);
    if (!nav.length) break;
    tapNodeLogged(frame, tabLabel, { exact: true, bottom: true });
    await new Promise((r) => setTimeout(r, 1800));
    const after = uiDump();
    entered = findNodes(after, '模型接入', { exact: true }).length > 0
      || findNodes(after, '存储', { exact: true }).length > 0;
  }
  await revealTop({ ratio: 0.6, maxSwipes: 12 });
  return entered;
}


if (!target.dedicated) {
  skipGroup('进程内那一段（目标不是登记过的专用机，不许翻用户开关）',
    INPROCESS_TITLES,
    `本轮目标是 ${target.note}：没登记为专用机 ⇒ 零写入、零开关；${ipFocusNote}`, 'not-run');
} else {
  const seeded = seedInProcessFixture();
  if (!seeded.ok) {
    skipGroup('进程内那一段（专用夹具重建失败）', INPROCESS_TITLES, seeded.note, 'not-run');
  } else {
      console.log(`  · [第 ⑰ 段夹具] ${seeded.note}`);
      /* ---- ② 报告：「分析」页交给智能体 → 聊天窗口里开始分析 ---- */
      let f17 = uiDump();
      /* 冷启动在慢机/并发模拟器下 1.8s 可能还未挂上底部导航：等导航在屏再点，别把启动慢记成没进聊天。 */
      for (let i = 0; i < 15 && !findNodes(f17, NAV_TARGET, { exact: true }).some((n) => n.y > size.h - 320); i++) {
        await new Promise((r) => setTimeout(r, 800));
        f17 = uiDump();
      }
      const navDs = findNodes(f17, NAV_TARGET, { exact: true }).sort((a, b) => a.y - b.y);
      if (navDs.length) {
        adb(['shell', 'input', 'tap', String(navDs[navDs.length - 1].x), String(navDs[navDs.length - 1].y)], 30000);
        await new Promise((r) => setTimeout(r, 1800));
        for (let i = 0; i < 6; i++) {
          const cur = uiDump();
          if (findNodes(cur, IMPORT_ENTRY_LABEL, { exact: true }).length || findNodes(cur, REGRESSION_FIXTURE, { exact: true }).length) break;
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      /* 「分析」页会**恢复上次打开的阅读页/聊天**，不是数据集列表（2026-11-22 多次实测）。
       * 先按返回退到列表，再找夹具；留在阅读页上滑多少次也读不到夹具卡。 */
      for (let i = 0; i < 3 && !findNodes(uiDump(), IMPORT_ENTRY_LABEL, { exact: true }).length; i++) {
        adb(['shell', 'input', 'keyevent', '4'], 30000);
        await new Promise((r) => setTimeout(r, 1000));
      }
      /* 先回顶、把夹具卡滚进视野：卡可能在屏外，而只找「交给智能体分析」会读到别的卡的单颗
       * （第 17 轮 D-159 的根）。与 D-051 同法：标题进屏后再小步把"标题+按钮同帧"等出来。 */
      for (let i = 0; i < 8 && !findNodes(uiDump(), IMPORT_ENTRY_LABEL, { exact: true }).length; i++) {
        swipeDown(size, 0.5);
        await new Promise((r) => setTimeout(r, 600));
      }
      let handFrame = await reveal(REGRESSION_FIXTURE, { exact: true, maxSwipes: 12 });
      for (let i = 0; i < 3; i++) {
        const hasT = findNodes(handFrame, REGRESSION_FIXTURE, { exact: true }).length > 0;
        const hasB = findNodes(handFrame, '交给智能体分析', { exact: true }).length > 0;
        if (hasT && hasB) break;
        swipeUp(size, 0.2);
        await new Promise((r) => setTimeout(r, 700));
        handFrame = uiDump();
      }
      /* 第 17 轮实测：这里原来取**第一颗**「交给智能体分析」，一屏多卡时进的是别人的数据集
       * （prose），那一轮报告抬头永远不来。与 D-051 用同一把卡归属绑定：只点落在夹具那一格里的那颗。 */
      const ipTitleNodes = findNodes(handFrame || uiDump(), REGRESSION_FIXTURE, { exact: true });
      const ipButtonNodes = findNodes(handFrame || uiDump(), '交给智能体分析', { exact: true });
      const ipIdBind = selectFixtureCard(findNodes(handFrame || uiDump(), datasetId, { exact: true }), { datasetId });
      const ipCardBind = ipIdBind.ok
        ? bindCardButton({ titleNodes: ipTitleNodes, buttonNodes: ipButtonNodes, fixtureTitle: REGRESSION_FIXTURE })
        : { ok: false, node: null };
      const toAgent = ipCardBind.ok && ipCardBind.node
        ? (adb(['shell', 'input', 'tap', String(ipCardBind.node.x), String(ipCardBind.node.y)], 30000), true)
        : false;
      const chatOpened = () => {
        const cur = uiDump();
        return findNodes(cur, '改设置', { exact: true }).length > 0
          || findNodes(cur, '收起设置', { exact: true }).length > 0
          || findNodes(cur, '继续追问', { exact: true }).length > 0;
      };
      let chatEntered = false;
      for (let i = 0; i < 6 && !chatEntered; i++) {
        await new Promise((r) => setTimeout(r, 900));
        chatEntered = chatOpened();
      }
      if (!chatEntered && ipCardBind.node) {
        adb(['shell', 'input', 'tap', String(ipCardBind.node.x), String(ipCardBind.node.y)], 30000);
        for (let i = 0; i < 6 && !chatEntered; i++) {
          await new Promise((r) => setTimeout(r, 900));
          chatEntered = chatOpened();
        }
      }
      /* 进聊天后视图可能停在报告底部，而设置气泡在**上方**（reveal 只往下扫）⇒ 先回顶。 */
      await revealTop({ ratio: 0.5, maxSwipes: 20 });
      /* 第 ⑰ 段是**另一次进聊天**：新聊天可能默认展开（按钮为「收起设置」），也可能保留
       * 上次收起态（按钮为「改设置」）。目标框与「开始分析」都在气泡里，两种初态都要认。 */
      for (let i = 0; i < 2 && !findNodes(uiDump(), '分析目标（可留空）', { exact: false }).length; i++) {
        const toggle = findNodes(uiDump(), '改设置', { exact: true })[0];
        if (!toggle) break;
        adb(['shell', 'input', 'tap', String(toggle.x), String(toggle.y)], 30000);
        await new Promise((r) => setTimeout(r, 1000));
      }
      /* 分析目标那一格**设计上可留空**（聊天设置气泡里 `ChatScreen.kt` 的 label「分析目标（可留空）」），
       * 而会话那一格要比的是「用户问过的话有没有落进会话」：留空时**两路都不写** user 行
       * （现读：`AppViewModel.kt:2355` 与 `:2594` 那两道同一句 `isNotBlank()` 闸）⇒ 两问两答那一格
       * 根本凑不出四条角色。2026-11-13 模拟器轮 D-161 的红就是这个形状：红的不是产品少写一行，
       * 是我方这一段的行程少输入了一句。所以这里先把目标输进去，再按角色序列判。 */
      /* 配框口径与第 ⑨ 步同一把：取**离 label 最近**的那颗，不是"容差内 y 最小的那颗"——
       * 这一屏上方还有别的输入框，按 y 升序取第一会配到别人身上。
       * 一次没配到就再取一帧重配（reveal 交回来的可能是冻结帧或半帧）；两次都没有才说"没定位到"。 */
      /* 配框口径（2026-11-14 第五轮帧级取证后改）：那一格**不是 EditText**——
       * 现读它被暴露成 `android.view.View`[clickable]（label y=1855、View y=1854），
       * 所以只认 `android.widget.EditText` 的 findEditors 在这一屏恒 0 颗。
       * 取"label 附近最近的可点输入件"：EditText 优先，其次可点 View；两者都没有才说没定位到。 */
      const goalNear = (frame) => {
        const label = frame ? findNodes(frame, '分析目标（可留空）', { exact: false })[0] : null;
        if (!label) return null;
        /* 第十轮焦点取证：点 label 旁那颗可点 View（Δy≈1）IME 全程不开、mServedView 恒 DecorView
         * ⇒ 它不是输入件。真正的输入件是带 hint「例如：…」的那格（Δy≈126，旧窗口 120 把它切掉了）。
         * 优先级：EditText > hint 占位节点 > 可点 View；窗口放宽到 220 把 hint 纳进来。 */
        const cands = parseFrameNodes(frame)
          .filter((n) => Number.isFinite(n.y) && Math.abs(n.y - label.y) < 320)
          .map((n) => ({
            n, d: Math.abs(n.y - label.y),
            kind: n.class === 'android.widget.EditText' ? 0
              : (String(n.text ?? '').includes('例如') ? 1
                : (n.clickable && n.class === 'android.view.View' ? 2 : 3)),
          }))
          .filter((x) => x.kind < 3)
          .sort((a, b) => a.kind - b.kind || a.d - b.d);
        return cands[0]?.n ?? null;
      };
      let goalFrame = await reveal('分析目标（可留空）', { exact: false, maxSwipes: 14 });
      let goalBox = goalNear(goalFrame);
      if (!goalBox) {
        await new Promise((r) => setTimeout(r, 1200));
        goalFrame = uiDump();
        goalBox = goalNear(goalFrame);
      }
      /* 帧级取证（D5/D4 2026-11-14 挂的那条）：配框口径改成"取最近 + 重取帧重配"之后 D-161 仍红，
       * 说明成因不在"配到错的那颗"。把这一屏的四个读数原样打出来，下一轮就能分清是
       * reveal 没滚到 / label 不在 / 260px 内没有 EditText 三者里的哪一个——不猜。 */
      {
        const gLabelHits = goalFrame ? findNodes(goalFrame, '分析目标（可留空）', { exact: false }).length : -1;
        const gEditors = goalFrame ? findEditors(goalFrame) : [];
        console.log(`  [分析目标格] 帧 ${goalFrame === null ? 'null（reveal 没交回帧）' : `${goalFrame.length} 字节`}` +
          ` · label 命中 ${gLabelHits} · EditText ${gEditors.length} 颗（y=${gEditors.map((n) => n.y).join(',') || '无'}）` +
          ` · 配到 ${goalBox ? `(${goalBox.x},${goalBox.y})` : 'null'}`);
        /* 整帧 0 颗 EditText 时还要再问一层：那一格到底被暴露成什么 class、在不在屏内。
         * 三种成因（没 compose 出来 / 别的 class / 在屏外）修法完全不同，不许猜。 */
        if (goalFrame && gEditors.length === 0) {
          const gLabel = findNodes(goalFrame, '分析目标（可留空）', { exact: false })[0];
          const near = gLabel ? parseFrameNodes(goalFrame)
            .filter((n) => Number.isFinite(n.y) && Math.abs(n.y - gLabel.y) < 320)
            .slice(0, 12)
            .map((n) => `${n.class || '?'}@y${n.y}${n.clickable ? '[clickable]' : ''}${n.text ? `「${String(n.text).slice(0, 14)}」` : ''}`) : [];
          console.log(`  [分析目标格·class] label y=${gLabel ? gLabel.y : '无'} · 附近 ${near.length} 个节点：${near.join(' / ') || '无'}`);
        }
      }
      let typedGoal = { sent: false, canonical: '', verdict: { safe: false, reasons: ['分析目标那一格没定位到'] } };
      /* 焦点取证（D4 2026-11-14 挂的第四层）：字送出了但 EditText 恒空 ⇒ 要分清
       * ① 第二下把展开件点回去了（toggle）、② 焦点从未落到 EditText、③ 焦点落了但注入没被接收。
       * 读 input_method 的 served/focused view + IME 是否开着，每次点按前后各打一次。 */
      const gFocus = (tag) => {
        const r = adb(['shell', 'dumpsys', 'input_method'], 30000);
        const lines = String(r.out ?? '').split(/\r?\n/)
          .filter((l) => /mServedView=|mFocusedView=|mInputShown=|mCurMethodId=/.test(l))
          .map((l) => l.trim().replace(/\s+/g, ' ').slice(0, 90));
        console.log(`  [焦点·${tag}] ime=${imeShown()} · ${lines.join(' | ') || '读不到 input_method'}`);
      };
      if (goalBox) {
        gFocus('点View前');
        adb(['shell', 'input', 'tap', String(goalBox.x), String(goalBox.y)], 30000);
        await new Promise((r) => setTimeout(r, 1000));
        gFocus('点View后');
        /* 第八轮取证：点那颗可点 View（y≈1809）之后，真正的 EditText 才在**下方约 126px** 出现
         * （读回 `EditText@y1935「」` + hint 仍在）⇒ 第一下只是把格子展开，焦点没落到输入件上，
         * 紧接着送的字哪儿也没进。所以这里重取一帧、找到新出现的 EditText 再点它一次，然后才送字。 */
        {
          const gOpen = uiDump();
          /* 批 UI-CHAT-1：聊天设置气泡里目标格**常驻** OutlinedTextField（label「分析目标（可留空）」
           * 一直在），不再有旧工作台那种"点一下才展开"的 toggle；这里仍重取一帧按 label/坐标
           * 配最近的那颗 EditText，兼容第一下只点到 label 层的情形。 */
          const gAnchor = findNodes(gOpen, '分析目标（可留空）', { exact: false })[0]
            ?? findNodes(gOpen, '例如：', { exact: false })[0]
            ?? { y: goalBox.y };
          const gEdit = findEditors(gOpen)
            .map((n) => ({ n, d: Math.abs(n.y - gAnchor.y) }))
            .filter((x) => x.d < 320)
            .sort((a, b) => a.d - b.d)[0]?.n ?? null;
          if (gEdit && (gEdit.x !== goalBox.x || gEdit.y !== goalBox.y)) {
            adb(['shell', 'input', 'tap', String(gEdit.x), String(gEdit.y)], 30000);
            await new Promise((r) => setTimeout(r, 900));
            gFocus('点EditText后');
          } else {
            gFocus('没找到独立EditText');
          }
        }
        /* 载荷必须 ASCII：`inputSafety` 明写非 ASCII 送不过去（本仓真机注释那句"传不了中文"）。
         * 原来这里写的是中文问句 ⇒ 闸一直拒发、目标恒空、会话凑不出四条角色，D-161 因此长期红；
         * 2026-11-14 第六轮把配框修好之后这一层才露出来。改成与本段追问同一口径的 ASCII 问句。 */
        typedGoal = typeText('which_store_sells_best', '分析目标输入框（进程内那一路）');
        await new Promise((r) => setTimeout(r, 800));
        gFocus('送字后');
        /* 第十二轮：焦点终于落上（ime=true）但总数反降——键盘开着挡住后面的「开始分析」。
         * 送字后收键盘（与追问段同款）：BACK 只藏 IME 不清文本；该格 onDone 也会 clearFocus。 */
        for (let i = 0; i < 2 && imeShown(); i++) {
          adb(['shell', 'input', 'keyevent', '4'], 30000);
          await new Promise((r) => setTimeout(r, 900));
        }
        /* 送字后读回那一格附近的文本：它不是 EditText，`editorTexts` 读不到 ⇒
         * 改读该坐标附近节点的 text，看送出去那串到底有没有出现在这一格（第三层取证）。 */
        {
          const gAfter = uiDump();
          const gNear = parseFrameNodes(gAfter)
            .filter((n) => Number.isFinite(n.y) && Math.abs(n.y - goalBox.y) < 160)
            .map((n) => `${n.class || '?'}@y${n.y}「${String(n.text ?? '').slice(0, 30)}」`);
          console.log(`  [分析目标格·读回] ${gNear.join(' / ') || '附近无节点'}`);
        }
      }
      const settingsOpen = findNodes(uiDump(), '分析目标（可留空）', { exact: false }).length > 0
        || findNodes(uiDump(), '收起设置', { exact: true }).length > 0;
      const startFrame = await revealSweep('开始分析', { exact: true, maxSwipes: 14, ratio: 0.2 });
      const started = startFrame && tapNode(startFrame, '开始分析', { exact: true });
      const runReady = judgeInProcessRunReady({ chatEntered, settingsOpen, goalLocated: Boolean(goalBox), goalSent: typedGoal.sent, startTapped: Boolean(started) });
      /* 报告是算出来的，不是点完就画完的：**轮询**到抬头出现或超时，不"等满 N 秒"。
       * 前置行程没齐时不等 90 秒——那会把我方没进聊天/没送目标误记成"报告没出"。 */
      let headerFrame = uiDump();
      const deadline = Date.now() + (runReady.ok ? 90000 : 0);
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        headerFrame = uiDump();
        if (/本机分析（进程内）/.test(headerFrame) || /这一轮|没成功|失败/.test(headerFrame)) break;
      }
      const hasHeader = findNodes(headerFrame, '本机分析（进程内）', { exact: false }).length > 0;
      const executorLine = parseFrameNodes(headerFrame)
        .map((n) => n.text || n.desc || '')
        .find((t) => /由谁生成|不使用 AI 模型（固定规则）/.test(t)) || '';
      if (!runReady.ok) {
        skipGroup('进程内报告段未起跑（前置行程未齐）',
          ['进程内那一路出的报告抬头与由谁生成各归各'], runReady.note, 'not-run');
      } else {
        recordSeen('进程内那一路出的报告抬头与由谁生成各归各',
          hasHeader && executorLine !== '',
          hasHeader ? `抬头在场 · 由谁生成那句现读「${executorLine.slice(0, 60)}」` : '九十万毫秒内没采到进程内报告的抬头',
          '这一帧里没有「本机分析（进程内）」，而本轮出现过屏在变、树不变——采不到不等于报告没出');
      }

      /* ---- ③④⑤ 追问 + 会话写侧两点 ----
       * 批 UI-CHAT-1：② 之后界面就停在这条记录的聊天里，追问输入区在底部常驻——
       * 原来这里跳「概览」是旧 IA（工作台住在概览）的残留，跳过去反而离开了聊天。 */
      const fuFrame = await reveal('继续追问', { exact: true, maxSwipes: 18 });
      const cardSeen = Boolean(fuFrame) && findNodes(fuFrame, '继续追问', { exact: true }).length > 0;
      const editors = cardSeen ? findEditors(fuFrame) : [];
      /* 与第 ⑫ 段同一口径：卡标题先进屏、输入框还在屏外，这时候取框就会误报"卡里没有可点的输入框"
       * （2026-10-27 模拟器实抓那一条的同一个形状）。所以要小步再滑到框真的定位到为止，不是赌一帧。 */
      let ipFuFrame = fuFrame;
      let ipEditors = editors;
      let box = cardSeen ? findFollowupEditor(ipFuFrame, ipEditors) : null;
      for (let i = 0; cardSeen && !box && i < 4; i++) {
        swipeUp(size17, 0.25);
        await new Promise((r) => setTimeout(r, 1100));
        ipFuFrame = uiDump();
        ipEditors = findEditors(ipFuFrame);
        box = findFollowupEditor(ipFuFrame, ipEditors);
      }
      if (!box) {
        skipGroup('追问一轮（进程内那一路）',
          ['不使用 AI 模型档的追问在界面上答得出（不写失败横幅）', '追问的问题与回答都落进本机会话',
            '本机会话把这份报告挂上（reportId 与归档同枚）'],
          '追问卡里没有可点的输入框', 'not-run');
      } else {
        adb(['shell', 'input', 'tap', String(box.x), String(box.y)], 30000);
        await new Promise((r) => setTimeout(r, 1400));
        const typed = typeText('topstore', '追问输入框（进程内那一路）');
        await new Promise((r) => setTimeout(r, 900));
        /* 先收键盘再点按钮（与 Node 那一路同一动线口径）：键盘弹着时按钮在屏外。 */
        for (let i = 0; i < 2 && imeShown(); i++) {
          adb(['shell', 'input', 'keyevent', '4'], 30000);
          await new Promise((r) => setTimeout(r, 900));
        }
        let askBtn = null;
        for (let i = 0; i < 4; i++) {
          const fx = uiDump();
          const hits = findNodes(fx, '继续追问', { exact: true }).sort((a, b) => a.y - b.y);
          askBtn = hits.length ? hits[hits.length - 1] : null;
          if (askBtn && askBtn.y < size17.h - 200) break;
          swipeUp(size17, 0.3);
          await new Promise((r) => setTimeout(r, 1000));
        }
        if (askBtn) {
          adb(['shell', 'input', 'tap', String(askBtn.x), String(askBtn.y)], 30000);
        }
        /* 与第 ⑫ 段同一条：无条件滑到底（多余的空操作），别被"屏变树不变"骗停。 */
        for (let k = 0; k < 30; k++) {
          swipeUp(size17, 0.6);
          await new Promise((r) => setTimeout(r, 200));
        }
        let ansFrame = '';
        const aDead = Date.now() + 60000;
        while (Date.now() < aDead) {
          await new Promise((r) => setTimeout(r, 2000));
          ansFrame = uiDump();
          if (/追问】|答案取自本仓事实账本|这一轮追问没成功/.test(ansFrame)) break;
          swipeUp(size17, 0.2);
          await new Promise((r) => setTimeout(r, 500));
        }
        const texts = parseFrameNodes(ansFrame).map((n) => n.text || '');
        const answered = texts.some((t) => /追问】/.test(t));
        const hasProvenance = texts.some((t) => /没有调用模型|这一问的答复由本机计算/.test(t));
        const failedBanner = texts.some((t) => /这一轮追问没成功/.test(t));
        /* 这一格的取值**全部来自界面帧**，所以走 `recordSeen`：它会自动登记进界面帧名册，
         * 冻结帧在场时按未跑折走而不是产品红。上一轮我把三格帧判据写成 `record`，
         * 于是 `D-149` 当场喊"红话写着屏幕上没看到、却不在名册上"——那是我自己的记账缺陷，
         * 不是产品的（批 AJ / D5-T-392 那一族的复发）。 */
        if (modelIsolation.claim !== 'deterministic') {
          skipGroup('进程内追问确定性出处（模型通道无事实账本声明）',
            ['不使用 AI 模型档的追问在界面上答得出（不写失败横幅）'],
            `本轮选中来源=${selectedAccess.id ?? '默认档'}（${modelIsolation.claim}）：模型追问不声称事实账本同源，本格由规则腿取证；本轮答复抬头=${answered} · 失败横幅=${failedBanner}`,
            'not-run');
        } else {
          recordSeen('不使用 AI 模型档的追问在界面上答得出（不写失败横幅）',
            answered && hasProvenance && !failedBanner,
            `答复抬头在场=${answered} · 出处那句在场=${hasProvenance} · 失败横幅在场=${failedBanner}`
              + ` · 载荷送出去=${typed.sent ? `「${typed.canonical}」` : '被闸门拒发：' + typed.verdict.reasons.join('；')}`,
            '这一帧里没有追问答复那几行，而本轮出现过屏在变、树不变——采不到不等于追问没答');
        }
        /* 会话写侧：这一格读的是**文件**，不是帧。`reportId` 与归档同枚这件事只有盘上能证。 */
        const sessRaw = readLatestSessionJson();
        if (sessRaw === null) {
          record('追问的问题与回答都落进本机会话', false, 'run-as 读不回最新那份会话：这一格没有读数，不折成"零条消息"');
          record('本机会话把这份报告挂上（reportId 与归档同枚）', false, '同一枚前提：会话读不出，reportId 无从比');
        } else {
          const s = JSON.parse(sessRaw);
          const roles = (s.messages || []).map((m) => m.role);
          const tail = roles.slice(-4).join('/');
          /* 第三层取证（D4 2026-11-14 挂的那条）：目标已送出而会话仍缺那条 user 行时，
           * 把 messages 逐条打出来——分清是"字没进格"还是"进了格产品没写行"，不猜。 */
          console.log(`  [会话·逐条] ${(s.messages || []).map((m, i) => `${i}:${m.role}「${String(m.content ?? '').slice(0, 28)}」`).join(' / ') || '（空）'}`);
          /* 判的是**本轮两问两答的次序**，不是"user 行有几条"：数条数那种写法把"用户没填目标"
           * 那一形读成产品少写一行（现读两路同一句 `isNotBlank()` 闸，`AppViewModel.kt:2355`/`:2594`），
           * 而这一段现在先填了目标，四条角色必须逐位对上 ⇒ 少一行或多一行都红。 */
          record('追问的问题与回答都落进本机会话',
            s.agentId === 'stragent-in-process' && tail === 'user/assistant/user/assistant',
            `agentId=${s.agentId} · 末尾四条角色=${tail || '会话读不出'} · 目标那句送出=${typedGoal.sent ? `「${typedGoal.canonical}」` : '没送出（' + typedGoal.verdict.reasons.join('；') + '）'}`);
          const archLatest = readLatestArchivedReportRaw();
          const archParsed = archLatest.raw !== null ? parseArchivedReportJson(archLatest.raw) : null;
          const archHas = archParsed?.known === true && String(s.reportId || '').length > 0
            && archParsed.id === String(s.reportId);
          record('本机会话把这份报告挂上（reportId 与归档同枚）',
            Boolean(s.reportId) && archHas,
            `会话 reportId=${String(s.reportId ?? '读不出').slice(0, 60)} · 归档文件 ${archLatest.name || '（读不到）'} 的 id=`
              + `${archParsed?.known ? String(archParsed.id).slice(0, 60) : (archParsed?.note || '读不出')} ⇒ 同枚=${archHas}`
              + `（拿记录自己的键比，不拿"关于它的叙述"比）`);
        }
      }

      /* ---- ⑥ 诊断包：回执四行 + 拉回 zip 逐条目 ---- */
      await ipGoto('设置');
      const diagFrame = await reveal('导出诊断包', { exact: true, maxSwipes: 14 });
      const diagBtn = diagFrame ? findNodes(diagFrame, '导出诊断包', { exact: true }) : [];
      const diagExportAdmission = canExportDiagnostics();
      if (!diagExportAdmission.ok) {
        skipGroup('进程内诊断包（导出基线不可读或容量满）',
          ['诊断包在本机生成并点名缺席材料'], diagExportAdmission.note, 'no-basis');
      } else if (!diagBtn.length) {
        recordSeen('诊断包在本机生成并点名缺席材料', false,
          '这一帧里没把「导出诊断包」那颗键采进来（回顶并下扫 14 次之后仍未见）；CT-1-f 之后这一格若真缺就是功能没出口',
          '这一帧里没有那颗键，而本轮出现过屏在变、树不变——采不到不等于入口不在');
      } else {
        tapNode(diagFrame, '导出诊断包', { exact: true });
        await new Promise((r) => setTimeout(r, 5000));
        let receipt = uiDump();
        const exportZipName = (frame) => (parseFrameNodes(frame).map((n) => n.text || '')
          .find((t) => /DataInsight-diagnostics-[\d-]+\.[\d]+\.zip/.test(t)) || '').trim();
        let zipName = exportZipName(receipt);
        for (let i = 0; i < 15 && !zipName; i++) {
          syncSleep(1000);
          receipt = uiDump();
          zipName = exportZipName(receipt);
          if (!zipName) {
            const now = listExports();
            if (now.safe) {
              const created = now.bundles.filter((n) => !exportsBaseline.bundles.includes(n) && !createdExportNames.has(n));
              if (created.length) zipName = created[created.length - 1];
            }
          }
        }
        if (zipName) registerCreatedExport(zipName);
        const entryLine = parseFrameNodes(receipt).map((n) => n.text || '')
          .find((t) => /^\d+ 项$/.test(t)) || '';
        const file = zipName ? readAppFileWhenReady(`files/export/${zipName}`, { attempts: 6, delayMs: 500 })
          : { code: 1, buf: Buffer.alloc(0), attempts: 0 };
        const bundleZip = file.code === 0 ? readZipCentral(file.buf)
          : { ok: false, reason: `exec-out 没读回字节（${file.attempts} 次）`, entries: [] };
        const names = bundleZip.entries.map((e) => e.name);
        const mani = bundleZip.entries.find((e) => e.name === 'manifest.json');
        let manifest = null;
        try {
          manifest = mani ? JSON.parse(mani.data.toString('utf8')) : null;
        } catch {
          manifest = null;
        }
        record('诊断包在本机生成并点名缺席材料',
          Boolean(manifest) && manifest.origin === 'in-process'
            && names.length === 5 && Array.isArray(manifest.missing) && manifest.missing.length === 3
            && manifest.missing.every((m) => m && m.name && m.why),
          `中央目录 ${names.length} 条（${bundleZip.reason}）：${names.join('/') || '空'}`
            + ` · manifest.origin=${manifest ? manifest.origin : '清单读不出'}`
            + ` · 缺席点名 ${(manifest && manifest.missing ? manifest.missing : []).map((m) => m.name).join('/') || '无'}`
            + `（每件都要带 why，否则"没这件"会变成说不清的缺件）· 回执那三行由「回执给出包名/体积/条目」那一格管，本格只比包内字节`);
      }

      /* ---- ⑦⑧ 能力清单卡 + 接入自证（都是帧判据，走 evidence） ---- */
      /* 这两步在同一页、但前一步（导出诊断包）把视口留在了页面下段 ⇒ 再来一次"进页 + 回顶"，
       * 否则 `reveal` 推不到上面的卡（D-165 那一轮就是这么"找不到那颗键"的）。 */
      await ipGoto('设置');
      const catFrame = await reveal('本机能力清单', { exact: false, maxSwipes: 14 });
      const catOpen = catFrame ? tapNode(catFrame, '展开本机能力清单', { exact: false }) : false;
      await new Promise((r) => setTimeout(r, 1200));
      const catShown = uiDump();
      const subtitle = parseFrameNodes(catShown).map((n) => n.text || '')
        .find((t) => /str-agent core 此刻声明的能力面/.test(t)) || '';
      const declared = parseFrameNodes(catShown).map((n) => n.text || '')
        .filter((t) => /（agent-report|（agent-followup|（service|（agent-review|（agent-editorial/.test(t));
      evidence('能力清单卡念 core 的声明而不是引擎目录',
        judgePresence({
          found: subtitle !== '' && declared.length > 0,
          captureFailed: captureFailed(),
          note: subtitle === '' ? '副标题那句 core 声明不在屏上：这一路念的还是引擎目录'
            : `副标题在场 + 现读到 ${declared.length} 条 core 声明（${declared.slice(0, 3).join('、')}…）`,
          staleNote: '这一帧里没有能力清单卡，而本轮出现过屏在变、树不变——采不到不等于卡不在',
        }),
        '能力清单卡念 core 声明（本轮采集失效）');
      /* 模型服务卡只负责配置；分析页自动读取已配置后端，不再有独立自证卡。
       * 第 ⑭ 步之后可能已回到设置一级页，先走用户那颗「打开模型与接入」再找二级页的卡。 */
      const serviceEntryFrame = await revealSweep('打开模型与接入', { exact: true, maxSwipes: 14, ratio: 0.2 });
      const serviceEntry = findNodes(serviceEntryFrame, '打开模型与接入', { exact: true })[0];
      if (serviceEntry) {
        adb(['shell', 'input', 'tap', String(serviceEntry.x), String(serviceEntry.y)], 30000);
        await new Promise((r) => setTimeout(r, 1200));
      }
      const serviceFrame = await revealSweep('模型接入', { exact: true, maxSwipes: 14, ratio: 0.2 });
      const serviceHit = findNodes(serviceFrame, '模型接入', { exact: true })[0];
      recordSeen('设置页「模型与接入」入口可达，页内「模型接入」卡在且不再展示动作效果核对',
        Boolean(serviceHit) && !serviceFrame.includes('动作效果核对') && !serviceFrame.includes('模型通道'),
        serviceHit ? '模型服务卡在屏上，动作效果核对与模型通道均已下架' : '没采到模型服务卡',
        '没采到模型服务卡，而本轮出现过屏在变、树不变——采不到不等于卡不在');
      const fixtureCleanup = cleanupInProcessFixture();
      if (fixtureCleanup) console.log(`  · [第 ⑰ 段夹具] 收场：${fixtureCleanup.note}`);
    }
}

/* 第 ⑰ 段之后统一收场：数据集、prefs、会话与导出包都覆盖本轮全部写入。 */
if (wipeState) {
  const restored = restoreDatasets();
  if (restored.state === 'gap') {
    skipGroup('数据集还原读不回（正常收场）',
      ['真机清场后数据集逐字节还原成备份（不只看长度）'], restored.note, 'no-basis');
  } else {
    record('真机清场后数据集逐字节还原成备份（不只看长度）', restored.ok,
      `${restored.note} · 写回的是磁盘那份`);
  }
}
const uiRestore = restoreUiState();
if (uiRestore) {
  if (uiRestore.state === 'gap') {
    skipGroup('prefs 还原读不回（正常收场）',
      ['本轮的 UI 状态写入已还原成备份（专用模拟器）', '还原写回的 prefs 与备份同哈希（逐字节，不只看长度）'],
      `${uiRestore.restoreCheck.note}；设备侧哈希=${uiRestore.devHash || '读不到'}`, 'no-basis');
  } else {
    record('本轮的 UI 状态写入已还原成备份（专用模拟器）', uiRestore.writesOk && uiRestore.restoreCheck.ok,
      `${uiRestore.restoreCheck.note}${uiRestore.second === null ? '' : ' · 停机时被 flush 盖掉，已补写一次'}`);
    record('还原写回的 prefs 与备份同哈希（逐字节，不只看长度）', uiRestore.hashRestored,
      uiRestore.hashRestored ? `两侧同为 ${uiRestore.localHash.slice(0, 16)}…（${uiRestore.backupBytes.length} 字节）`
        : `设备侧 ${uiRestore.devHash.slice(0, 16) || '读不到'} · 本地 ${uiRestore.localHash.slice(0, 16)}…`);
  }
}
const sessionsRestore = cleanupNewSessions();
if (sessionsRestore.state === 'gap' || sessionsRestore.state === 'no-basis') {
  skipGroup('会话清理读不回（正常收场）',
    ['本轮新建会话按轮前基线清理（不删轮前已有会话）'], sessionsRestore.note, 'no-basis');
} else {
  record('本轮新建会话按轮前基线清理（不删轮前已有会话）', sessionsRestore.ok, sessionsRestore.note);
}
const exportsRestore = cleanupExports();
if (exportsRestore) {
  if (exportsRestore.state === 'gap') {
    skipGroup('回归导出包清理读不回（正常收场）', ['清理回归导出的诊断包'], exportsRestore.note, 'no-basis');
  } else {
    record('清理回归导出的诊断包', exportsRestore.ok, exportsRestore.note);
  }
}

/* 崩溃留证（EX-02 第 9 步「预期关流无 FATAL EXCEPTION」）。同样是证据不动分母。
 * 归属只认块里出现 `Process: <本包名>` 的那一块：用户手机上 logcat 是共享缓冲区，
 * 别家 App 的崩溃不能记到我们头上（记错了下一次真出事就没人信这条）。
 * 只取异常**类名**，不取 message —— 崩溃文案可能带路径或参数，铁律是不进报告。 */
const crashes = adb(['logcat', '-d', '-s', 'AndroidRuntime:E', '*:S'], 60000);
const crashBlocks = [];
let openBlock = null;
for (const line of crashes.out.split(/\r?\n/)) {
  if (/FATAL EXCEPTION/.test(line)) {
    openBlock = { owned: false, classes: [] };
    crashBlocks.push(openBlock);
    continue;
  }
  if (!openBlock) continue;
  if (line.includes(`Process: ${PACKAGE}`)) openBlock.owned = true;
  const cls = line.match(/([\w$.]+(?:Exception|Error))(?=:)/);
  if (cls && !openBlock.classes.includes(cls[1])) openBlock.classes.push(cls[1]);
}
const ours = crashBlocks.filter((b) => b.owned);
console.log(`  崩溃留证：本包 FATAL EXCEPTION ${ours.length} 块（缓冲区共 ${crashBlocks.length} 块）` +
  (ours.length ? `：${ours.map((b) => b.classes.slice(0, 3).join(' ← ') || '类名未取到').join(' | ')}`
    : ' —— 与「期望关流无 FATAL EXCEPTION」一致') +
  (crashes.code !== 0 ? '（[!] logcat 取崩溃块失败，这条留证本轮缺失）' : ''));

/* 本轮装的那枚包到底出自哪份代码——把结论单独列一行，读汇总的人不必回头翻第 ② 步。
 * 同样是"证据不动分母"：绿不绿由 D-119 那条判据负责，这里只把凭据摊开。
 * 字段名对齐 D12 C5 的 per-round 证据对象（sourceFingerprint / apkSha256），
 * 由 `sourceEvidence` 现取，不抄文档里的数。
 * 批 AI：这一支抽成 `printRoundNotices()`，提前收场（`finishEarly`）走的是同一条打印路径。 */
/* 分母取自台账的期望集（现取），不取自 results.length：漏跑、提前收场、只跑到第 ⑨ 步，
 * 都不许把分母带着一起缩小（D5-T-069）。未跑 / 台账外 / 宣布跳过却跑了——三种欠账各点名，
 * 一种都不算通过。批 AO 把它挪到 `printRoundNotices()` **之前**：分档那句"未跑共 M 格"要拿
 * 这里的未跑条数对号。只是算得早，打印顺序一字未动。 */
/* 批 AY：一致性那一格在汇总前进账（与 `finishEarly` 同一条规矩，函数内有一次性守卫）。 */
/* 批 AZ：焦点覆盖那一格也在汇总前进账——它同样是"新增一格就要被算进账"的那条规矩的适用对象（D5-T-292）。
 * 两格都写在各自那一条 `reconcile(` 之前；顺序是"后进账的先写"，锁各钉各的相邻行，不互相搬走。 */
bookAmooBridge();
bookFocusCoverage('normal');
bookCaptureBooking();
const verdict = reconcile({
  ran: results.map((r) => ({ title: r.name, ok: r.ok })),
  skippedDeclared: skippedGroups.flatMap((g) => g.judgments),
});
printRoundNotices(verdict);


/* ------------------------------ 汇总 ------------------------------ */
console.log('\n' + formatReconcile(verdict, skippedGroups).join('\n'));
for (const r of results.filter((x) => !x.ok)) console.log(`  [FAIL] ${r.id ?? '(台账外)'} ${r.name}  ${r.note}`);
/* 前台被抢过：把"红在环境"和"红在功能"分开写。拉回来了的，走查照常，只报个次数；
 * 拉不回来的帧数不为零，这一轮就不算验证过——哪怕剩下的判据全绿也不退出 0。 */
if (focusRescued || focusUnresolved) {
  console.log(`  [环境] 走查期间前台被别的应用抢走 ${focusRescued + focusUnresolved} 次：` +
    `拉回前台后继续 ${focusRescued} 次，拉不回来 ${focusUnresolved} 次` +
    (focusUnresolved ? ' —— 落在这些帧上的红不是功能结论，是设备被占用（D5-T-074）' : ''));
}
if (staleTreeFrames) {
  console.log(`  [采证] 无障碍树冻结 ${staleTreeFrames} 帧：同一时刻截图在变、uiautomator 却交出逐字相同的树` +
    ' —— 落在这些帧上的"没看到"一律不当产品缺陷（已按未跑入账），而这一轮也不算跑干净（D5-T-075）。');
}
/* 同帧相对 y 被拒的次数（EX-11 第 6 步）：这不是一条判据，是一次"几何口径有没有被走歪"的读数。
 * 涨起来说明取帧节奏有问题（惯性未停就采 / 合并串被当成一帧），该去修工具而不是改判据。 */
if (geometryRefusals) {
  console.log(`  [采证] 几何比序被拒 ${geometryRefusals} 次：两侧节点不在同一帧（或帧来源号缺失）时不按上下定位` +
    ' —— 调用方退回重取一帧，不拿不同帧的坐标拼结论（D5-T-061 / EX-11 第 6 步）。');
}
process.exit(
  verdict.clean && focusUnresolved === 0 && staleTreeFrames === 0 ? 0 : 1,
);
