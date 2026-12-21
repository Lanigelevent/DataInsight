package zcx.datainsight.ui.screens

import android.content.Context
import android.content.Intent
import android.provider.Settings

/** 打开本应用的通知设置，而不是泛化的应用信息页。 */
internal fun notificationSettingsIntent(context: Context): Intent =
    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
