package zcx.datainsight.platform

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.core.content.FileProvider
import java.io.File

/**
 * 把导出的文件交给系统：分享面板走 FileProvider 的 `content://`，不申请存储权限。
 *
 * 目录范围在 `res/xml/file_paths.xml` 里只放了 `exports/`——分享出去的最小面，
 * 数据集、审计、Studio 会话这些目录都不暴露。
 */
sealed class ExportShareOutcome {
    data object HandedOff : ExportShareOutcome()
    data object Failed : ExportShareOutcome()
}

object ExportShare {
    const val AuthoritySuffix = ".fileprovider"

    fun authority(context: Context): String = context.packageName + AuthoritySuffix

    fun uriOf(context: Context, file: File): Uri =
        FileProvider.getUriForFile(context, authority(context), file)

    fun share(context: Context, file: File, mime: String, title: String): ExportShareOutcome = try {
        val uri = uriOf(context, file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime.ifBlank { "application/octet-stream" }
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            clipData = ClipData.newRawUri(title, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "分享$title"))
        ExportShareOutcome.HandedOff
    } catch (_: android.content.ActivityNotFoundException) {
        Toast.makeText(context, "分享面板打不开", Toast.LENGTH_SHORT).show()
        ExportShareOutcome.Failed
    } catch (_: SecurityException) {
        Toast.makeText(context, "分享面板打不开", Toast.LENGTH_SHORT).show()
        ExportShareOutcome.Failed
    }
}
