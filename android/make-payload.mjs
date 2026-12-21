#!/usr/bin/env node
/* =============================================================================
 * android/make-payload.mjs —— 随包资产就位（原 D3-D-032；批 CU 2026-11-15 瘦身）
 *
 * 批 CU 之前这里打五样东西：app.zip / node.zip / payload-version.txt / 插件声明 / build-info。
 * 设备内 Node 运行面退役后，前三样成了**死重**（约 95MB：node.zip 94.3MB + app.zip 1.1MB），
 * 没有任何消费者——`PayloadInstaller` 已删，`files/.payload-version` 不再有人写。
 * 现在只剩两样，都仍有真消费者：
 *   1) DataInsight.capability.json —— 插件声明（一切皆插件的登记处），设备侧 D-029/D-030 读它
 *   2) build-info.json            —— EX-12 第 4 步：随包的**只读构建证据**（四组输入的聚合指纹 +
 *                                   分组指纹 + 文件数 + 上游提交身份）。它落在 assets/ 里，
 *                                   而 assets/ 不参与指纹 ⇒ 不哈希自己的产物，无循环。
 *
 * 名字仍叫 make-payload：出包链（build-apk.ps1 / build-emu.mjs）与判据都按这个名字接线，
 * 改名的收益不抵它要牵动的锚点面。**"payload" 这个词从此只指这两份声明与证据，不指引擎。**
 *
 * 用法：node android/make-payload.mjs
 * 串行：独占 app/src/main/assets（EX-12 第 3 步的锁）；父脚本已占锁时置 DI_ASSETS_LOCK_OWNER。
 *       两个出包入口（生产 / 模拟器）共用这一处目录，所以锁留着——它锁的不再是"两个 ABI"，
 *       而是"两个入口不许同时写同一处 assets"。
 * =============================================================================
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
/* EX-12 第 4 步：随包的只读构建证据。build-info 由**同一支指纹器**算出（不在这里重算一遍
 * 口径），并且写在 `assets/` 里——那个目录不参与指纹，所以不存在"指纹哈希自己的产物"。 */
import { fingerprint, buildInfoOf, lockAcquire, lockRelease, writeReadOnlyJson, GROUP_ORDER, upstreamIdentity } from './build-fingerprint.mjs';

const ANDROID_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(ANDROID_DIR, '..');
const ASSETS = path.join(ANDROID_DIR, 'app', 'src', 'main', 'assets');

/* ------------------------------ 主流程 ------------------------------ */
console.log('== DataInsight 随包资产就位（插件声明 + 构建证据）==\n');

/* EX-12 第 3 步：`app/src/main/assets` 是两个出包入口共用的一处目录。红④在
 * `android/build/ex12-red-2.txt` 里证过"三份出包脚本一处锁都没有"，并行就是互相踩。
 * 父脚本（build-apk.ps1 / build-emu.mjs）已经占着锁时用 DI_ASSETS_LOCK_OWNER 告知，
 * 这里不重复抢——否则父进程活着，自己会被自己判成"锁被占"。
 * 释放挂在 exit 钩子上：本脚本任何一条 [x] 都是 process.exit，钩子照样跑，不留死锁。 */
const parentLockOwner = process.env.DI_ASSETS_LOCK_OWNER
let holdingLock = false
if (parentLockOwner) {
  console.log(`[lock] 沿用父级 assets 锁（owner=${parentLockOwner}），本轮不重复抢占`);
} else {
  const got = lockAcquire({ owner: 'make-payload' });
  if (!got.ok) {
    console.error(`[x] assets 锁被占：pid=${got.held.pid} ${got.held.name} 自 ${got.held.acquiredAt}`);
    console.error('    两个出包入口共用一处 assets，不许并行出包（EX-12 第 3 步）；等它跑完再说');
    process.exit(1);
  }
  holdingLock = true;
  console.log(`[lock] assets 串行锁已占用（owner=make-payload pid=${got.owner.pid}）——出完包自动释放`);
  if (got.reclaimed) console.log(`[!] 陈旧锁回收：原持有者 pid=${got.reclaimed.pid}（${got.reclaimed.name}）已不在场`);
  process.on('exit', () => {
    if (holdingLock) lockRelease({ owner: 'make-payload' });
  });
}

fs.mkdirSync(ASSETS, { recursive: true });

console.log('[1/2] 复制插件声明 → DataInsight.capability.json');
const capability = path.join(ROOT, 'DataInsight.capability.json');
if (!fs.existsSync(capability)) {
  console.error('[x] 仓库根没有 DataInsight.capability.json——插件声明丢了');
  process.exit(1);
}
fs.copyFileSync(capability, path.join(ASSETS, 'DataInsight.capability.json'));

console.log('[2/2] 写随包构建证据 assets/build-info.json（EX-12 第 4 步）');
/* 证据必须由**输入指纹**算，不能拿这一轮刚写出来的资产反推：那只会得到"产物等于产物"。
 * 输入不完整（有组缺席 / 必需文件不在场）就不出包——用半棵树打出来的包配上"来源完整"的
 * 证据，比没有证据更能骗人。 */
const { fp } = fingerprint({});
if (fp.incomplete) {
  console.error('[x] 构建输入不完整，禁止出包：');
  if (fp.absent.length) console.error(`    整组缺席：${fp.absent.join('、')}`);
  if (fp.missing.length) console.error(`    缺件 ${fp.missing.length} 项：${fp.missing.join('、')}`);
  process.exit(1);
}
/* 上游（str-agent）的提交身份随包记下；dirty 时出声——内容已经按字节进了 upstream 组，
 * 这里只说"光凭 sha 复现不出这枚包"，不拦出包（拦了会冤枉一枚内容一致的包）。 */
const upstream = upstreamIdentity();
if (upstream.strAgent.sha === null) console.warn(`  [!] ${upstream.strAgent.why}`);
else if (upstream.strAgent.dirty) console.warn(`  [!] 上游 str-agent 工作树有未提交改动（HEAD ${upstream.strAgent.sha.slice(0, 12)}）：sha 不足以复现这枚包`);
writeReadOnlyJson(path.join(ASSETS, 'build-info.json'), buildInfoOf(fp, { apk: null, upstream }));
console.log(`  上游 str-agent ${upstream.strAgent.sha ? upstream.strAgent.sha.slice(0, 12) : '（读不出）'}${upstream.strAgent.dirty ? '（dirty）' : ''}`);
console.log(`  输入指纹 ${fp.aggregate.slice(0, 16)}…（${GROUP_ORDER.map((g) => `${g} ${fp.details[g].files} 件`).join(' / ')}）`);

console.log('\n== 资产就位：android/app/src/main/assets/ ==');
for (const name of ['DataInsight.capability.json', 'build-info.json']) {
  const p = path.join(ASSETS, name);
  console.log(`  ${name}  ${fs.statSync(p).size} 字节`);
}
console.log('\n下一步：gradle assembleDebug（见 android/build-apk.ps1）');