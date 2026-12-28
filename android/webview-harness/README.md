# WebView Probe Harness（仅测试壳，不进 DataInsight APK）

- 用途：真机系统 WebView（`com.android.webview`）CWV/CSP/可信点击探针的独立测试壳；不引用 DataInsight 主代码、不并入 app 构建产物，遵守 D3-D-032（DataInsight 客户端 APK 零 WebView）。
- 构建（离线，使用本机缓存与 Android SDK）：
  `gradle -p android/webview-harness :app:assembleDebug --no-daemon --offline`
  产物 `android/webview-harness/app/build/outputs/apk/debug/app-debug.apk`（仅台架/已登记真机测试；安装需 OEM 白名单临时放行后还原）。
- 运行：`ANDROID_ADB_SERVER_PORT=<端口> DEVICE_BROWSER_COMPONENT=zcx.di.webviewtest/.MainActivity node android/web-cwv-probe.mjs --device <serial> [--trusted-tap] [--lan]`
- 边界：壳只加载 URL、开启 JS/DOM storage/cleartext；不保存数据、不请求额外权限；测试完成后卸载并清理私有输出。
