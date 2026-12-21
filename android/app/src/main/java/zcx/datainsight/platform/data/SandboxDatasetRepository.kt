package zcx.datainsight.platform.data

import com.stragent.core.csv.Csv
import com.stragent.core.dataset.datasetFromParsed
import zcx.datainsight.platform.dataset.DatasetEntry
import zcx.datainsight.platform.dataset.DatasetSandbox
import zcx.datainsight.platform.dataset.ImportDecision
import zcx.datainsight.platform.dataset.ImportResult
import zcx.datainsight.platform.dataset.ReimportShape
import zcx.datainsight.platform.dataset.StrictDatasetCsv
import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.text.ProseSegments
import zcx.datainsight.platform.domain.model.DatasetProblem
import zcx.datainsight.platform.domain.repository.DatasetImportOutcome
import zcx.datainsight.platform.domain.repository.DatasetImportShape
import zcx.datainsight.platform.domain.repository.DatasetListing
import zcx.datainsight.platform.domain.repository.DatasetRepository

/** DatasetRepository 的 data 实现：只委托既有 DatasetSandbox 与 ImportDecision，不复制存储逻辑。 */
class SandboxDatasetRepository(
    private val sandbox: DatasetSandbox,
    private val now: () -> Long = System::currentTimeMillis,
) : DatasetRepository {
    override fun list(query: String): DatasetListing {
        val listing = sandbox.list()
        val needle = query.trim().lowercase()
        /* 先按名字筛、再读来源：与既有 DatasetAuthority.filter→summary 的调用次序一致，
         * 不给未命中的记录多读一次 origin。 */
        val entries = if (needle.isEmpty()) listing.toList() else listing.filter { it.name.lowercase().contains(needle) }
        return DatasetListing(
            items = entries.map(::toDomain),
            problems = listing.problems.map { DatasetProblem(it.file, it.reason) },
            used = listing.size,
            capacity = sandbox.capacity,
            directory = sandbox.directoryPath,
        )
    }

    override fun importMaterial(name: String, bytes: ByteArray): DatasetImportOutcome {
        val decision = ImportDecision.decide(name, bytes).getOrElse {
            return DatasetImportOutcome.Rejected(it.message ?: "材料解析失败")
        }
        val result = when (decision) {
            is ImportDecision.Table -> {
                val csv = StrictDatasetCsv.encode(decision.table.columns, decision.table.rows)
                sandbox.import(name, csv, now())
            }
            is ImportDecision.Prose -> {
                val text = decision.prose.content.segments.joinToString("\n\n") { it.text }
                sandbox.importProse(name, text, now())
            }
            is ImportDecision.Mixed -> {
                val text = decision.prose.content.segments.joinToString("\n\n") { it.text }
                val csv = StrictDatasetCsv.encode(decision.table.columns, decision.table.rows)
                sandbox.importMixed(name, text, csv, now())
            }
        }
        return outcome(result) { id -> sandbox.attachSource(id, name, bytes) }
    }

    override fun importProse(name: String, text: String): DatasetImportOutcome =
        outcome(sandbox.importProse(name, text, now()))

    override fun reimport(datasetId: String, shape: DatasetImportShape): DatasetImportOutcome {
        val legacy = when (shape) {
            DatasetImportShape.TABLE -> ReimportShape.TABLE
            DatasetImportShape.PROSE -> ReimportShape.PROSE
        }
        return outcome(sandbox.reimport(datasetId, legacy))
    }

    override fun delete(datasetId: String): Boolean = sandbox.remove(datasetId)

    override fun find(datasetId: String): Dataset? =
        sandbox.list().firstOrNull { it.id == datasetId }?.let(::toDomain)

    override fun loadAnalysisInput(datasetId: String): AnalysisInput? {
        val stored = sandbox.storedRecord(datasetId) ?: return null
        val table = stored.rawCSV.takeIf { it.isNotBlank() }?.let { csv ->
            datasetFromParsed(stored.entry.name, stored.entry.importedAt, Csv.parseDelimited(csv))
        }
        val text = stored.prose?.let(ProseSegments::content)
        return when {
            table != null -> AnalysisInput(
                name = table.name,
                importedAtMs = table.importedAt,
                columns = table.columns,
                rows = table.rows,
                columnTypes = table.columnTypes,
                text = text,
            )
            text != null -> AnalysisInput(
                name = stored.entry.name,
                importedAtMs = stored.entry.importedAt,
                columns = emptyList(),
                rows = emptyList(),
                columnTypes = emptyList(),
                text = text,
            )
            else -> null
        }
    }

    private fun outcome(result: ImportResult, attachSource: ((String) -> Unit)? = null): DatasetImportOutcome =
        when (result) {
            is ImportResult.Ok -> {
                attachSource?.invoke(result.entry.id)
                DatasetImportOutcome.Ok(toDomain(result.entry), result.evicted)
            }
            is ImportResult.Rejected -> DatasetImportOutcome.Rejected(result.reason)
        }

    private fun toDomain(entry: DatasetEntry): Dataset {
        val source = sandbox.sourceOf(entry.id)
        return Dataset(
            id = entry.id,
            name = entry.name,
            rows = entry.rows,
            columns = entry.columns,
            importedAtMs = entry.importedAt,
            format = source?.format.orEmpty(),
            sourceName = source?.file.orEmpty(),
            proseChars = entry.proseChars,
        )
    }
}
