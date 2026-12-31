package zcx.datainsight

import androidx.lifecycle.viewModelScope

import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import zcx.datainsight.platform.agent.AgentHost

internal fun AppViewModel.startViewModel() {
    loadArchives()
    /* 会话权威在本机，列表不再等引擎就绪——启动即刷新一次缓存，引擎未起时历史会话照样看得见。 */
    refreshSessionList()
    /* 权威在本机，就不该被任何远端的可用性闸住：启动即读，不挂引擎健康。 */
    loadCatalog()
    stateFlow.update { it.copy(reportEngines = AgentHost.declaredReportEngines()) }
    loadDatasets(stateFlow.value.datasetQuery)
    viewModelScope.launch { recoverActionEffects() }
    loadStudioStatus()
    viewModelScope.launch { reloadSources() }
}
