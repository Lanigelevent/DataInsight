/* 能力声明模板 —— 复制本文件、去掉下划线前缀改名后使用（_ 开头的文件不会被加载）
 * 规则来源：《STEPX Neo 本机应用开发对接文档》§3 与 §10
 * 一个文件导出一个能力对象；同模块多个能力可以导出数组。
 */
module.exports = {
  // <模块>_<动作>_<对象>，全小写下划线，全局唯一，对外发布后不得改名
  method: 'yourmodule_get_status',

  // 按 §3.6 四要素写：做什么 / 什么场景用 / 参数含义与缺省 / 返回什么
  description:
    '<做什么>。<什么场景下用>。参数 <name> 表示 <含义>，缺省为 <默认值>。返回 <结构说明>。',

  // 面向用户的**中文名**（D3-D-034）：调用方界面拿它当卡片标题——从 method 名猜中文必然难看，
  // 能力自己声明才叫口径。契约上是"可选但强烈建议"，实际上不写就等于把标题让给方法名。
  displayName: '<一目了然的中文名>',

  // 界面落位（D3-D-034，缺省 'catalog'）：
  //   catalog —— 出现在能力目录，用户逐条点得开（绝大多数能力用这个，即什么都不写）
  //   builtin —— 已被宿主收进**系统内置功能**（导入/清单/删除/导出这类数据进出的基础动作），
  //              不再单列，避免界面冗余；**前提是宿主另给了入口**，否则等于把能力藏起来
  //   agent   —— 由**智能体模块**驱动（出报告 / 追问），不单列在目录里，避免与智能体主模块重复
  // surface: 'catalog',

  // 显式声明的**发现词**（M3-C-015）：调用方检索会在 method + description + keywords 上匹配。
  // 靠描述措辞偶然命中不可靠，显式声明才可被逐条实测。
  // keywords: ['<同义词>', '<场景词>'],

  inputSchema: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        description: '作用: 目标对象标识。缺省处理: 必填，无默认值。例值: demo',
      },
      mode: {
        type: 'string',
        enum: ['fast', 'full'],
        description: '作用: 执行模式。缺省处理: 未传时按 fast。',
      },
      requestId: {
        type: 'string',
        description: '作用: 幂等键，重复调用相同 requestId 只生效一次。缺省处理: 可选。',
      },
    },
    required: ['target'],
  },

  timeout: 30, // 秒。按最坏耗时声明，参考档位 15 / 30 / 60 / 150
  execType: 'LOCAL', // 涉及本机硬件 / 文件 / 系统设置的能力必须 LOCAL

  // exec 可选。mock 阶段不写 exec 会返回 {status:'mock'}；
  // 写法：exec(params) { return { ... }; }，抛 Error('中文说明') 即返回 {ok:false, error}。
};
