#!/usr/bin/env node
/**
 * 干净包审计（build-apk.ps1 末步调用）：断言 APK 该有的都有、不该有的没有。
 *
 * 与 Plutrol 的 audit-clean-apk.mjs 同形（拷成 .zip → Expand-Archive → 扫明文条目），
 * 但 DataInsight 的"干净"是另一组口径。**批 CU（2026-11-15）之后包里不再有设备内引擎**：
 * app.zip / node.zip / payload-version.txt 三样退役，随之退役的是围绕它们写的那几层
 * （标记三层互认、内层 zip 条目数对账、bin/node 的 ELF e_machine、prompts 随包）。
 * 现在的六层断言：
 *   1. **该带的东西必须在**：assets/DataInsight.capability.json、classes.dex——缺一样，
 *      手机上就是"能装不能跑"。
 *   2. **不该带的东西不能在**：文件名黑名单（日志/pid/keystore/local.properties/.env/
 *      Studio 会话文件…）+ 内容形状扫描（私钥头、令牌环境变量名、Studio 会话 cookie 值）。
 *      注意 classes.dex 解包后是明文字节，Kotlin 里的脱敏正则与 cookie **名字**都在字符串表里
 *      ——判的是**值**不是名字，否则每个正常包都会被判红（自证里拿真实源码当诱饵钉这一点）。
 *   3. **不留打包残渣**：zip 条目之间不许出现大段未引用的空隙。Gradle 增量打包会
 *      复用旧 APK 的文件、把变小的资产后面的字节留在原地（D5-T-050 的包级形态），
 *      条目数、必需资产全对，文件却白白胖一倍——只看条目名的审计抓不到。见 D5-T-054。
 *   4. **判据自证（C-023）**：每次审计前先用假包做双向对照——基线必须绿（干净假包内嵌
 *      本仓真实的 stepx/lib/model-studio.js 与真实的插件声明字节，里面全是 cookie 名与
 *      脱敏正则，是最狠的误报诱饵）；会话文件 / 会话 cookie 值 / 黑名单文件名 / 证据失真 /
 *      原生库 ABI 面等方向各坏一处，必须红，而且**只由那一条判据引起**。
 *      尺子不会红就是空证书；把合规包判红同样是尺子坏了。
 *   5. **构建证据与产物身份（EX-12 第 5 步）**：随包的 `assets/build-info.json` **逐项对账**，
 *      不是看一眼就算过——
 *        · schema 要认得出来，指纹字段必须是 sha256 的形状
 *          （随手写一张 build-info.json 塞进包里也算"有证据"的话，这张证据就是装饰）；
 *        · 证据记的组名单必须与 `GROUP_ORDER` **两侧各数一遍再比**（多一组少一组都红：
 *          那说明这份证据不是这条链、这一代 schema 写出来的）；
 *        · 包内 `assets/DataInsight.capability.json` 必须与仓库根的插件声明逐字相同。
 *      产物身份是 **APK 的 SHA-256**（`apkIdentity`），不是包大小、不是 mtime。审计通过后
 *      由 build-apk.ps1 调 `build-fingerprint.mjs --write-build-info --sidecar <apk>` 落
 *      **sidecar**（`android/artifacts/<apk 名>.build-info.json`：同一份证据 + 这个包的
 *      SHA-256 与字节数）。sidecar 的字段构造只住在那一个模块里，审计不重复实现一遍
 *      （M3-C-036：两处各写一次就变成两套答案）；审计这边只做**一致性播报**——
 *      已存在的 sidecar 与本包字节对不上时大声提醒"旧证据配新包"，但不判红，因为
 *      正常流程里 sidecar 就排在审计之后写。随包那份 build-info 的 `apk` 字段永远是空
 *      ——包不能哈希自己。缺 build-info 的旧包判红，话术是"来源无法核对"，**不判通过**
 *      （缺席由证据对账这一层出声，不进 `REQUIRED`，免得一条缺陷在汇总里占两个坑）。
 *   6. **原生库 ABI 面（批 CU 的取代格）**：包内 `lib/<abi>/` 的集合必须与
 *      `app/build.gradle` 的 `abiFilters` 声明**逐字相同**，两侧各数一遍再比。
 *      它取代的是退役的 `wrong-abi`：那一格拿 `bin/node` 的 ELF 头对证据里一句自我声明，
 *      而 node.zip 退役后一枚 APK 本来就同时带 arm64-v8a 与 x86_64（现读交付包 lib/ 各 3 件）
 *      ⇒ 「声明的 ABI」不再有指称，留着就是标签对标签的恒真尺子（C-023）。
 *      这一格量的是**真字节**：少打一份原生库、或多出一份没声明的，都当场红。
 *      声明读不出 ⇒ 判红并说读不出，不许拿一份写死的名单顶上。
 *
 * 用法：node android/audit-apk.mjs <apk 路径>；不通过 → exit 1（build-apk.ps1 会 throw 拦截出包）。
 *       node android/audit-apk.mjs --selftest   只跑判据自证（不出包时手验尺子）。
 *       node android/audit-apk.mjs --emulator <*-emu.apk>  模拟器回归调试包：只跳过第 7 层发布硬化
 *         （debuggable / 公开 debug.keystore / 无 v3 是调试回归包的预期形状；必须带 -emu.apk 后缀，
 *         交付包仍然强制走发布硬化，不允许拿这个旗标绕过）。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
/* 证据的 schema、SHA-256 口径、sidecar 落位都住在 build-fingerprint.mjs：审计不许自己
 * 再写一份"什么算合法的 build-info / sidecar 放哪儿"，否则两处各改一次就变成两套答案（M3-C-036）。 */
import { SCHEMA, GROUP_ORDER, sha256File, sidecarPathFor, evidenceForApk } from "./build-fingerprint.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(here, "..");

/**
 * 必须随包走的结构资产（缺一即不可分发）。
 * `assets/build-info.json` 不在这里——它的缺席由第 5 层的证据对账给出"来源无法核对"的话术。
 * 同一处缺陷只报一条：列在两处会让汇总里的条数骗人（读的人以为坏了两处）。
 */
const REQUIRED = [
  "assets/DataInsight.capability.json",
  "classes.dex",
];

/** 文件名黑名单：日志、pid、签名材料、本机配置、模型会话、宿主令牌一律不进包。 */
const NAME_BLACKLIST =
  /(?:^|[/\\])(?:[^/\\]*\.log|[^/\\]*\.pid|local\.properties|\.env(?:\.[^/\\]*)?|debug\.keystore|[^/\\]*\.keystore|[^/\\]*\.jks|[^/\\]*\.p12|[^/\\]*\.pem|[^/\\]*studio[-_.]?session[^/\\]*|host[-_]?token)$/i;

/** 内容形状扫描：私钥块、令牌环境变量名、Studio 会话凭据。 */
const SECRET_SHAPES = [
  { name: "私钥块", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "令牌环境变量名", re: /\bGITEA_TOKEN\b/ },
  { name: "疑似令牌赋值", re: /"?(?:api[_-]?key|access[_-]?token|secret[_-]?key)"?\s*[:=]\s*"?[A-Za-z0-9_\-]{24,}/i },
  /* Studio 会话 cookie：站点用这三个名字。判的是**值**（≥16 位），不是名字——
   * 宿主源码里的脱敏正则就写着这三个名字，按名字扫会把每个正常包都判红。
   * sess 名后允许一个闭引号，是为了覆盖 JSON 形态 `"_uticket":"<值>"`。 */
  { name: "Studio 会话 cookie 赋值", re: /(?<![A-Za-z0-9_])(?:DSESSIONID|_uticket|_ckk)["']?\s*[=:]\s*["']?[A-Za-z0-9%_.~\-]{16,}/ },
  { name: "疑似会话 cookie 键值（JSON）", re: /"cookie"\s*:\s*"[^"\s]{12,}"/i },
];

/**
 * 条目之间的大段空隙上限。zipalign 的对齐填充最多 4KB，签名块几 KB；
 * 超过这个量的空隙只能是增量打包留下的旧字节（D5-T-054 实测残渣 38MB）。
 */
const MAX_ORPHAN_GAP = 2 * 1024 * 1024;

/** 读 zip 结构：按中央目录算出每个条目的实际落位，返回未被任何条目引用的空隙。 */
function findOrphanGaps(file) {
  const buf = fs.readFileSync(file);
  const eocd = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (eocd < 0) throw new Error("不是 zip：找不到中央目录结尾");
  const entries = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset === 0xffffffff) return { gaps: [], note: "zip64，跳过落位检查" };
  const spans = [];
  let p = cdOffset;
  for (let i = 0; i < entries; i += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`中央目录第 ${i} 条签名不对`);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const end = local + 30 + lNameLen + lExtraLen + csize;
    spans.push({ start: local, end, name: buf.toString("latin1", p + 46, p + 46 + nameLen) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  spans.sort((a, b) => a.start - b.start);
  const gaps = [];
  let prev = 0;
  for (const s of spans) {
    if (s.start > prev) gaps.push({ start: prev, end: s.start, before: s.name });
    prev = Math.max(prev, s.end);
  }
  // 末尾到中央目录之间是签名块与对齐填充，属于正常落位，不参与空隙判定
  const referenced = spans.reduce((n, s) => n + (s.end - s.start), 0);
  return { gaps, referenced, fileSize: buf.length, cdSize };
}

/* ---------------------------------------------------------------- 判据自证 */

/* STORED-only zip 写器：自证要造各种形状的假包（含"非 STORED 条目"那种畸形）。
 * 它与出包链无关——批 CU 之后出包链不再自己写 zip，assets 里只有两份 json。 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const DOS_TIME = 0x6000;
const DOS_DATE = 0x5a21;
class ZipWriter {
  constructor() { this.entries = []; this.chunks = []; this.size = 0; }
  /** `method` 默认 0=STORED；判据自证要造"非 STORED 条目"那种畸形包才用得到 8。 */
  add(name, data, method = 0) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const offset = this.size;
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(DOS_TIME, 10);
    lfh.writeUInt16LE(DOS_DATE, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(data.length, 18);
    lfh.writeUInt32LE(data.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    this.chunks.push(lfh, nameBuf, data);
    this.size += 30 + nameBuf.length + data.length;
    this.entries.push({ nameBuf, crc, size: data.length, offset, method });
  }
  finish() {
    const cdStart = this.size;
    for (const e of this.entries) {
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(e.method, 10);   // 中央目录的压缩方式必须与本地头一致：审计按中央目录读条目
      cd.writeUInt32LE(e.crc, 16);
      cd.writeUInt32LE(e.size, 20);
      cd.writeUInt32LE(e.size, 24);
      cd.writeUInt16LE(e.nameBuf.length, 28);
      cd.writeUInt32LE(e.offset, 42);
      this.chunks.push(cd, e.nameBuf);
      this.size += 46 + e.nameBuf.length;
    }
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(this.entries.length, 8);
    eocd.writeUInt16LE(this.entries.length, 10);
    eocd.writeUInt32LE(this.size - cdStart, 12);
    eocd.writeUInt32LE(cdStart, 16);
    this.chunks.push(eocd);
    return Buffer.concat(this.chunks);
  }
}

/** 误报诱饵：本仓真实发货的 model-studio.js（含 cookie 名与脱敏正则的源码文本）。 */
const BAIT = (() => {
  try {
    return fs.readFileSync(path.join(here, "..", "stepx", "lib", "model-studio.js"), "utf8");
  } catch {
    return "(DSESSIONID|_uticket|_ckk)";
  }
})();

/** 仓库根的插件声明真实字节（读不到就返回 null，判据自证会因此大声失败，不静默放过）。 */
function rootCapabilityBytes() {
  const p = path.join(REPO_ROOT, "DataInsight.capability.json");
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}

/**
 * `app/build.gradle` 里 `abiFilters` 声明的 ABI 名单——**唯一出处**，不在审计里另写一份。
 * 读不出（文件不在场 / 没有这一行）返回 null：调用方必须判红并说读不出，
 * 不许拿一份写死的名单顶上（那就成了"永远对得上"的空证书）。
 */
function declaredAbis() {
  let text;
  try {
    text = fs.readFileSync(path.join(here, "app", "build.gradle"), "utf8");
  } catch {
    return null;
  }
  const line = text.split(/\r?\n/).find((l) => /^\s*abiFilters\s/.test(l));
  if (!line) return null;
  const names = [...line.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);
  return names.length ? names.sort() : null;
}

/**
 * 造假包。**默认必须干净到能通过全部六层**——"干净假包判绿"这条基线很吃紧：
 * 尺子要是把合规包判红，负向对照就全失去意义（C-023 双向对照）。所以它照真包的形状做全：
 *   · 内嵌**仓库根真实**的 DataInsight.capability.json 字节（不是随便一份）；
 *   · `classes.dex` 里带真实的脱敏源码文本（误报诱饵，真包的 dex 字符串表就是这个形状）；
 *   · `lib/<abi>/` 按 `abiFilters` 声明铺齐（默认与声明一致）；
 *   · 证据的组名单与 `GROUP_ORDER` 逐字一致、摘要是 sha256 形状。
 *
 * `tamper` 挑一个方向，**只坏在那一处**，用来证明对应判据真的会红：
 *   'no-info' 缺随包证据 · 'bad-schema' schema 不认 · 'bad-digest' 摘要形状不对
 *   'bad-groups' 证据的组名单少一组 · 'cap-drift' 包内声明与仓库根不是同一份
 * `libAbis` 覆盖原生库目录集合（ABI 面那两个方向用）；`outer` 进外层条目（泄漏方向用）。
 */
function makeFakeApk(file, { outer = [], tamper = null, libAbis = null } = {}) {
  const asBuf = (d) => (Buffer.isBuffer(d) ? d : Buffer.from(d));
  const cap = rootCapabilityBytes() ?? Buffer.from('{"capabilities":[]}\n');
  const digest = (s) => sha256Buf(Buffer.from(s));
  const groupNames = tamper === "bad-groups" ? GROUP_ORDER.slice(1) : GROUP_ORDER;
  const info = {
    schema: tamper === "bad-schema" ? "datainsight-build-info/0" : SCHEMA,
    aggregate: tamper === "bad-digest" ? "todo" : digest("fake:aggregate"),
    groups: Object.fromEntries(groupNames.map((g) => [g, tamper === "bad-digest" ? "todo" : digest(`fake:${g}`)])),
    files: Object.fromEntries(groupNames.map((g) => [g, 1])),
    absentGroups: [],
    missingInputs: [],
    apk: null, // 包不能哈希自己：sidecar 才记 APK 身份
  };

  const apkZip = new ZipWriter();
  apkZip.add("AndroidManifest.xml", Buffer.from([0x03, 0x00, 0x08, 0x00]));
  apkZip.add("classes.dex", Buffer.concat([Buffer.from("dex\n035\0fake"), Buffer.from(BAIT)]));
  for (const abi of libAbis ?? declaredAbis() ?? []) {
    apkZip.add(`lib/${abi}/libfake.so`, Buffer.from("\x7fELF\x02\x01\x01\x00fake-native-lib"));
  }
  apkZip.add("assets/DataInsight.capability.json", Buffer.from(tamper === "cap-drift" ? '{\n  "includes": {\n    "plugins": []\n  }\n}\n' : cap));
  if (tamper !== "no-info") apkZip.add("assets/build-info.json", Buffer.from(`${JSON.stringify(info, null, 2)}\n`));
  for (const e of outer) apkZip.add(e.name, asBuf(e.data), e.method ?? 0);
  fs.writeFileSync(file, apkZip.finish());
}

const sha256Buf = (buf) => {
  const h = createHash("sha256");
  h.update(buf);
  return h.digest("hex");
};

/**
 * 构建证据对账（EX-12 第 5 步）。返回命中清单（空 = 证据与包内字节互相对得上）。
 * 每条命中都在说"证据与包内的字节不一致"或"证据根本读不出来"，绝不用包大小/mtime 代替。
 */
function reconcileEvidence({ outDir }) {
  const hits = [];
  const infoPath = path.join(outDir, "assets/build-info.json");
  if (!fs.existsSync(infoPath)) {
    return ["缺随包构建证据 assets/build-info.json：这包的来源无法核对（旧包或不是本仓这条链出的），不许当成当前源码产物"];
  }
  let info;
  try {
    info = JSON.parse(fs.readFileSync(infoPath, "utf8"));
  } catch (e) {
    return [`随包构建证据读不出：${e.message}`];
  }
  if (info.schema !== SCHEMA) hits.push(`随包构建证据的 schema 不认：${String(info.schema)}（应为 ${SCHEMA}）`);
  /* 指纹字段的形状：证据里的摘要必须是 64 位小写十六进制。
   * 不查形状的话，"随手写个 build-info.json 塞进包里"也能过对账——那这张证据就是装饰。 */
  const DIGEST = /^[0-9a-f]{64}$/;
  if (info.aggregate !== undefined && !DIGEST.test(String(info.aggregate))) {
    hits.push(`证据里的聚合指纹不是 sha256 形状：${String(info.aggregate).slice(0, 20)}`);
  }
  for (const [g, d] of Object.entries(info.groups ?? {})) {
    if (!DIGEST.test(String(d))) hits.push(`证据里的组指纹不是 sha256 形状：${g}=${String(d).slice(0, 20)}`);
  }
  /* 组名单两侧各数一遍再比：少一组＝这份证据不是这一代 schema 写的；多一组＝有人在造字段。
   * 只查"有没有 groups"是反方向判据——名单整条漂掉时它照样绿。 */
  const declared = [...GROUP_ORDER].sort().join(",");
  const got = Object.keys(info.groups ?? {}).sort().join(",");
  if (got !== declared) hits.push(`证据记的输入组名单与当前口径不是同一份：${got || "(空)"} ≠ ${declared}`);

  /* 插件声明与仓库根的清单逐字相同。 */
  const capIn = path.join(outDir, "assets/DataInsight.capability.json");
  const capRoot = path.join(REPO_ROOT, "DataInsight.capability.json");
  if (fs.existsSync(capIn) && fs.existsSync(capRoot)) {
    const a = sha256Buf(fs.readFileSync(capIn));
    const b = sha256Buf(fs.readFileSync(capRoot));
    if (a !== b) hits.push(`包内插件声明与仓库根的 DataInsight.capability.json 不是同一份：${a.slice(0, 16)}… ≠ ${b.slice(0, 16)}…`);
  }
  return hits;
}

/**
 * 原生库 ABI 面对账（批 CU 的取代格，见文件头第 6 条）。
 * `relPaths` 是解包后的相对路径清单；两侧各数一遍再比，读不出声明就判红。
 */
function reconcileNativeAbis(relPaths) {
  const want = declaredAbis();
  if (!want) return ["读不出 app/build.gradle 的 abiFilters 声明：原生库 ABI 面无法核对，不许当成对得上"];
  const got = [...new Set(relPaths.filter((r) => r.startsWith("lib/")).map((r) => r.split("/")[1]))].sort();
  if (!got.length) return [`包里没有 lib/<abi>/ 原生库，而 abiFilters 声明了 ${want.join("、")}：这枚包装上去跑不起来`];
  if (got.join(",") !== want.join(",")) {
    return [`包内原生库 ABI 集合与 abiFilters 声明不是同一份：包内 ${got.join("、")} ≠ 声明 ${want.join("、")}`];
  }
  return [];
}

/* ------------------------------------------------- 第 7 层：发布硬化（2026-12-25 P0） */

/** 纯解析：aapt dump badging 的 debuggable 标记与包身份。 */
function parseBadging(text) {
  const pkg = /^package: name='([^']*)' versionCode='([^']*)' versionName='([^']*)'/m.exec(text);
  const sdk = /^sdkVersion:'([^']*)'/m.exec(text);
  const target = /^targetSdkVersion:'([^']*)'/m.exec(text);
  return {
    packageName: pkg?.[1] ?? null,
    versionCode: pkg?.[2] ?? null,
    versionName: pkg?.[3] ?? null,
    minSdk: sdk?.[1] ?? null,
    targetSdk: target?.[1] ?? null,
    debuggable: /^application-debuggable$/m.test(text),
  };
}

/** 纯解析：apksigner verify --verbose --print-certs 的签名方案与 signer 证书摘要。 */
function parseApksigner(text) {
  const scheme = (n) => new RegExp(`^Verified using v${n} scheme.*: (true|false)`, "m").exec(text)?.[1] === "true";
  const digests = [...text.matchAll(/certificate SHA-256 digest:\s*([0-9a-fA-F:]+)/g)].map((m) => m[1].replace(/:/g, "").toLowerCase());
  return { v2: scheme(2), v3: scheme(3), verified: /^Verifies$/m.test(text), digests };
}

function buildToolsDir() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
    || path.join(os.homedir(), "toolchain", "android-sdk");
  const root = path.join(sdk, "build-tools");
  if (!fs.existsSync(root)) return null;
  const dirs = fs.readdirSync(root).map((d) => path.join(root, d)).filter((d) => fs.statSync(d).isDirectory()).sort().reverse();
  return dirs.find((d) => fs.existsSync(path.join(d, "aapt.exe")) && fs.existsSync(path.join(d, "lib", "apksigner.jar"))) ?? null;
}

function javaBin() {
  const javaHome = process.env.JAVA_HOME;
  const win = process.platform === "win32" ? ".exe" : "";
  const candidates = [
    javaHome ? path.join(javaHome, "bin", `java${win}`) : null,
    `java${win}`,
  ].filter(Boolean);
  return candidates.find((p) => p === `java${win}` || fs.existsSync(p)) ?? null;
}

function runCapture(cmd, args, opts = {}) {
  try {
    return { ok: true, out: String(execFileSync(cmd, args, { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"], ...opts })) };
  } catch (e) {
    return { ok: false, out: `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() || e.message };
  }
}

function debugCertSha256() {
  const javaHome = process.env.JAVA_HOME;
  const candidates = [
    javaHome ? path.join(javaHome, "bin", process.platform === "win32" ? "keytool.exe" : "keytool") : null,
    process.platform === "win32" ? "keytool.exe" : "keytool",
  ].filter(Boolean);
  const keystore = path.join(here, "debug.keystore");
  if (!fs.existsSync(keystore)) return { sha256: null, why: "找不到 android/debug.keystore" };
  for (const bin of candidates) {
    const r = runCapture(bin, ["-list", "-v", "-keystore", keystore, "-storepass", "android"]);
    if (!r.ok) continue;
    const m = /SHA256:\s*([0-9A-Fa-f:]+)/.exec(r.out);
    if (m) return { sha256: m[1].replace(/:/g, "").toLowerCase(), why: "" };
  }
  return { sha256: null, why: "keytool 读不出 debug.keystore 证书指纹" };
}

/**
 * 发布硬化：只对真实 APK 运行（不入 selfTest 的假包基线——假包没有合法二进制清单/签名）。
 * 检查：非 debuggable、v2+v3 签名已验证、证书不是仓库公开 debug.keystore 那把。
 */
function auditReleaseArtifact(apkFile) {
  const hits = [];
  const tools = buildToolsDir();
  if (!tools) return ["找不到 Android build-tools（aapt/apksigner）：无法核对 release 硬化，禁止分发"];
  const aapt = path.join(tools, "aapt.exe");
  const badging = runCapture(aapt, ["dump", "badging", apkFile]);
  if (!badging.ok) return [`aapt dump badging 失败：${badging.out.slice(0, 200)}`];
  const b = parseBadging(badging.out);
  if (!b.packageName || !b.versionName) hits.push("aapt 读不出版本身份：无法核对该包来源");
  if (b.debuggable) hits.push("发布包是 debuggable：R8 优化失效且 run-as 可读私有数据，禁止分发（请用 assembleRelease）");
  const java = javaBin();
  const signer = java
    ? runCapture(java, ["-jar", path.join(tools, "lib", "apksigner.jar"), "verify", "--verbose", "--print-certs", apkFile])
    : { ok: false, out: "找不到 java（JAVA_HOME/PATH 均不可用）" };
  if (!signer.ok) {
    hits.push(`apksigner 校验失败：${signer.out.slice(0, 200)}`);
  } else {
    const s = parseApksigner(signer.out);
    if (!s.verified) hits.push("APK 签名未通过验证");
    if (!s.v2) hits.push("APK 缺 v2 签名方案（targetSdk 34 要求至少 v2）");
    if (!s.v3) hits.push("APK 缺 v3 签名方案（要求 v2+v3）");
    if (!s.digests.length) hits.push("读不到 signer 证书 SHA-256 摘要");
    const dbg = debugCertSha256();
    if (!dbg.sha256) hits.push(`无法排除调试证书：${dbg.why}`);
    else if (s.digests.includes(dbg.sha256)) hits.push("发布包仍用仓库公开 debug.keystore 签名：可被同 key 包冒充升级，禁止分发");
  }
  return hits;
}

/* ---------------------------------------------------------------- 审计本体 */

/**
 * 产物身份（EX-12 第 5 步原话：APK 哈希才是产物身份）。
 * 只看内容字节——包大小会被 zip 对齐/签名块带偏，mtime 会被复制与还原时间伪造，
 * 两者都不许进判定（卡片明令）。
 */
function apkIdentity(apkFile) {
  return { name: path.basename(apkFile), sha256: sha256File(apkFile), bytes: fs.statSync(apkFile).size };
}

/**
 * 已存在的 sidecar 与本包字节是否同一份产物。只出声，不判红：
 * 正常流程里 sidecar 就排在审计之后写，此刻读到的是**上一轮**的证据。
 * 但它必须被看见——"新包配旧证据"正是本卡要堵的那一类失真。
 * 「哪份证据配得上这枚包」这一条事实由 `evidenceForApk` 权威回答（device-check 用的是同一把尺子），
 * 这里只决定**怎么措辞**：审计这一侧的"不是这枚包的证据"是常态（马上要重写），不判红。
 */
function sidecarNote(apkFile, id) {
  const ev = evidenceForApk(apkFile, { sha256: id.sha256 });
  if (ev.info) return `sidecar 与本包身份一致：${id.sha256.slice(0, 16)}…`;
  if (!fs.existsSync(sidecarPathFor(apkFile))) {
    return `sidecar 未写（审计通过后由 build-apk.ps1 落 android/artifacts/${id.name}.build-info.json）`;
  }
  return `[!] sidecar 不是这枚包的证据（${ev.why}）：上一轮的旧证据，本轮审计后重写`;
}

/** 对一个 APK 跑完整审计，返回 `{ files, hits, layout, identity }`。 */
function auditApk(apkFile) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "datainsight-audit-"));
  try {
    // APK=zip：拷贝为 .zip 后 Expand-Archive 解包（PS5.1 要求 .zip 扩展名），再对明文条目扫描。
    // 不用字节直扫原文件——dex/arsc/resources 是 deflate 压缩的，明文形状扫不到。
    const zipCopy = path.join(tmp, path.basename(apkFile).replace(/\.apk$/i, "") + ".zip");
    const outDir = path.join(tmp, "unpacked");
    fs.copyFileSync(apkFile, zipCopy);
    execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command",
        `Expand-Archive -LiteralPath '${zipCopy}' -DestinationPath '${outDir}' -Force`],
      { timeout: 300000 },
    );

    const files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else files.push(p);
      }
    })(outDir);

    const hits = [];
    const missing = REQUIRED.filter((r) => !fs.existsSync(path.join(outDir, r)));
    for (const m of missing) hits.push(`该带的资产缺失：${m}`);

    const layout = findOrphanGaps(apkFile);
    const orphans = layout.gaps.filter((g) => g.end - g.start > MAX_ORPHAN_GAP);
    for (const o of orphans) {
      const mb = ((o.end - o.start) / 1024 / 1024).toFixed(1);
      hits.push(`条目间有空隙 ${mb}MB（${o.start} → ${o.end}，下一项 ${o.before}）：增量打包残渣，先 clean 再出包`);
    }

    const relPaths = [];
    for (const f of files) {
      const rel = path.relative(outDir, f).replace(/\\/g, "/");
      relPaths.push(rel);
      if (NAME_BLACKLIST.test(rel)) {
        hits.push(`文件名命中禁止材料黑名单：${rel}`);
        continue;
      }
      if (rel.startsWith("META-INF")) continue; // 签名块是二进制，形状不可能命中，跳过省时
      const text = fs.readFileSync(f).toString("latin1");
      for (const shape of SECRET_SHAPES) {
        if (shape.re.test(text)) {
          hits.push(`内容命中${shape.name}：${rel}`);
          break;
        }
      }
    }

    /* 证据对账无条件跑：build-info 缺席本身就是这一层要出声的第一件事
     * （"来源无法核对"而不是"少一个文件"——旧包缺的不只是文件，是不可核对）。 */
    hits.push(...reconcileEvidence({ outDir }));
    hits.push(...reconcileNativeAbis(relPaths));
    return { files, hits, layout, identity: apkIdentity(apkFile) };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * 双向对照（C-023）。基线必须绿；其余方向各**只坏在一处**，必须红，而且红只能由那一条
 * 判据引起（顺带证明没把干净包判红、也没有牵连其它判据）。返回失败清单（空 = 尺子有牙）。
 */
function selfTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "datainsight-audit-selftest-"));
  const failures = [];
  const say = (ok, label, extra) => {
    if (ok) {
      console.log(`  ✓ ${label}`);
      return;
    }
    failures.push(`${label}（实际命中 ${extra}）`);
    console.error(`  ✗ ${label}（实际命中 ${extra}）`);
  };
  const describe = (hits) => (hits.length ? `${hits.length} 条：${hits.join("；")}` : "无");
  /** 造一个假包并直接审计（文件名由 tamper/标签决定，同一目录里不重名）。 */
  const audit = (name, opts = {}) => {
    const file = path.join(dir, `${name}.apk`);
    makeFakeApk(file, opts);
    return auditApk(file).hits;
  };
  try {
    /* ---- 基线：判绿 ---- */
    let h = audit("clean");
    say(h.length === 0, "基线A 干净包判绿（dex 里内嵌真实 model-studio.js 与真实插件声明，不误伤）", describe(h));
    /* 真树里就有这个名字：`lib/arm64-v8a/libc++_shared.so` 那一族。带 `+` 的条目名从前被
     * 字符集过滤器整个丢掉，于是"该红的静默判绿"。这条基线钉住"能枚举到且不误伤"。 */
    h = audit("clean-cxx", { outer: [{ name: "lib/arm64-v8a/libc++_shared.so", data: "\x7fELF\x02\x01\x01\x00fake-shared-object" }] });
    say(h.length === 0, "基线B 原生库里名字带 + 的 .so 被枚举到且判绿", describe(h));

    /* ---- 泄漏方向：判红（命中即可，允许同时暴露多处） ---- */
    h = audit("leak-session-file", {
      outer: [{ name: "assets/studio-session.json", data: JSON.stringify({ cookie: "_uticket=0123456789abcdef0123456789abcdef" }) }],
    });
    say(h.some((x) => /studio-session/i.test(x) || /Studio 会话/.test(x) || /cookie 键值/.test(x)), "方向① 包内藏会话文件判红", describe(h));
    h = audit("leak-cookie-value", {
      outer: [{ name: "assets/settings.json", data: '{"_uticket":"0123456789abcdef0123456789abcdef"}' }],
    });
    say(h.some((x) => /Studio 会话 cookie 赋值/.test(x)), "方向① 凭据值（文件名无线索）判红", describe(h));
    h = audit("leak-host-token", { outer: [{ name: "assets/host-token", data: "0123456789abcdef0123456789abcdef0123456789abcdef" }] });
    say(h.some((x) => /文件名命中禁止材料黑名单：assets\/host-token/.test(x)), "方向① 宿主令牌文件名判红", describe(h));
    h = audit("leak-plus-name", { outer: [{ name: "assets/weird+a+b.log", data: "运行日志不该进包" }] });
    say(h.some((x) => /文件名命中禁止材料黑名单：assets\/weird\+a\+b\.log/.test(x)),
      "方向① 条目名带 + 的日志文件判红（枚举口径必须看得见它）", describe(h));

    /* ---- 证据对账：每个方向单独坏一次，且只由这一条判据引起 ---- */
    const dirs = [
      ["方向⑤ 缺随包证据判红，话术是「来源无法核对」而不是「少一个文件」", "no-info", /来源无法核对/],
      ["方向⑤ schema 不认判红", "bad-schema", /schema 不认/],
      ["方向⑤ 摘要形状不对判红：随手写的证据也算过 ⇒ 那张证据是装饰", "bad-digest", /不是 sha256 形状/],
      ["方向⑤ 证据的组名单少一组判红：这份证据不是这一代口径写的", "bad-groups", /输入组名单与当前口径不是同一份/],
      ["方向⑤ 包内插件声明与仓库根不是同一份判红", "cap-drift", /包内插件声明与仓库根/],
    ];
    const canBuild = () => {
      if (rootCapabilityBytes()) return true;
      console.error("  [!] 仓库根没有 DataInsight.capability.json：cap-drift 这个方向构造不出来，不能假设判据有效");
      return false;
    };
    for (const [label, tamper, re] of dirs) {
      if (tamper === "cap-drift" && !canBuild()) {
        failures.push(`${label}（方向无法构造：仓库根缺插件声明）`);
        continue;
      }
      const hits = audit(`t-${tamper}`, { tamper });
      say(hits.length > 0 && hits.every((x) => re.test(x)), label, describe(hits));
    }

    /* ---- 第 6 层：原生库 ABI 面（取代退役的 wrong-abi），两个方向各只坏一处 ---- */
    const want = declaredAbis();
    if (!want || want.length < 2) {
      failures.push(`方向⑥ 无法构造：读不出 abiFilters 或声明不足两份（现读 ${JSON.stringify(want)}）`);
    } else {
      h = audit("abi-missing", { libAbis: [want[0]] });
      say(h.length > 0 && h.every((x) => /原生库 ABI 集合与 abiFilters 声明不是同一份/.test(x)),
        "方向⑥ 少打一份原生库判红（包内集合 ≠ 声明）", describe(h));
      h = audit("abi-extra", { libAbis: [...want, "armeabi-v7a"] });
      say(h.length > 0 && h.every((x) => /原生库 ABI 集合与 abiFilters 声明不是同一份/.test(x)),
        "方向⑥ 多出一份没声明的原生库判红（反方向也有牙）", describe(h));
      h = audit("abi-none", { libAbis: [] });
      say(h.length > 0 && h.every((x) => /包里没有 lib\/<abi>\/ 原生库/.test(x)),
        "方向⑥ 一份原生库都没有判红（不许折成「空集合对得上」）", describe(h));
    }

    /* ---- 第 7 层发布硬化解析器自证（纯解析，不依赖真实 SDK；真实 APK 由主流程另行核） ---- */
    const bDbg = parseBadging("package: name='zcx.datainsight' versionCode='13' versionName='1.2.10'\napplication-debuggable\nsdkVersion:'26'\ntargetSdkVersion:'34'\n");
    const bRel = parseBadging("package: name='zcx.datainsight' versionCode='14' versionName='1.3.0'\nsdkVersion:'26'\ntargetSdkVersion:'34'\n");
    say(bDbg.debuggable === true && bRel.debuggable === false && bRel.versionName === "1.3.0",
      "方向⑦ badging 解析：debuggable 检出、release 不误报", `debug=${bDbg.debuggable} rel=${bRel.debuggable}`);
    const sOk = parseApksigner("Verifies\nVerified using v2 scheme (APK Signature Scheme v2): true\nVerified using v3 scheme (APK Signature Scheme v3): true\nSigner #1 certificate SHA-256 digest: AABB\n");
    const sDbg = parseApksigner("Verifies\nVerified using v2 scheme (APK Signature Scheme v2): true\nVerified using v3 scheme (APK Signature Scheme v3): false\nSigner #1 certificate SHA-256 digest: ccdd\n");
    say(sOk.verified && sOk.v2 && sOk.v3 && sOk.digests[0] === "aabb"
      && sDbg.verified && sDbg.v2 && !sDbg.v3 && sDbg.digests[0] === "ccdd",
      "方向⑦ apksigner 解析：v2/v3 分档与证书指纹归一化", `ok=${JSON.stringify(sOk)} dbg=${JSON.stringify(sDbg)}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return failures;
}

/* ---------------------------------------------------------------- 主流程 */

const cliArgs = process.argv.slice(2);
const emulatorMode = cliArgs.includes("--emulator");
const arg = cliArgs.find((a) => !a.startsWith("--"));
if (cliArgs.includes("--selftest")) {
  console.log("== 干净包审计·判据自证（基线必须绿 / 泄漏与证据失真方向必须红）==");
  const failures = selfTest();
  if (failures.length) {
    console.error(`\n[x] 尺子自检未通过（${failures.length} 条）：审计的判据不可信`);
    process.exit(1);
  }
  console.log("== 判据自证通过：该红的红、该绿的绿 ==");
  process.exit(0);
}

const apk = path.resolve(arg || "");
if (!apk || !fs.existsSync(apk)) {
  console.error(`[x] APK 不存在：${apk}`);
  process.exit(1);
}
if (emulatorMode && !/-emu\.apk$/i.test(path.basename(apk))) {
  console.error("[x] --emulator 只允许用于模拟器回归包（文件名必须以 -emu.apk 结尾）：交付包禁止跳过发布硬化");
  process.exit(2);
}

console.log("== 判据自证（每次审计前先证明尺子会红也会绿）==");
const rulerFailures = selfTest();
if (rulerFailures.length) {
  console.error(`\n[x] 尺子自检未通过（${rulerFailures.length} 条），停止审计：判据不可信，出包禁止`);
  process.exit(1);
}

const { files, hits, layout, identity } = auditApk(apk);
if (emulatorMode) {
  console.log("\n[emulator] 模拟器回归调试包：跳过第 7 层发布硬化（debuggable / debug.keystore 为预期；只做资产/证据/ABI/泄漏审计）");
} else {
  hits.push(...auditReleaseArtifact(apk));
}
console.log(`\n干净包审计：${files.length} 个条目，必带资产 ${REQUIRED.length} 项`);
console.log(`产物身份：${identity.name}  SHA-256 ${identity.sha256}（${(identity.bytes / 1048576).toFixed(1)}MB）`);
if (layout.referenced) {
  const waste = ((layout.fileSize - layout.referenced - layout.cdSize - 22) / 1024 / 1024).toFixed(1);
  console.log(`落位：文件 ${(layout.fileSize / 1024 / 1024).toFixed(1)}MB，条目净占 ${(layout.referenced / 1024 / 1024).toFixed(1)}MB，未引用 ${waste}MB（正常应 < 2MB）`);
}
console.log(`sidecar：${sidecarNote(apk, identity)}`);
if (hits.length) {
  console.error("[x] 未通过——产物缺必带资产、夹带禁止材料、构建证据与包内字节对不上、原生库 ABI 面与声明不符，或发布硬化（debuggable/签名/证书）不达标，禁止分发：");
  for (const h of hits) console.error("  - " + h);
  process.exit(1);
}
console.log(emulatorMode
  ? "[ok] 模拟器回归包：必带资产齐备、证据与包内字节互相对得上、原生库 ABI 面与声明一致，日志/凭据/签名材料零命中（发布硬化层按 --emulator 跳过）"
  : "[ok] 干净包：必带资产齐备、证据与包内字节互相对得上、原生库 ABI 面与声明一致、非 debuggable 且签名/证书非调试键，日志/凭据/签名材料零命中");