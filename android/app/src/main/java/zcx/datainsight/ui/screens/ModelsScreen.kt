package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import zcx.datainsight.AppUiState

/**
 * P6.3：模型配置的唯一二级页。
 *
 * 设置页只留一个「模型与接入」入口；四个旧入口（服务商 API / Step Studio / AMOO / 本机模型）
 * 都收进这里：第一个签页是接入平表（[ModelAccessCard] 原样复用），第二个签页是
 * Step Studio 登录与开关（[StudioScreen] 原样复用，进页自动刷新）。
 */
@Composable
fun ModelsScreen(
    state: AppUiState,
    settings: SettingsActions = SettingsActions(),
    studio: StudioActions = StudioActions(),
    initialTab: Int = 0,
) {
    var tab by rememberSaveable { mutableIntStateOf(initialTab) }
    Column(Modifier.fillMaxSize()) {
        TabRow(
            selectedTabIndex = tab,
            containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
            contentColor = MaterialTheme.colorScheme.primary,
        ) {
            Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text("接入") })
            Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text("Step Studio") })
        }
        when (tab) {
            0 -> LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item { ModelAccessCard(state, settings.copy(onOpenStudio = { tab = 1 })) }
            }
            else -> StudioScreen(state, studio)
        }
    }
}
