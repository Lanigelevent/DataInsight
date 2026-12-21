package zcx.datainsight.platform.domain.usecase.dataset

import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import zcx.datainsight.platform.data.SandboxDatasetRepository
import zcx.datainsight.platform.dataset.DatasetSandbox

class LoadDatasetsUseCaseTest {
    @Test
    fun `筛选不改份数 且来源字段随记录带回`() {
        val dir = Files.createTempDirectory("di-usecase-datasets-").toFile()
        try {
            val repo = SandboxDatasetRepository(DatasetSandbox(dir))
            repo.importProse("第一份.txt", "甲")
            repo.importProse("第二份.txt", "乙")
            val useCase = LoadDatasetsUseCase(repo)

            val all = useCase.execute()
            assertEquals(2, all.items.size)
            assertEquals(2, all.used)
            assertTrue(all.items.all { it.hasTime })

            val filtered = useCase.execute("第二")
            assertEquals(1, filtered.items.size)
            assertEquals("第二份.txt", filtered.items.single().name)
            assertEquals(2, filtered.used)
        } finally {
            dir.deleteRecursively()
        }
    }
}
