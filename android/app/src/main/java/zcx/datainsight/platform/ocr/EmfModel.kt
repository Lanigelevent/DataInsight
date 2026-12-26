package zcx.datainsight.platform.ocr

internal data class EmfHeaderInfo(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width: Int get() = right - left
    val height: Int get() = bottom - top
}

internal data class EmfFont(
    val height: Int,
    val weight: Int,
    val italic: Boolean,
    val charset: Int,
    val face: String,
)

internal data class EmfPen(val color: Int, val width: Float)

internal data class EmfBrush(val color: Int, val style: Int)

internal sealed interface EmfObject {
    data class Pen(val pen: EmfPen) : EmfObject
    data class Brush(val brush: EmfBrush) : EmfObject
    data class Font(val font: EmfFont) : EmfObject
}

internal data class EmfSnapshot(
    val world: EmfAffine,
    val winOrgX: Float,
    val winOrgY: Float,
    val winExtX: Float,
    val winExtY: Float,
    val viewOrgX: Float,
    val viewOrgY: Float,
    val viewExtX: Float,
    val viewExtY: Float,
    val pen: EmfPen?,
    val brush: EmfBrush?,
    val font: EmfFont,
    val textColor: Int,
    val textAlign: Int,
    val currentX: Float,
    val currentY: Float,
)
