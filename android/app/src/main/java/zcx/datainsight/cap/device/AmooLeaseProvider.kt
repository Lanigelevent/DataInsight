package zcx.datainsight.cap.device

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import zcx.datainsight.platform.amoo.AmooLeaseState

/**
 * D-064 只读租约 provider（本方端点）：一行四列 `holder / since / expiresAt / turnId`。
 * 只交接忙/闲，不含提示词、回答或任何用户内容；写接口一律拒绝。
 * 读权限 `zcx.amoo.permission.LEASE_READ`（normal），Plutrol 声明同名 uses-permission 即可读。
 */
class AmooLeaseProvider : ContentProvider() {

    override fun onCreate(): Boolean = true

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor {
        val cols = if (projection.isNullOrEmpty()) COLUMNS else projection.map { it ?: "" }.toTypedArray()
        val lease = AmooLeaseState.snapshot()
        val row = arrayOfNulls<Any>(cols.size)
        for (i in cols.indices) {
            row[i] = when (cols[i]) {
                "holder" -> lease.holder
                "since" -> lease.since
                "expiresAt" -> lease.expiresAt
                "turnId" -> lease.turnId
                else -> null
            }
        }
        return MatrixCursor(cols, 1).apply { addRow(row) }
    }

    override fun getType(uri: Uri): String? = null

    override fun insert(uri: Uri, values: ContentValues?): Uri? =
        throw UnsupportedOperationException("租约 provider 只读")

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("租约 provider 只读")

    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int =
        throw UnsupportedOperationException("租约 provider 只读")

    companion object {
        const val AUTHORITY = "zcx.datainsight.amoo-lease"
        val COLUMNS = arrayOf("holder", "since", "expiresAt", "turnId")
    }
}
