package zcx.datainsight.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zcx.datainsight.platform.StudioModel
import zcx.datainsight.platform.StudioModels
import zcx.datainsight.ui.MonoText
import zcx.datainsight.ui.NoteBanner
import zcx.datainsight.ui.TagChip
import zcx.datainsight.ui.Tone


/** 拉到的目录：来源标签、备注、auto 行与逐项行——模型卡剩下的只是开关与文案。 */
@Composable
internal fun ModelListSection(
    models: StudioModels,
    current: String,
    canSelect: Boolean,
    onSelect: (String) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        TagChip(
            text = if (models.fromSite) "站点清单" else "内置兜底",
            tone = if (models.fromSite) Tone.SUCCESS else Tone.WARNING,
        )
        TagChip(text = "${models.models.size} 个", tone = Tone.NEUTRAL)
    }
    if (models.note.isNotBlank()) {
        NoteBanner(models.note)
    }
    AutoModelRow(selected = current == "auto", enabled = canSelect, onSelect = onSelect)
    for (model in models.models) {
        ModelRow(
            model = model,
            selected = current == model.id,
            enabled = canSelect,
            onSelect = onSelect,
        )
    }
}

/** 「让站点决定」这一行（默认 auto）。 */
@Composable
internal fun AutoModelRow(selected: Boolean, enabled: Boolean, onSelect: (String) -> Unit) {
    ModelRow(
        model = StudioModel(id = "auto", name = "自动（由站点决定）", isDefault = false),
        selected = selected,
        enabled = enabled,
        onSelect = onSelect,
    )
}

/** 一枚模型：选中态加描边；点一下写进配置（立刻生效）。 */
@Composable
internal fun ModelRow(
    model: StudioModel,
    selected: Boolean,
    enabled: Boolean,
    onSelect: (String) -> Unit,
) {
    val scheme = MaterialTheme.colorScheme
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled && !selected) { onSelect(model.id) },
        shape = MaterialTheme.shapes.medium,
        colors = CardDefaults.cardColors(
            containerColor = if (selected) scheme.primaryContainer else scheme.surface,
        ),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
        border = androidx.compose.foundation.BorderStroke(
            width = if (selected) 2.dp else 1.dp,
            color = if (selected) scheme.primary else scheme.outlineVariant,
        ),
    ) {
        Row(
            Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    model.name,
                    style = MaterialTheme.typography.titleSmall,
                    color = if (selected) scheme.onPrimaryContainer else scheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                MonoText(
                    text = model.id,
                    color = if (selected) scheme.onPrimaryContainer else scheme.onSurfaceVariant,
                )
            }
            if (model.isDefault) TagChip(text = "站点默认", tone = Tone.INFO)
            if (selected) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        Icons.Filled.Check,
                        contentDescription = null,
                        tint = scheme.primary,
                    )
                    Text(
                        "当前",
                        style = MaterialTheme.typography.labelMedium,
                        color = scheme.primary,
                    )
                }
            }
        }
    }
}
