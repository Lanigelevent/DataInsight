package zcx.datainsight.ui.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import zcx.datainsight.AppUiState
import zcx.datainsight.platform.agent.KeyProfile

/** 服务商 Key 状态与输入；已知本机服务不展示 Key 栏，自定义服务保留可选 Key。 */
@Composable
internal fun ProviderKeySection(
    state: AppUiState,
    editing: KeyProfile?,
    showKeyField: Boolean,
    keyInput: String,
    onKeyInput: (String) -> Unit,
) {
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    Text(
        if (showKeyField) {
            "Key：" + (state.keyStates[state.editingProfileId]?.status
                ?: if (editing == null) "还没存过这一份" else "还没读回这一份的 Key 状态")
        } else {
            "Key：这家服务无需 Key"
        },
        style = MaterialTheme.typography.labelSmall,
        color = muted,
    )
    if (!showKeyField) return
    OutlinedTextField(
        value = keyInput,
        onValueChange = onKeyInput,
        label = { Text("API Key（只写不读回）") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
        /* 只设键盘档位不等于上掩码：`KeyboardType.Password` 管的是输入法行为，
         * 屏幕上那一串仍是明文——实测无障碍树里逐字读得到整把 Key，
         * 于是截图、录屏与读屏软件全都把它带走。掩码是这一行，缺它这条面就是漏的。 */
        visualTransformation = PasswordVisualTransformation(),
        modifier = Modifier.fillMaxWidth(),
    )
    Text(
        "Key 不回显；需要更换时重新粘贴。",
        style = MaterialTheme.typography.labelSmall,
        color = muted,
    )
}
