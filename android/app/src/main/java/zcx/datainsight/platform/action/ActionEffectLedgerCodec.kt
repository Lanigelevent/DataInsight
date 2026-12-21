package zcx.datainsight.platform.action

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import org.json.JSONTokener

internal object ActionEffectLedgerCodec {
    fun read(text: String): ActionEffectLedgerState {
        if (text.isEmpty()) return ActionEffectLedgerState(DataActionContract.SCHEMA_VERSION, emptyList(), emptyList())
        return try {
            val tokener = JSONTokener(text)
            val obj = tokener.nextValue() as? JSONObject ?: corrupt()
            require(tokener.nextClean() == '\u0000')
            decode(obj)
        } catch (_: JSONException) {
            corrupt()
        } catch (_: IllegalArgumentException) {
            corrupt()
        } catch (_: DataActionDecodeException) {
            corrupt()
        }
    }

    fun write(state: ActionEffectLedgerState): String = JSONObject()
        .put("schemaVersion", state.schemaVersion)
        .put("receipts", JSONArray().also { array -> state.receipts.forEach { array.put(JSONObject(DataActionCodec.writeReceipt(it))) } })
        .put("retiredInvocationIds", JSONArray().also { array -> state.retiredInvocationIds.forEach { array.put(it) } })
        .toString()

    private fun decode(obj: JSONObject): ActionEffectLedgerState {
        require(obj.keys().asSequence().all { it in setOf("schemaVersion", "receipts", "retiredInvocationIds") }) {
            "效果账本含未知字段"
        }
        val version = obj.get("schemaVersion") as? Int ?: throw ActionEffectLedgerCorruptException()
        require(version == DataActionContract.SCHEMA_VERSION) { "未知效果账本 schema" }
        val receiptsArray = obj.getJSONArray("receipts")
        val retiredArray = obj.getJSONArray("retiredInvocationIds")
        val receipts = (0 until receiptsArray.length()).map { DataActionCodec.readReceipt(receiptsArray.getJSONObject(it).toString()) }
        val retired = (0 until retiredArray.length()).map { retiredArray.getString(it) }
        require(receipts.map { it.invocationId }.distinct().size == receipts.size) { "效果账本 invocation 重复" }
        require(retired.all { it.isNotBlank() } && retired.distinct().size == retired.size) { "invocation 围栏损坏" }
        require(receipts.none { it.invocationId in retired }) { "效果账本与 invocation 围栏交叉" }
        return ActionEffectLedgerState(version, receipts, retired)
    }

    private fun corrupt(): Nothing = throw ActionEffectLedgerCorruptException()
}
