package zcx.datainsight.platform.context

import org.json.JSONObject

object ContextGuard {
    fun messages(
        envelope: ContextEnvelope,
        expectedPolicyHash: String,
        activePin: ContextPin? = envelope.pin,
    ): List<Pair<String, String>> {
        validate(envelope, expectedPolicyHash, activePin)
        return envelope.blocks.map { block ->
            val role = if (block.trust == ContextTrust.TRUSTED_POLICY) "system" else "user"
            role to render(block)
        }
    }

    fun validate(
        envelope: ContextEnvelope,
        expectedPolicyHash: String,
        activePin: ContextPin? = envelope.pin,
    ) {
        requireSha256(expectedPolicyHash)
        require(envelope.policyHash == expectedPolicyHash) { "上下文策略摘要与当前策略不一致" }
        require(envelope.blocks.map { it.id }.distinct().size == envelope.blocks.size) { "上下文块编号不得重复" }
        val policy = envelope.blocks.filter { it.trust == ContextTrust.TRUSTED_POLICY }
        require(policy.size == 1 && policy.single().digest == expectedPolicyHash) { "上下文必须有且只有一份当前策略" }
        envelope.blocks.forEach { block ->
            require(block.id.isNotBlank()) { "上下文块编号不能为空" }
            require(block.digest == ContextDigest.sha256(block.content)) { "上下文块摘要与正文不一致" }
            require(BOUNDARY_TOKEN !in block.content) { "上下文正文不得伪造信任边界" }
        }
        validatePin(envelope.pin)
        require(envelope.pin == activePin) { "上下文固定的数据集/报告已变化" }
    }

    private fun validatePin(pin: ContextPin?) {
        if (pin == null) return
        require(pin.datasetId.isNotBlank()) { "上下文固定缺数据集编号" }
        requireSha256(pin.datasetDigest)
        if (pin.reportId != null || pin.reportDigest != null) {
            require(!pin.reportId.isNullOrBlank()) { "上下文固定缺报告编号" }
            requireSha256(requireNotNull(pin.reportDigest))
        }
    }

    private fun render(block: ContextBlock): String = buildString {
        append("[[CONTEXT_TRUST=").append(block.trust.name).append(" id=").append(block.id)
        append(" digest=").append(block.digest).append("]]\n")
        append(JSONObject.quote(block.content)).append("\n[[/CONTEXT_TRUST]]")
    }

    private fun requireSha256(value: String) {
        require(value.length == 64 && value.all { it in '0'..'9' || it in 'a'..'f' }) { "摘要必须是 64 位小写 SHA-256" }
    }

    private const val BOUNDARY_TOKEN = "[[CONTEXT_TRUST="
}
