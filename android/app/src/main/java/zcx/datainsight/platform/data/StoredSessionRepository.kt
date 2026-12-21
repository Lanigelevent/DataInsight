package zcx.datainsight.platform.data

import zcx.datainsight.platform.SessionSummary
import zcx.datainsight.platform.domain.model.Session
import zcx.datainsight.platform.domain.repository.SessionRepository

/** SessionRepository 的 data 实现：只映射既有 SessionSummary，落盘由注入的读写委托完成。 */
class StoredSessionRepository(
    private val load: () -> List<SessionSummary>,
    private val store: (List<SessionSummary>) -> Unit,
) : SessionRepository {
    override fun list(): List<Session> = load().map(::toDomain)

    override fun find(sessionId: String): Session? = load().firstOrNull { it.id == sessionId }?.let(::toDomain)

    override fun delete(sessionId: String) {
        store(load().filterNot { it.id == sessionId })
    }

    override fun rename(sessionId: String, title: String) {
        store(load().map { if (it.id == sessionId) it.copy(title = title) else it })
    }

    override fun archive(sessionId: String, archived: Boolean) {
        store(load().map { if (it.id == sessionId) it.copy(archived = archived) else it })
    }

    private fun toDomain(summary: SessionSummary): Session = Session(
        id = summary.id,
        datasetId = summary.datasetId,
        title = summary.title,
        messageCount = summary.messageCount,
        updatedAtMs = summary.updatedAt,
        archived = summary.archived,
        reportId = summary.reportId,
    )
}
