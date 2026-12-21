/* 超时边界测试夹具（文档 §8.4「超时边界」条目）：
 * 内部固定延迟 1.2 秒，timeout 却声明 1 秒 —— 必然触发超时路径。
 * 用来验证：超时后返回结构化中文错误，而不是挂死或崩溃。
 */
module.exports = {
  method: 'demo_slow_echo',
  displayName: '示例·慢速回声',
  description:
    '延迟 1.2 秒后原样回显文本（超时边界示例，timeout 故意声明为 1 秒，必然超时）。测试能力超时判定时用。参数 message 表示要回显的文本，缺省为 ping。返回 {echo}。',
  inputSchema: {
    type: 'object',
    properties: {
      message: {
        type: 'string',
        description: '作用: 要回显的文本。缺省处理: 未传按 ping。例值: hello',
      },
    },
    required: [],
  },
  timeout: 1,
  exec(params) {
    return new Promise((resolve) => {
      setTimeout(() => resolve({ echo: params.message ?? 'ping' }), 1200);
    });
  },
};
