package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.Session

interface SessionRepository {
    fun list(): List<Session>
    fun find(sessionId: String): Session?
    fun delete(sessionId: String)
    fun rename(sessionId: String, title: String)
    fun archive(sessionId: String, archived: Boolean)
}
