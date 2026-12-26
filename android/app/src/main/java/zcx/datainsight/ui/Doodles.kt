package zcx.datainsight.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import zcx.datainsight.R

/**
 * 空态/引导插画：Open Doodles（Pablo Stanley，CC0；来源 opendoodles.com）。
 * 仅收录 4 张并使用双层矢量（墨线层 + 强调色层），由主题色动态着色，明暗主题共用；
 * 不改变原图形态、不新增位图、不引入网络依赖。来源与许可见 docs/THIRD-PARTY.md。
 */
enum class AppDoodle(@DrawableRes val ink: Int, @DrawableRes val accent: Int) {
    ReadingSide(R.drawable.doodle_reading_side_ink, R.drawable.doodle_reading_side_accent),
    Unboxing(R.drawable.doodle_unboxing_ink, R.drawable.doodle_unboxing_accent),
    Clumsy(R.drawable.doodle_clumsy_ink, R.drawable.doodle_clumsy_accent),
    Coffee(R.drawable.doodle_coffee_ink, R.drawable.doodle_coffee_accent),
}

@Composable
fun DoodleIllustration(
    doodle: AppDoodle,
    modifier: Modifier = Modifier,
    contentDescription: String? = null,
) {
    val ink = MaterialTheme.colorScheme.onSurface
    val accent = MaterialTheme.colorScheme.primary
    Box(modifier) {
        Image(
            painter = painterResource(doodle.ink),
            contentDescription = contentDescription,
            colorFilter = ColorFilter.tint(ink),
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
        Image(
            painter = painterResource(doodle.accent),
            contentDescription = null,
            colorFilter = ColorFilter.tint(accent),
            contentScale = ContentScale.Fit,
            modifier = Modifier.fillMaxSize(),
        )
    }
}
