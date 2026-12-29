package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.Report

interface ReportRepository {
    suspend fun list(): List<Report>
    suspend fun save(report: Report): String
    suspend fun delete(reportId: String)
    suspend fun clear()
}
