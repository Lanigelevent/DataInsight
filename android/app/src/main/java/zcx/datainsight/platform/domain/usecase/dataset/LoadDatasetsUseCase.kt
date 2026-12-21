package zcx.datainsight.platform.domain.usecase.dataset

import zcx.datainsight.platform.domain.repository.DatasetListing
import zcx.datainsight.platform.domain.repository.DatasetRepository

/** 数据集清单：筛选在仓库层先做，份数始终是未筛选的总数。 */
class LoadDatasetsUseCase(private val repository: DatasetRepository) {
    fun execute(query: String = ""): DatasetListing = repository.list(query)
}
