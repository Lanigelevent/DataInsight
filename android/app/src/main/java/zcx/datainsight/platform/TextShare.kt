package zcx.datainsight.platform

import android.content.Context
import android.content.Intent
import android.widget.Toast

object TextShare {
    fun share(context: Context, title: String, text: String): ExportShareOutcome = try {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(intent, "分享报告"))
        ExportShareOutcome.HandedOff
    } catch (_: android.content.ActivityNotFoundException) {
        Toast.makeText(context, "分享面板打不开", Toast.LENGTH_SHORT).show()
        ExportShareOutcome.Failed
    } catch (_: SecurityException) {
        Toast.makeText(context, "分享面板打不开", Toast.LENGTH_SHORT).show()
        ExportShareOutcome.Failed
    }
}
