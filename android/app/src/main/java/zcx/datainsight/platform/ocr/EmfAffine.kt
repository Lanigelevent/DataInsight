package zcx.datainsight.platform.ocr

/** 2D 仿射（x' = a*x + c*y + e；y' = b*x + d*y + f）；EMF 的 XFORM 顺序为 m11,m12,m21,m22,dx,dy。 */
internal data class EmfAffine(
    val a: Float = 1f,
    val b: Float = 0f,
    val c: Float = 0f,
    val d: Float = 1f,
    val e: Float = 0f,
    val f: Float = 0f,
) {
    fun mapX(x: Float, y: Float): Float = a * x + c * y + e
    fun mapY(x: Float, y: Float): Float = b * x + d * y + f

    companion object {
        val IDENTITY = EmfAffine()

        /** 先应用 inner，再应用 outer。 */
        fun compose(outer: EmfAffine, inner: EmfAffine): EmfAffine = EmfAffine(
            a = outer.a * inner.a + outer.c * inner.b,
            b = outer.b * inner.a + outer.d * inner.b,
            c = outer.a * inner.c + outer.c * inner.d,
            d = outer.b * inner.c + outer.d * inner.d,
            e = outer.a * inner.e + outer.c * inner.f + outer.e,
            f = outer.b * inner.e + outer.d * inner.f + outer.f,
        )
    }
}
