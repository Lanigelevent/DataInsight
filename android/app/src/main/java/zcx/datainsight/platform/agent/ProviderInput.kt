package zcx.datainsight.platform.agent

import java.text.Normalizer

/** 服务商地址与模型名只接受 ASCII 形状；中文输入法产生的全角标点先归一化。 */
object ProviderInput {
    fun normalize(value: String): String = Normalizer.normalize(value.trim(), Normalizer.Form.NFKC)
        .replace('。', '.')
        .replace('，', ',')
        .replace('：', ':')
        .replace('；', ';')
}
