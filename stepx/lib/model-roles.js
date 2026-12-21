/* =============================================================================
 * stepx/lib/model-roles.js —— 模型角色三档的唯一出处（批 M-6 · D7-T-MIKA-4）
 *
 * 为什么要这一层：D3-D-047 把 `agents[].model` 定成「模型偏好，不是实况」，于是
 * 「这一轮该用哪枚模型」全仓只有一个答案——通道的那一枚。可产品上早晚有三件代价不同的事
 * 要跑模型：**主**（出报告与追问，长上下文、要稳）、**看图**（多模态，等 OCR 那条动线）、
 * **轻量**（改写、归类这类小任务，要便宜快）。没有「档」这个概念时它们只能共用一枚，
 * 而用户想换其中一档就没有地方说；各开各的环境变量又会长出第五份「谁读它」的悬案。
 * 所以先把**声明**立成一份权威，消费面（谁来读）由接入自证那一步交代。
 *
 * 三条口径，松一条这层就变成装饰：
 *   1) **没有消费者的档必须如实说没有**。看图档在 T-MIKA-2（图片/截图表格导入）之前
 *      没有任何调用点——把它写成「已生效」就是又一次「算了没人读」（**D5-T-210**）。
 *      因此 `consumer` / `hasConsumer` / `pending` 是这份声明的一部分，界面与 `/health`
 *      都念得出，而不是只存在于注释里。
 *   2) **没配就是没配，不折成默认**。只有 **主** 这一档允许回落到通道模型（它本来就是那枚，
 *      说"回落到通道"是在描述事实）；**看图 / 轻量** 拿主模型顶上＝替用户猜他要什么，
 *      更坏的是接入自证会把"猜出来的那枚"报成"这一档通了"——那是假结论，不是降级。
 *   3) **环境变量的名字只在这一处拼**。门禁、checklist、文档都从这里取（`ROLE_ENV_NAMES`），
 *      不各自抄字符串（**M3-C-047** 同族：说法只许有一份，两份早晚分叉）。
 *
 * 零依赖、零 I/O、不碰网络：`process.env` 只读，且所有函数都接受注入的 `env`，
 * 这样这条声明在 Node 侧与 JVM 侧（客户端有一份镜像）都能被同一个场景问一遍。
 * ========================================================================== */
'use strict';

function text(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

/**
 * 三档的声明。**顺序就是呈现顺序**（主 → 看图 → 轻量），不是按字母排——
 * 接入自证选候选时按这个顺序补，用户看到的也是这个顺序。
 *
 * `channelFallback` 只有 主 为 true：通道模型本身就是"主"，回落是在描述现况；
 * 另两档没有回落，`effective` 为空就是"这一档没配"。
 */
const MODEL_ROLES = [
  {
    role: '主',
    id: 'primary',
    env: 'STEPX_MODEL_PRIMARY',
    channelFallback: true,
    hasConsumer: true,
    consumer: '出报告与追问（`stragent_generate_report` / `stragent_ask_followup` 走的就是这一档）',
    pending: '',
  },
  {
    role: '看图',
    id: 'vision',
    env: 'STEPX_MODEL_VISION',
    channelFallback: false,
    hasConsumer: false,
    consumer: '',
    pending: 'T-MIKA-2（图片 / 截图表格导入）——在这一条动线接上模型之前，这一档没有任何调用点',
  },
  {
    role: '轻量',
    id: 'light',
    env: 'STEPX_MODEL_LIGHT',
    channelFallback: false,
    hasConsumer: false,
    consumer: '',
    pending: '尚未立项（候选消费者：把本轮小结改写成人话的那一步）——没有调用点，配了也不会有人用',
  },
];

/** 变量名清单的唯一出处（checklist 与门禁从这里取，不各自抄）。 */
const ROLE_ENV_NAMES = MODEL_ROLES.map((spec) => spec.env);

/**
 * 「这一档写了没有」——空白值折成**没写**，与 `realModelSwitchState()` 的 `written` 同一条口径。
 * 理由在那边已经写过一次：`STEPX_MODEL_VISION=`（空串）是"没决定"，不是"决定用空名"。
 */
function isWritten(vars, name) {
  return Object.prototype.hasOwnProperty.call(vars, name) && text(vars[name]) !== '';
}

/**
 * 三档的逐档实况。
 *
 * @param {object} [env] 注入的环境（缺省读 `process.env`）
 * @param {string} [channelModel] 当前通道的模型名（只有 主 会用它回落）
 * @returns {Array<{role:string,id:string,env:string,written:boolean,configured:string|null,
 *   effective:string|null,source:'role'|'channel'|'none',hasConsumer:boolean,
 *   consumer:string,pending:string}>}
 */
function roleStatuses(env, channelModel = '') {
  const vars = env || process.env;
  const channel = text(channelModel);
  return MODEL_ROLES.map((spec) => {
    const configured = text(vars[spec.env]);
    const written = isWritten(vars, spec.env);
    let effective = configured || null;
    let source = configured ? 'role' : 'none';
    if (!effective && spec.channelFallback && channel) {
      effective = channel;
      source = 'channel';
    }
    return {
      role: spec.role,
      id: spec.id,
      env: spec.env,
      written,
      configured: configured || null,
      effective,
      source,
      hasConsumer: spec.hasConsumer === true,
      consumer: spec.consumer,
      pending: spec.pending,
    };
  });
}

/**
 * `/health.modelRoles` 用的摘要：**只有布尔与计数，一个模型名都不出**。
 *
 * 为什么模型名不进这里：`/health` 免鉴权（同设备任何应用都读得到），通道那枚已经由
 * `modelBackend.model` 说了一次（那是配置不是凭据，且界面上早就显示）；把三档的名字
 * 再摊开一份只是把攻击面摊宽，而**接入自证**那条按需接口（走宿主鉴权）才是要看名字的地方。
 */
function rolesSummary(env, channelModel = '') {
  const statuses = roleStatuses(env, channelModel);
  return {
    declared: statuses.length,
    configured: statuses.filter((s) => s.effective !== null).length,
    byRole: statuses.map((s) => ({
      role: s.role,
      hasConsumer: s.hasConsumer,
      resolved: s.effective !== null,
      source: s.source,
    })),
  };
}

module.exports = {
  MODEL_ROLES,
  ROLE_ENV_NAMES,
  roleStatuses,
  rolesSummary,
};
