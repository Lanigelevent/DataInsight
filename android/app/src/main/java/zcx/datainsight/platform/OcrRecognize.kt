package zcx.datainsight.platform

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File
import java.util.concurrent.TimeUnit

/** 一次识别的产出：逐**字块**（element）的文本与像素框——重建表格要的正是这一份，不是整段文字。 */
data class Recognized(val blocks: List<OcrBlock>, val fullText: String)

/**
 * 调 ML Kit **捆绑**模型把一张图读成"带框的文本块"（D3-D-056 第 1 条）。
 *
 * 这一层故意薄到没有逻辑：解码、按行按列归位、判"未确认"全住在
 * [OcrTable] / [OcrGeometry]（纯层，JVM 里逐条正反两试）。这里只做三件事——
 * 选哪个识别器、把 `Rect` 折成四个整数、**保证 recognizer 关掉**。
 *
 * 语言这一格**交给用户选**，不猜：捆绑模型有拉丁与中文两份，对同一张图的覆盖不同；
 * "先跑两份再挑字多的那份"听起来聪明，实则是替用户决定了他那张图该按哪种读，
 * 而且把一次识别变成两次耗时。默认给中文（我们的表多数是中文），界面上明写这是**选择**
 * 而不是自动判定。
 *
 * **长截图分页（2026-11-26）**：整图交给 ML Kit 时它会把 4200px 的长截图缩放成 1 列 × 4 行；
 * 高图改走 [OcrTiling] 的条带（1600 / 重叠 200），逐条识别后把本地框回映射到全图并去重。
 * 矮图仍走 `InputImage.fromFilePath`——它负责相机照片的 EXIF 方向；长截图通常是 PNG、无 EXIF。
 *
 * 图片不进引擎、不进 zip、不进诊断包：这里产出的只有文本与坐标。
 */
object OcrRecognize {
    /** 单次识别的等待上限：捆绑模型是本地推理，正常一两秒；到点不返回就是卡住了，要说人话。 */
    private const val TimeoutSeconds = 60L

    fun recognizerFor(chinese: Boolean): TextRecognizer = if (chinese) {
        TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
    } else {
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    }

    /** 阻塞式等待放在 IO 线程上跑（`Tasks.await` 不能在主线程调用）。 */
    fun recognize(context: Context, file: File, chinese: Boolean): Recognized {
        if (!file.isFile) error("这张图已经不在本机，请重新选一次")
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        /* I-8（2026-12-29）：解码前先量像素预算——25MB 的 PNG/JPEG 可解出数亿像素位图，
         * 超限直接给可读失败，不让 BitmapFactory/ML Kit 把进程拖进 OOM。 */
        if (OcrPixelBudget.exceeded(bounds.outWidth, bounds.outHeight)) {
            error("图片尺寸过大（${bounds.outWidth}×${bounds.outHeight}，超过 ${OcrPixelBudget.MAX_DECODE_PIXELS / 1_000_000} 百万像素上限）：请先裁剪或缩小后再识别")
        }
        try {
            if (bounds.outWidth > 0 && bounds.outHeight > OcrTiling.MAX_TILE_HEIGHT) {
                return recognizeTall(file, chinese)
            }
            val image = InputImage.fromFilePath(context, Uri.fromFile(file))
            val recognizer = recognizerFor(chinese)
            try {
                val result = await(recognizer, image)
                return Recognized(blocks = blocksOf(result), fullText = result.text)
            } finally {
                runCatching { recognizer.close() }
            }
        } catch (e: OutOfMemoryError) {
            throw IllegalStateException("图片解码时内存不足：请先裁剪或缩小后再识别", e)
        }
    }

    /** 长图路径：解码一次，按 [OcrTiling] 的条带逐条识别，坐标回映射后合并。 */
    private fun recognizeTall(file: File, chinese: Boolean): Recognized {
        val full = BitmapFactory.decodeFile(file.path) ?: error("这张图解码不了：长截图分页读不到像素")
        try {
            val recognizer = recognizerFor(chinese)
            try {
                val (tiles, texts) = recognizeWindows(full, recognizer)
                return Recognized(
                    blocks = OcrTiling.merge(tiles, full.height),
                    fullText = texts.joinToString("\n"),
                )
            } finally {
                runCatching { recognizer.close() }
            }
        } finally {
            full.recycle()
        }
    }

    /** 逐条带识别：裁剪、识别、回收都在这一步；识别器由调用方持有并关闭。 */
    private fun recognizeWindows(
        full: Bitmap,
        recognizer: TextRecognizer,
    ): Pair<List<Pair<TileWindow, List<OcrBlock>>>, List<String>> {
        val windows = OcrTiling.windows(full.height)
        val tiles = ArrayList<Pair<TileWindow, List<OcrBlock>>>(windows.size)
        val texts = ArrayList<String>(windows.size)
        for (window in windows) {
            val tile = Bitmap.createBitmap(full, 0, window.top, full.width, window.bottom - window.top)
            val result = try {
                await(recognizer, InputImage.fromBitmap(tile, 0))
            } finally {
                tile.recycle()
            }
            tiles.add(window to blocksOf(result))
            texts.add(result.text)
        }
        return tiles to texts
    }

    private fun await(recognizer: TextRecognizer, image: InputImage): Text {
        try {
            return Tasks.await(recognizer.process(image), TimeoutSeconds, TimeUnit.SECONDS)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            throw IllegalStateException("识别被中断：这张图没有读完，也没有留下半份结果", e)
        }
    }

    private fun blocksOf(result: Text): List<OcrBlock> {
        val boxes = ArrayList<OcrBlock>(64)
        for (block in result.textBlocks) {
            for (line in block.lines) {
                for (element in line.elements) {
                    val box = element.boundingBox ?: continue // 没有框就没法归位：不猜坐标
                    boxes.add(
                        OcrBlock(
                            text = element.text,
                            left = box.left,
                            top = box.top,
                            right = box.right,
                            bottom = box.bottom,
                        ),
                    )
                }
            }
        }
        return boxes
    }

    /**
     * 一个框都没有 ≠ 识别失败：这句话要说清"图上没读到字"，别写成"出错了"。
     * 它是常量而不是函数（detekt 的 `FunctionOnlyReturningConstant` 在说"包一层没意义"）。
     */
    const val EMPTY_NOTE = "这张图里一个文字框都没读到：可能是纯图、分辨率太低，或表还没拍进画面"
}
