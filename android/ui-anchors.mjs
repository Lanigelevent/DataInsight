/* ui-anchors.mjs —— 界面文案锚点的**单一来源**（D12 EX-11 第 2 步）。
 *
 * 病（D11 F15 的另一半）：回归脚本把产品文案写在自己的正则里。产品改一次措辞，
 * 脚本那一头不会红、只会**认不出来**——一次明确的失败被等成 90s 超时，
 * 红的那条说不出原因（D5-T-098 同族：证据通道自己哑掉）。
 *
 * 药：文案只有一个地方写（本表），两处消费：
 *   ① device-check 从这里取锚点去屏幕上找、去判断"是不是已经报失败了"；
 *   ② ci-probe 的 ui-anchors 判据逐条验"这条文案还在它声明的那个 Kotlin 文件里"——
 *      产品改名时**红线落在台账上**，改一行表就能对上，而不是等下一次上设备才发现。
 *   ③ 结构类判据（sample-import / sample-flow）一律**不碰文案**，只认接线与形状：
 *      改文案正例必须继续通过，改接线必须变红。这条由变异自证盯着。
 *
 * 这里只收**回归脚本要用**的那几条，不是全应用的文案表；`kotlin` 是相对 android/ 的路径。
 */

export const UI_ANCHORS = [
  {
    key: 'empty-title',
    text: '本机还没有数据集',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
    usedBy: '第 ⑮ 步：确认清空后真的进了空态（不是停在列表页）',
  },
  {
    key: 'sample-analyze',
    text: '导入样例并立即分析',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
    usedBy: '第 ⑮ 步：一键动线那颗按钮（点它一次完成导入 + 选数据 + 开跑）',
  },
  /* 批 AP（T-PICKER-1 接线）：图片 OCR 端到端要用到的四格文案。产品改措辞时红要落在这张表上，
   * 不是等下一次上设备才发现"脚本认不出那颗按钮了"（EX-11 第 2 步同一口径）。 */
  /* 页身份按**顶栏副标题**认，不按列表里的某颗按钮认（w33 学的）：副标题住在不滚动的顶栏，
   * 视口滚到哪儿它都在；而「导入一份表格」那种条目跟着列表滚，拿它当"到没到这一页"的证据，
   * 会把"到了但滚到底了"读成"没到"——正是这一批要分开的那两种形状。 */
  {
    key: 'datasets-subtitle',
    text: '导入数据或文字，点一条记录进入分析、报告与追问',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/AppRoot.kt',
    usedBy: '第 ⑮ 步（图片 OCR 端到端）：确认焦点那一下真把界面带到了数据集页，再谈入口找不找得到',
  },
  {
    key: 'ocr-image-entry',
    text: '图片识别（先预览再导入）',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
    usedBy: '第 ⑮ 步（图片 OCR 端到端）：唤起系统文件选择器的那颗按钮',
  },
  {
    key: 'ocr-lang-latin',
    text: '英文 / 数字',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
    usedBy: '第 ⑮ 步：语言档——夹具是拉丁字母表，选它；**由脚本按用户先前那一格的选择走，不替他猜**',
  },
  {
    key: 'ocr-preview-title',
    text: '识别结果预览',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/OcrPreviewDialog.kt',
    usedBy: '第 ⑮ 步：URI 交回 App 之后"识别成了、还没入库"那一格的标题（产品侧回执）',
  },
  {
    key: 'ocr-preview-confirm',
    text: '作为表格导入',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/OcrPreviewDialog.kt',
    usedBy: '第 ⑮ 步：预览无未确认格时的表格导入按钮（点它才真的落库）',
  },
  {
    key: 'ocr-preview-keep',
    text: '仍按现在的内容导入',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/OcrPreviewDialog.kt',
    usedBy: '第 ⑮ 步：还有未确认格时同一颗按钮的另一句话（按钮文案会随剩余格数变，两个都要认）',
  },
  {
    key: 'sample-fail-banner',
    text: '样例一键动线没走完',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/DsSections.kt',
    usedBy: '第 ⑮ 步：等报告时的提前退出锚点——动线失败要立刻收队并抄出原因，不许等满 90s',
  },
  {
    key: 'sample-report-name',
    text: '样例 · 门店月度销售',
    kotlin: 'app/src/main/java/zcx/datainsight/AppViewModel.kt',
    usedBy: '第 ⑮ 步：确认当前数据集是内置样例；它同时出现在顶栏，不能单独证明报告已生成',
  },
  {
    key: 'chat-report-status',
    text: '有报告',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt',
    usedBy: '第 ⑮ 步：顶栏状态证明当前聊天已有报告；与样报名分开读，避免把页面标题当报告身份',
  },
  {
    key: 'agent-error-banner',
    text: '操作失败：',
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/ChatScreen.kt',
    usedBy: '第 ⑮ 步：分析失败时提前收队并抄出原因，不再等满 90 秒后误报成报告卡缺内容',
  },
  {
    key: 'report-call-steps',
    /** 参数化文案（中间夹着数字）不能整句逐字比对：`regex` 是给脚本用的匹配式，
     *  `chunks` 是给闸门用的证据——每段中文实词都必须还在 Kotlin 的代码串里。
     *  产品把分隔符从「 · 」换成「 / 」时，闸门先红，而不是让判据在设备上永远匹配不上
     *  （2026-10-28 那一轮 D-111「跑出了样报，但要点 / 调用步数没同帧出现」就红在这条链上）。 */
    regex: '调用轨迹（\\d+ 步 · 失败 \\d+ 步）',
    chunks: ['调用轨迹', '步 · 失败', '步）'],
    kotlin: 'app/src/main/java/zcx/datainsight/ui/screens/ReportCardParts.kt',
    usedBy: '第 ⑫ 步：默认折叠的调用轨迹摘要；过程信息不再占据报告正文首屏',
  },
  {
    /* 批 BN 第五刀（**D3-D-057 口径 2b** 的可观测性那一格）：设置页那张只读能力清单。
     * 进表的是两段实词而不是整句：标题那一段证明"这一张在"，「只读」那一段证明"它说自己只读"——
     * 卡片正文是引擎目录现出的（条数与名字随引擎变），没法整句比。
     * "卡里不许有动作件"不由本表管：那一维在 `ci-probe` 的静态锁上判源码（设备帧分不清
     * "这屏没按钮"与"这一帧没采到按钮"，而源码里有没有 `onClick` 是确定的）。 */
    key: 'readonly-ability-manifest',
    /* 批 CT-1-e：这张卡有了两路来路（引擎 /search 与 core 自声明），抬头各一句但都含「能力清单」，
     * 所以锚点认这一段而不是认「引擎能力清单」——否则进程内那一路的走查会永远匹配不上，
     * 把"换了真源"读成"卡片不见了」。两句文案都住纯层 InProcessCatalog，kotlin 字段跟着指过去。 */
    chunks: ['能力清单', '只读：这一张不执行'],
    kotlin: 'app/src/main/java/zcx/datainsight/platform/InProcessCatalog.kt',
    usedBy: 'D-154：设置页给出只读引擎能力清单（标题、只读声明与分组条数都在场）',
  },
  /* 批 CC（走查 P0-② / P0-④）：新两格要认的界面文案。文案现在住在纯层话术表里，
   * 锚点表认的是**表里那一句的前缀**——产品改措辞那天，红要落在这张表与台账上，
   * 而不是表现为"脚本找不到那颗按钮"（EX-11 第 2 步同一口径）。 */
  {
    key: 'clear-history-button',
    text: '清空历史（',
    kotlin: 'app/src/main/java/zcx/datainsight/platform/DestructiveWording.kt',
    usedBy: 'D-155：报告历史弹窗里那颗清空按钮（份数写在按钮上，走查 ① 的"按下去之前看得见代价"）',
  },
];

const BY_KEY = new Map(UI_ANCHORS.map((a) => [a.key, a]));

/** 取文案原文；键写错直接抛——静默返回 undefined 等于把锚点变成"永远匹配不上"。 */
export function anchorText(key) {
  const a = BY_KEY.get(key);
  if (!a) throw new Error(`界面锚点表里没有「${key}」这一项（现有键：${UI_ANCHORS.map((x) => x.key).join(' / ')}）`);
  return a.text;
}

/**
 * 取"一条锚点由几段实词组成"（回执这类由若干标签拼成的目标，没有整句文案）。
 * 键写错或这一项没声明 chunks 一律抛——和 `anchorText` 同一条规矩：
 * 静默返回 `undefined` 会把锚点变成"永远匹配不上"，那时红的是采集，不是产品。
 * 返回的是副本，调用方改了不会污染表（表是唯一出处，不能被写）。
 */
export function anchorChunks(key) {
  const a = BY_KEY.get(key);
  if (!a) throw new Error(`界面锚点表里没有「${key}」这一项（现有键：${UI_ANCHORS.map((x) => x.key).join(' / ')}）`);
  if (!Array.isArray(a.chunks) || !a.chunks.length) throw new Error(`锚点「${key}」没声明 chunks，取不了（整句文案请用 anchorText()）`);
  return [...a.chunks];
}

/** 提前退出用的"这一轮已经明确失败了"识别式：由表生成，不在脚本里另抄一份。
 *  产品侧的口径是"动线没走完就挂这条横幅"（DatasetsScreen 里那句注释写明**不写**「导入失败」，
 *  因为协调器也可能在交接那步拒绝、那时导入其实成功了），所以这里只认这一条横幅：
 *  多认一个不存在的词等于把"横幅没出现"这种采集失效伪装成"看到了失败"。 */
export function failureAnchors() {
  return [anchorText('sample-fail-banner')];
}

/** 取参数化文案的匹配式；同样不许静默返回 undefined。 */
export function anchorRegex(key) {
  const a = BY_KEY.get(key);
  if (!a) throw new Error(`界面锚点表里没有「${key}」这一项`);
  if (!a.regex) throw new Error(`锚点「${key}」是整句文案，用 anchorText() 取`);
  return new RegExp(a.regex);
}

/**
 * 把 Kotlin 源码剥成"只剩代码串"的那一份（批 AP 修的正是这一步）。
 *
 * 为什么要单独拿出来了：原来这一行是
 *   `src.replace(/\/\*[\s\S]*?\*\//g, ' ')` 之后再按 `//` 砍行尾。
 * 两个假设都不成立，而且**都是往"找不到文案"那个方向坏**（找不到就红，红的是台账说产品改了措辞）：
 *   ① 字符串里可以出现"斜杠接星号"：`filePicker` 与 `imagePicker` 各自 launch 的那两个 MIME 通配字面量
 *      （`*` 斜杠 `*`，以及 `image/` 斜杠 `*`）就是——非贪婪正则从那一带起一路吃到下一个"星号接斜杠"，
 *      **中间整段真代码被当成注释吞掉**。DatasetsScreen 里「图片识别（先预览再导入）」与
 *      「英文 / 数字」正是这么"消失"的（批 AP 新收这两条锚点时当场红，而产品文案一字未改）；
 *      ——顺带一提，本条注释起初把那两串**原样抄进块注释**，于是 JS 的块注释被那对结束符提前关掉，
 *      `node --check` 当场红在这一行：DatasetsScreen 里那句"注释里不要出现那对开注释符"讲的正是这件事，
 *      我在一处写着这条警告的地方犯了它。
 *   ② Kotlin 的块注释**可以嵌套**（该文件自己的注释就在说这件事），非贪婪正则只认第一层，
 *      遇到嵌套就把内层收尾当成外层收尾，剩下的半截注释被当成代码留下。
 *
 * 所以这里按 Kotlin 的实际语法走：字符串（含 `"""` 三引号）整段原样保留、块注释按深度配对、
 * 行注释到行尾。读不懂的部分不猜——宁可保留，也不要误报"产品改了措辞"。
 *
 * @param {string} src Kotlin 源码原文
 * @returns {string} 只剩代码（注释换成空格，行结构保留）
 */
export function kotlinCodeOnly(src = '') {
  const text = String(src);
  let out = '';
  let i = 0;
  let depth = 0;
  while (i < text.length) {
    const two = text[i] + (text[i + 1] ?? '');
    if (depth > 0) {
      if (two === '/*') { depth++; i += 2; continue }
      if (two === '*/') { depth--; i += 2; if (depth === 0) out += ' '; continue }
      i += 1;
      continue;
    }
    if (two === '/*') { depth = 1; i += 2; continue }
    if (two === '//') { while (i < text.length && text[i] !== '\n') i++; continue }
    const ch = text[i];
    if (ch === '"' && text.slice(i, i + 3) === '"""') {
      let j = i + 3;
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue }
        if (text.slice(j, j + 3) === '"""') { j += 3; break }
        j += 1;
      }
      out += text.slice(i, j); i = j; continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < text.length) {
        if (text[j] === '\\') { j += 2; continue }
        if (text[j] === ch) { j += 1; break }
        if (text[j] === '\n') break;          // 单行串不跨行：跨行说明这里不是串
        j += 1;
      }
      out += text.slice(i, j); i = j; continue;
    }
    out += ch; i += 1;
  }
  return out;
}

/** 台账 ↔ Kotlin 的逐条核对（ci-probe 的 ui-anchors 判据调用；纯函数，离线跑）。
 *  @param {(rel:string)=>string} read 读 android/ 下相对路径的函数
 *  @returns {missing:string[]} 每条对不上的说明；空数组 = 全部锚点仍咬得住当前源码 */
export function missingAnchors(read) {
  const missing = [];
  for (const a of UI_ANCHORS) {
    let src = '';
    try {
      src = read(a.kotlin);
    } catch {
      missing.push(`锚点「${a.key}」声明的源码文件读不到：${a.kotlin}`);
      continue;
    }
    /* 只认**代码串**里的出现：注释里提到一句不算产品还在这么写（状态表会和文案漂移，
     * 与 cycle-evidence 判据同一口径）。剥注释交给 kotlinCodeOnly（它认字符串与嵌套块注释）。 */
    const code = kotlinCodeOnly(src);
    const parts = a.text ? [a.text] : a.chunks ?? [];
    if (!parts.length) {
      missing.push(`锚点「${a.key}」既没有 text 也没有 chunks：闸门没东西可核，等于没收进表`);
      continue;
    }
    const lost = parts.filter((p) => !code.includes(p));
    if (lost.length) {
      missing.push(`锚点「${a.key}」的文案在 ${a.kotlin} 的代码串里找不到：${lost.join(' / ')} —— 产品改了措辞，台账没跟上（改本表这一行，别改判据）`);
    }
  }
  return missing;
}
