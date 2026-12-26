package zcx.datainsight.platform.ocr

import android.graphics.Bitmap

/** 按扩展名把 DOCX 内嵌的矢量图（WMF/EMF）渲染成位图；未知格式返回 null。 */
internal object VectorImageRenderer {
    fun render(name: String, bytes: ByteArray): Bitmap? = when (name.substringAfterLast('.', "").lowercase()) {
        "wmf" -> WmfRenderer.render(bytes)
        "emf" -> EmfRenderer.render(bytes)
        else -> null
    }
}
