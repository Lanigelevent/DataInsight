package zcx.datainsight.platform.domain.repository

import zcx.datainsight.platform.domain.model.Report

interface ReportRepository {
    fun list(): List<Report>
    fun save(report: Report): String
    fun delete(reportId: String)
    fun clear()
}
