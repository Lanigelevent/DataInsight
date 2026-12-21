/* =============================================================================
 * 破坏性操作的确认。
 *
 * 之前每个页面各写一段 `try { await showModal(...) } catch { /* 直接执行 *\/ }`——
 * 那个 catch 把"弹窗调用失败"当成了"用户同意"：真机上原生弹窗一旦出错
 * （超时 / 桥接异常），删除就会绕过确认直接执行，对不可恢复操作是不可接受的。
 *
 * 规则：
 *  - 用户取消 → 返回 false（不执行）；
 *  - 弹窗调用失败 → 返回 false，并提示"确认失败"（不执行）。
 *    预览环境不用特殊处理：showModal 有 mock 实现，本来就能弹。
 * ========================================================================== */

import { invokeNative, BridgeError } from '@/shared/bridge'

export interface ConfirmOptions {
  title: string
  content: string
  /** 确认按钮文案，默认「确定」 */
  confirmText?: string
}

/**
 * 弹确认框，返回用户是否确认。
 * 任何异常路径（取消 / 桥接失败）都返回 false —— 破坏性操作宁可少做，不能多做。
 */
export async function confirmDestructive(options: ConfirmOptions): Promise<boolean> {
  try {
    const { confirm } = await invokeNative('showModal', {
      title: options.title,
      content: options.content,
      confirmText: options.confirmText ?? '确定',
      showCancel: true,
    })
    return confirm === true
  } catch (error) {
    // 用户在原生弹窗里点了取消，会以 cancelled 抛出来
    if (error instanceof BridgeError && error.code === 'cancelled') return false
    return false
  }
}
