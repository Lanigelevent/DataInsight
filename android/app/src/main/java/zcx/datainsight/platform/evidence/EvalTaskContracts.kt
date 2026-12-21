package zcx.datainsight.platform.evidence

enum class EvalSplit { TUNE, HOLDOUT }

data class EvalInputRef(val path: String, val digest: String)

data class EvalExpectation(val name: String, val value: Double?, val textDigest: String?)

data class EvalTask(
    val schemaVersion: Int,
    val taskId: String,
    val split: EvalSplit,
    val inputRefs: List<EvalInputRef>,
    val expected: List<EvalExpectation>,
    val skipReason: String? = null,
)

data class EvalTaskSet(val tasks: List<EvalTask>)

object EvalTaskContract {
    const val SCHEMA_VERSION = 1

    fun validate(task: EvalTask) {
        require(task.schemaVersion == SCHEMA_VERSION) { "未知评测任务 schema" }
        require(task.taskId.isNotBlank()) { "评测任务编号不能为空" }
        require(task.inputRefs.isNotEmpty()) { "评测任务必须有输入引用" }
        require(task.inputRefs.map { it.path }.distinct().size == task.inputRefs.size) { "评测任务输入路径不得重复" }
        task.inputRefs.forEach(::validateInput)
        task.expected.forEach(::validateExpectation)
        if (task.skipReason.isNullOrBlank()) {
            require(task.expected.isNotEmpty()) { "未跳过的评测任务必须有期望" }
        } else {
            require(task.expected.isEmpty()) { "跳过的评测任务不得夹带期望结论" }
        }
    }

    fun validate(set: EvalTaskSet) {
        require(set.tasks.map { it.taskId }.distinct().size == set.tasks.size) { "评测任务编号不得重复" }
        set.tasks.forEach(::validate)
        val tuneInputs = inputs(set.tasks.filter { it.split == EvalSplit.TUNE })
        val holdoutInputs = inputs(set.tasks.filter { it.split == EvalSplit.HOLDOUT })
        require(tuneInputs.intersect(holdoutInputs).isEmpty()) { "holdout 输入不得进入 tune" }
    }

    private fun validateInput(input: EvalInputRef) {
        val path = input.path
        require(path.isNotBlank() && !path.startsWith('/') && '\\' !in path) { "评测输入必须是仓内相对路径" }
        require(!path.contains(':')) { "评测输入不得使用盘符或 URI" }
        require(path.split('/').none { it == ".." || it == "." }) { "评测输入不得路径穿越" }
        require(input.digest.length == 64 && input.digest.all { it in '0'..'9' || it in 'a'..'f' }) {
            "评测输入 digest 必须是 SHA-256"
        }
    }

    private fun validateExpectation(expectation: EvalExpectation) {
        require(expectation.name.isNotBlank()) { "期望指标不能为空" }
        val hasValue = expectation.value != null
        val hasTextDigest = expectation.textDigest != null
        require(hasValue xor hasTextDigest) { "期望必须且只能给数值或文本摘要" }
        expectation.value?.let { require(it.isFinite()) { "期望数值必须有限" } }
        expectation.textDigest?.let { digest ->
            require(digest.length == 64 && digest.all { it in '0'..'9' || it in 'a'..'f' }) { "期望文本摘要必须是 SHA-256" }
        }
    }

    private fun inputs(tasks: List<EvalTask>): Set<String> = tasks.flatMap { task ->
        task.inputRefs.map { "${it.path}@${it.digest}" }
    }.toSet()
}
