package zcx.datainsight.platform.context

/**
 * DataInsight 上下文信封 → core 类型化契约。
 *
 * 两套类型不能互相依赖（core 是组合构建的上游）；映射逐字段保留 id/trust/content/digest/pin，
 * core 入口再用 [com.stragent.core.context.ContextContract] 独立校验一次。
 */
object CoreContextMapper {
    fun toCore(envelope: ContextEnvelope): com.stragent.core.context.ContextEnvelope =
        com.stragent.core.context.ContextEnvelope(
            policyHash = envelope.policyHash,
            pin = envelope.pin?.let { pin ->
                com.stragent.core.context.ContextPin(
                    datasetId = pin.datasetId,
                    datasetDigest = pin.datasetDigest,
                    reportId = pin.reportId,
                    reportDigest = pin.reportDigest,
                )
            },
            blocks = envelope.blocks.map { block ->
                com.stragent.core.context.ContextBlock(
                    id = block.id,
                    trust = com.stragent.core.context.ContextTrust.valueOf(block.trust.name),
                    content = block.content,
                    digest = block.digest,
                )
            },
        )
}
