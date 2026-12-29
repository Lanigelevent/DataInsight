package zcx.datainsight.platform

/**
 * 图片 OCR 解码的像素预算（I-8，2026-12-29）：防超大图全量解码 OOM。
 * 纯整数运算，JVM 单测直接钉；调用方（[OcrRecognize]）按上限拒绝并给可读原因。
 */
object OcrPixelBudget {
    /** 单张图解码的像素上限（24M ≈ 6000×4000；覆盖常见 12MP 手机照与扫描件）。 */
    const val MAX_DECODE_PIXELS: Long = 24_000_000L

    fun pixelsOf(width: Int, height: Int): Long =
        if (width <= 0 || height <= 0) 0L else width.toLong() * height.toLong()

    fun exceeded(width: Int, height: Int): Boolean = pixelsOf(width, height) > MAX_DECODE_PIXELS

    /** 降采样倍数（2 的幂）：保证宽高各除以它之后总像素 ≤ 预算。 */
    fun sampleSizeFor(width: Int, height: Int, maxPixels: Long = MAX_DECODE_PIXELS): Int {
        var sample = 1
        while (pixelsOf(width / sample, height / sample) > maxPixels && sample < 4096) sample *= 2
        return sample
    }
}
