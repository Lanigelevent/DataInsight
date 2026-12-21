package zcx.datainsight.platform

/**
 * 表单值 → 引擎参数的换算（纯函数，可单测）。
 *
 * 口径三条：
 *  1. **空白即不传**：留空的参数不进 params（引擎侧按缺省处理），不传空串冒充"用户填了空"；
 *  2. **类型跟声明走**：声明是 number/integer/boolean 的按对应类型转，转不动就**原样送出去**——
 *     让引擎把话说出来（"必须是数字"），而不是客户端悄悄吞掉；
 *  3. **数组/对象按 JSON 解析**：解析不动也原样送出去，同上。
 */
object ParamValues {
    fun toParams(specs: List<ParamSpec>, raw: Map<String, String>): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        for (spec in specs) {
            val text = raw[spec.name]?.trim().orEmpty()
            if (text.isEmpty()) continue
            out[spec.name] = convert(spec, text)
        }
        return out
    }

    fun convert(spec: ParamSpec, text: String): Any = when (spec.type) {
        "number" -> text.toDoubleOrNull() ?: text
        "integer" -> text.toLongOrNull() ?: text
        "boolean" -> text.equals("true", ignoreCase = true)
        "array", "object" -> parseJsonOrRaw(text)
        else -> text
    }

    /**
     * 数组/对象按 JSON 解析；**解析不动就原样送出去**——
     * 让引擎把话说出来（"必须是数组"），而不是客户端悄悄吞掉用户的输入。
     */
    private fun parseJsonOrRaw(text: String): Any =
        runCatching { org.json.JSONArray(text) }.getOrNull()
            ?: runCatching { org.json.JSONObject(text) }.getOrNull()
            ?: text
}
