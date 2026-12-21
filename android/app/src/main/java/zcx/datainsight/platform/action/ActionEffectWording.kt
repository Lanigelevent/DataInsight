package zcx.datainsight.platform.action

object ActionEffectWording {
    fun verb(verb: DataActionVerb): String = when (verb) {
        DataActionVerb.IMPORT -> "导入"
        DataActionVerb.DELETE -> "删除"
        DataActionVerb.EXPORT -> "导出"
        DataActionVerb.SHARE -> "分享"
        DataActionVerb.MODEL_CALL -> "模型调用"
    }

    fun state(state: ActionEffectState): String = when (state) {
        ActionEffectState.STARTED -> "进行中"
        ActionEffectState.APPLIED -> "已生效"
        ActionEffectState.NOT_APPLIED -> "未生效"
        ActionEffectState.UNKNOWN -> "待核对"
    }

    fun target(type: DataActionTargetType): String = when (type) {
        DataActionTargetType.DATASET -> "数据集"
        DataActionTargetType.FILE -> "文件"
        DataActionTargetType.SHARE_TARGET -> "分享内容"
        DataActionTargetType.MODEL_ENDPOINT -> "模型端点"
    }
}
