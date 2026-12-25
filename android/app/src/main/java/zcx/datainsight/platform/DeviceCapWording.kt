package zcx.datainsight.platform

/**
 * 设备能力供给的用户可见措辞（D-061 DC-1/2）。承诺住纯层、JVM 单测问得到（照 [DestructiveWording] 纪律）。
 * 每档各有各的句子；读不到/没权限不折成"空"或"成功"（C-079）。
 */
object DeviceCapWording {

    /** 剪贴板导入入口与回执。 */
    object Clipboard {
        const val ENTRY = "从剪贴板读取"
        fun receipt(r: DeviceCap.Receipt): String = when (r) {
            is DeviceCap.Receipt.Value -> "读到剪贴板内容，先预览再导入。"
            DeviceCap.Receipt.Empty -> "剪贴板现在是空的，没有可导入的内容。"
            is DeviceCap.Receipt.Gap -> when (r.cause) {
                DeviceCap.Cause.NO_PERMISSION -> "现在读不了剪贴板：请回到本应用点按后再试（系统不允许后台读）。"
                else -> "剪贴板这一档没读到，不假装它是空的。"
            }
        }
    }

    /** 分享接收路由说明。 */
    object Share {
        const val UNTRUSTED_URI = "只接收系统分享的 content:// 文件，这个来源不能导入。"
        fun route(route: DeviceCap.ShareRoute): String = when (route) {
            DeviceCap.ShareRoute.TABLE -> "收到表格，走导入链。"
            DeviceCap.ShareRoute.IMAGE -> "收到图片，先识别预览再确认导入。"
            DeviceCap.ShareRoute.TEXT -> "收到文本，走粘贴导入。"
            DeviceCap.ShareRoute.UNSUPPORTED -> "这个格式暂不支持，请分享 CSV/表格/图片或文本。"
        }
    }

    /** CameraX 直拍（D-056 修订：允许 CameraX，申请 CAMERA）。 */
    object Camera {
        const val ENTRY = "拍一张表格"
        const val NO_CAMERA = "这台设备没有可用相机，改从相册选图。"
        const val DENIED = "相机权限没给，拍不了；可在系统设置里开启，或改从相册选图。"
        const val CAPTURED = "已拍下，先识别预览再确认导入。"
        const val CANCELLED = "没拍，已取消。"
    }

    /** 报告完成通知：收场码同源，不编成功。 */
    object Notify {
        fun body(outcome: String): String = when (outcome) {
            "done" -> "报告已完成，点开查看。"
            "partial" -> "报告出了部分结果，点开看缺哪些。"
            "failed" -> "这轮分析没成功，点开看原因。"
            "cancelled" -> "这轮分析已取消。"
            "liveness_lost" -> "运行中断，这轮没跑完。"
            else -> "这轮分析已结束。"
        }
    }
}
