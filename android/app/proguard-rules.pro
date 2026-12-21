# R8 收缩规则（照搬 Plutrol proguard-rules.pro 的口径：保反射与组件边界）
-keep class zcx.datainsight.** { *; }
-keepclassmembers class * extends android.app.Service { *; }
-keepclassmembers class * extends android.app.Activity { *; }
-keepclassmembers class * extends android.app.Application { *; }
-keepclassmembers class * extends android.content.BroadcastReceiver { *; }

# R8 缺失类豁免（运行期不触达的可选依赖）
-dontwarn com.google.errorprone.annotations.CanIgnoreReturnValue
-dontwarn com.google.errorprone.annotations.CheckReturnValue
-dontwarn com.google.errorprone.annotations.Immutable
-dontwarn com.google.errorprone.annotations.RestrictedApi
-dontwarn javax.annotation.Nullable
-dontwarn javax.annotation.concurrent.GuardedBy
-dontwarn org.slf4j.Logger
-dontwarn org.slf4j.LoggerFactory

# PDFBox Android / POI Scratchpad 的可选桌面与 JP2 依赖：当前只走文字层与 OLE 文本抽取，
# 不触达 AWT 图像、OSGi 服务定位或 JP2 解码；R8 需要显式忽略这些未打包类。
-dontwarn aQute.bnd.annotation.baseline.BaselineIgnore
-dontwarn aQute.bnd.annotation.spi.ServiceConsumer
-dontwarn aQute.bnd.annotation.spi.ServiceProvider
-dontwarn com.gemalto.jp2.JP2Decoder
-dontwarn edu.umd.cs.findbugs.annotations.Nullable
-dontwarn edu.umd.cs.findbugs.annotations.SuppressFBWarnings
-dontwarn java.awt.Color
-dontwarn java.awt.Dimension
-dontwarn java.awt.Rectangle
-dontwarn java.awt.color.ColorSpace
-dontwarn java.awt.geom.AffineTransform
-dontwarn java.awt.geom.Dimension2D
-dontwarn java.awt.geom.Path2D
-dontwarn java.awt.geom.PathIterator
-dontwarn java.awt.geom.Point2D
-dontwarn java.awt.geom.Rectangle2D
-dontwarn java.awt.image.BufferedImage
-dontwarn java.awt.image.ColorModel
-dontwarn java.awt.image.ComponentColorModel
-dontwarn java.awt.image.DirectColorModel
-dontwarn java.awt.image.IndexColorModel
-dontwarn java.awt.image.PackedColorModel
-dontwarn org.osgi.framework.Bundle
-dontwarn org.osgi.framework.BundleContext
-dontwarn org.osgi.framework.FrameworkUtil
-dontwarn org.osgi.framework.ServiceReference
-dontwarn org.osgi.framework.wiring.BundleRevision

# ML Kit（2026-12-03）：AGP 9/R8 全模式下 vision-common 的解码器注册表在运行期取到 null
# （InputImage.fromFilePath → zzmj.<init> → Object.getClass() NPE）。这几族是反射/组件边界，整族保留。
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_bundled.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_common.** { *; }
