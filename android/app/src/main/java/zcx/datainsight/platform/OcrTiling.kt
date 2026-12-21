package zcx.datainsight.platform

/**
 * 长截图分页的纯几何层：把一张高图切成有重叠的纵向条带，并把各条带识别出的块
 * 映射回全图坐标、丢掉切边上的半块、去掉重叠区的重复块。
 *
 * 为什么需要它：ML Kit 对整图做缩放，1080×4200 的长截图会被读成 1 列 × 4 行
 * （2026-11-26 真机实测）；同构的 1080×2000 图能读成 3 列 × 16 行。分页让每一条带都
 * 落在识别器稳定的高度内，再把坐标拼回全图。
 *
 * 纯 Kotlin、零 Android 依赖——条带规划与合并都能在 JVM 上逐条正反两试；
 * 解码、裁剪与识别通道留在 [OcrRecognize]。
 */
internal data class TileWindow(val top: Int, val bottom: Int)

internal object OcrTiling {
    /**
     * 单条带的最大高度。2000px 在同构对照里已稳定（3 列 × 16 行），4200px 会坏；
     * 取 1600 留余量，同时让 2000px 图也只切两条。
     */
    const val MAX_TILE_HEIGHT = 1600

    /** 相邻条带的重叠：要盖住一整行（本仓夹具行高约 110px），200 足够且不重复太多。 */
    const val OVERLAP = 200

    fun windows(height: Int, maxTile: Int = MAX_TILE_HEIGHT, overlap: Int = OVERLAP): List<TileWindow> {
        require(height > 0) { "图片高度必须为正：$height" }
        require(maxTile > 0) { "条带高度必须为正：$maxTile" }
        require(overlap in 0 until maxTile) { "重叠必须落在 [0, maxTile) 内：$overlap / $maxTile" }
        if (height <= maxTile) return listOf(TileWindow(0, height))
        val out = ArrayList<TileWindow>((height + maxTile - 1) / maxTile + 1)
        var top = 0
        while (top < height) {
            val bottom = minOf(top + maxTile, height)
            out.add(TileWindow(top, bottom))
            if (bottom >= height) break
            top = bottom - overlap
        }
        return out
    }

    /**
     * `tiles` 里的块坐标是**条带内本地坐标**；返回全图坐标。
     * 切边上的块（本地上/下沿贴边）一律丢弃——重叠 200 > 行高，相邻条带一定有一份完整的；
     * 留在两侧会把同一行拼两次，或者把半块和整块塞进同一格。
     */
    fun merge(tiles: List<Pair<TileWindow, List<OcrBlock>>>, fullHeight: Int): List<OcrBlock> {
        if (tiles.isEmpty()) return emptyList()
        val mapped = ArrayList<OcrBlock>(tiles.sumOf { it.second.size })
        for ((window, blocks) in tiles) {
            val tileHeight = window.bottom - window.top
            val cutsTop = window.top > 0
            val cutsBottom = window.bottom < fullHeight
            for (block in blocks) {
                val clipped = (cutsTop && block.top <= 1) || (cutsBottom && block.bottom >= tileHeight - 1)
                if (clipped) continue
                mapped.add(block.copy(top = block.top + window.top, bottom = block.bottom + window.top))
            }
        }
        mapped.sortWith(compareBy({ it.top }, { it.left }))
        /* 重叠区里完整的行会在两条带里各出现一次；同一文字且竖向重叠 ≥ 半行高 ⇒ 同一行。
         * 只按文字 + 行重叠去重，不按坐标近似：两行相同的文字（例如两行 East）不会竖向重叠。 */
        val out = ArrayList<OcrBlock>(mapped.size)
        for (block in mapped) {
            val duplicate = out.any {
                it.text == block.text && OcrGeometry.sameRow(it, block, OcrTable.ROW_OVERLAP_RATIO)
            }
            if (!duplicate) out.add(block)
        }
        return out
    }
}
