package zcx.datainsight.presentation.usage

import zcx.datainsight.platform.agent.UsageSummary

data class UsageUiState(
    val periodDays: Int = 7,
    val loading: Boolean = false,
    val summary: UsageSummary? = null,
    val error: String? = null,
)
