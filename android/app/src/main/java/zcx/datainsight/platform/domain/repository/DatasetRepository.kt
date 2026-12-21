package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.AnalysisInput
import zcx.datainsight.platform.domain.model.Dataset
import zcx.datainsight.platform.domain.model.DatasetProblem

/** 数据集列表与沙箱读数的领域形状；used/capacity 为 null 表示"还没数过"。 */
data class DatasetListing(
    val items: List<Dataset>,
    val problems: List<DatasetProblem>,
    val used: Int?,
    val capacity: Int?,
    val directory: String,
)

/** 重导时用户显式指定的形状（与既有 platform/dataset/ReimportShape 一一对应，映射在 data 层做）。 */
enum class DatasetImportShape {
    TABLE,
    PROSE,
}

/** 导入回执：成功带领域数据集与淘汰名单，失败带原因；不抛异常冒充"用户输入被拒"。 */
sealed interface DatasetImportOutcome {
    data class Ok(val dataset: Dataset, val evicted: List<String> = emptyList()) : DatasetImportOutcome
    data class Rejected(val reason: String) : DatasetImportOutcome
}

interface DatasetRepository {
    /** 名称筛选不区分大小写；`used` 始终是未筛选的总数（搜索框条数 ≠ 本机份数）。 */
    fun list(query: String = ""): DatasetListing
    fun importMaterial(name: String, bytes: ByteArray): DatasetImportOutcome
    fun importProse(name: String, text: String): DatasetImportOutcome
    fun reimport(datasetId: String, shape: DatasetImportShape): DatasetImportOutcome
    fun delete(datasetId: String): Boolean
    fun find(datasetId: String): Dataset?

    /** 分析运行输入：表格与正文两态；读不出返回 null，不折成空表。 */
    fun loadAnalysisInput(datasetId: String): AnalysisInput?
}
