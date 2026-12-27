# MNN 3.6.2 预编译运行库（5.2 端侧本机模型）

- 来源：`alibaba/MNN` tag **3.6.2**（Apache-2.0，见同目录 `LICENSE`）。GitHub 直连被重置时改用
  `https://gitcode.com/GitHub_Trending/mn/MNN.git` 同名 tag。
- 构建：NDK **27.2.12479018** + CMake 3.22.1；选项
  `MNN_BUILD_LLM=ON, MNN_LOW_MEMORY=ON, MNN_SUPPORT_TRANSFORMER_FUSE=ON, MNN_SEP_BUILD=OFF,
  MNN_BUILD_FOR_ANDROID_COMMAND=ON`（x86_64 另加 `MNN_USE_SSE=ON`，arm64 加 `MNN_ARM82=ON`）。
- `jni/` 是本仓 JNI 包装源码（`libdilocal.so` 由它编译，Kotlin 入口
  `platform/agent/NativeLocalLlm.kt`）。重建脚本口径见本文件与 `docs/04-progress/CHANGELOG.md`。
- 2026-12-11 取消补丁 `patches/mnn-local-cancel-v1.patch`：在 MNN 3.6.2 的 `LlmContext` 加原子取消位，
  公开 `Llm::cancel()/reset_cancel()`，AR 与 speculative 解码循环在 token 边界观察；JNI 面新增
  `nativeCancel/nativeResetCancel/nativeWasCancelled`。因此本轮 `libMNN.so` 与 `libdilocal.so` 均重出。
- 读数（2026-12-03）：`nativeGenerate` 回填 4 格——首 token / prefill / decode 毫秒与产出 token 数
  （首写出时刻取自 MNN 的流式写出，与产品同一条生成路径）；运行时选项（线程数/精度/内存/
  mmap 等）由 Kotlin 侧 `LocalRuntimeOptions` 给，`nativeCreate` 原样交给 `set_config`
  （**必须在 `load()` 之前**，MNN 只在 `initRuntime()` 里读）。
- 模型不入 APK；目录 `app/src/main/assets/local-model/catalog.json`，默认 `qwen3.5-4b`（PZ261A 实测质量最优），可选 `qwen3-1.7b`（**2B `qwen3.5-2b` 已按 2026-12-25 用户决定下线**：旧版靠 768 截断掩盖其长生成不收敛，现 16K 硬停暴露）；按需下载后逐文件 sha256 校验。

## 5.3 改动与能力边界（2026-12-07 实测）

**JNI 面新增两处**（`libdilocal.so` 因此重出，`libMNN.so` 未动）：

- `nativeCreate(modelDir, optionsJson)`：选项从写死的 C++ 常量搬到 Kotlin（`LocalRuntimeOptions`），
  空串 = 不调 `set_config`，完全按模型自带 `config.json`。
- `nativeGenerateStream(handle, prompt, maxTokens, readings, sink)`：每切出一段**完整 UTF-8** 就回调
  `LocalTokenSink.onToken(String)`；返回值仍是整段（整段是权威，增量只用于展示）。

**现役 `libMNN.so` 的能力边界（2026-12-07 按字节现读 `jniLibs/arm64-v8a/libMNN.so`）**：

| 能力 | 现状 | 证据 |
|---|---|---|
| **OpenCL** | **有**（后端已编进位库，运行时 `dlopen("libOpenCL.so")`） | `grep -a -c "__kernel"` = **222**、`kernel void` = **180**、`libOpenCL.so` = 3、`clCreateProgramWithSource` 在 |
| Vulkan / QNN / NNAPI / GLES | 无 | `libvulkan.so` / `vkCreateInstance` / `libQnnHtp.so` / `QnnInterface_getProviders` / `ANeuralNetworks` 全为 0 |
| Qwen3.5 VLM | **不支持** | 加载报 `Unsupported vision processor family: qwen3_5`（构建时没开 `MNN_BUILD_LLM_OMNI`，而 Qwen3.5 默认是 VLM） |
| Qwen3.5 纯文本 | **PZ261A 真机已验证** | `llm_config.json` 的 `is_visual=false` + 模型 `config.json` 去掉 `mllm`、`enable_thinking=false`；4B 聚合 decode 13.35 tok/s、VmHWM 3.906GB |

> ⚠ 2026-12-07 记：此前本文件写过「没有 OpenCL，构建选项里没有 `MNN_OPENCL`」——那是**只看构建选项 + 用了一个本机不存在的 `strings` 命令（恒返回 0）**得出的假阴性。按字节核对后 OpenCL 一直在位库里；构建选项那一列缺 `MNN_OPENCL` 只说明当时记录不全。
> 因此 **OpenCL 不需要重编**：要用的只是 `backend_type:"opencl"`（MNN 文档口径下 `thread_num` 用 68，它不是线程数而是 buffer/tuning 档）与一台真有 `libOpenCL.so` 的设备；模拟器 `PZ261A-API36` 没有该库，本机验不了。

**重建 `libdilocal.so` 的配方**（本轮实际走过，两个 ABI 各约 1 分钟）：

```
NDK=$ANDROID_HOME/ndk/27.2.12479018
cmake -S android/prebuilt/mnn/jni -B <build> -G Ninja \
  -DCMAKE_MAKE_PROGRAM=$ANDROID_HOME/cmake/3.22.1/bin/ninja.exe \
  -DCMAKE_TOOLCHAIN_FILE=$NDK/build/cmake/android.toolchain.cmake \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-26 -DCMAKE_BUILD_TYPE=Release \
  -DMNN_ROOT=<MNN 3.6.2 源码根> -DMNN_LIB_DIR=android/app/src/main/jniLibs/arm64-v8a
```

`MNN_ROOT` 只需要源码里的 `include/` 与 `transformers/llm/engine/include/`（本轮从
`raw.githubusercontent.com` 逐文件取的头文件树就够用，不必拉整包）。

**要跑 Qwen3.5 有两条路**（都已验证前一半）：

1. 用现役库 + 文本版配置：把 `llm_config.json` 的 `is_visual` 置 `false`、模型 `config.json` 去掉
   `mllm` 块。模拟器实测可加载并生成（prefill 1.476s / decode 2.789s，对照 Qwen3-1.7B 1.21s / 2.61s，
   同一提示词、64 新词）。
2. 重建 `libMNN.so` 时加 `MNN_BUILD_LLM_OMNI=ON`（同时也就顺带解决了 VLM 路径）。

2026-12-11 已准备 Qwen3.5-2B（1025.7 MiB）与 Qwen3.5-4B（2526.0 MiB）纯文本候选目录与逐文件清单；权重放在被忽略的 `android/build/models/`，不进入 APK。PZ261A 同题同参数真机 A/B 后默认切换为 Qwen3.5-4B；1.7B 保留速度优先选项。后续修正 `table-total` 期望为 3500、默认采样改为 greedy、补强计算/忠实度提示词并接通原生取消后，4B 在 10 用例 × 3 轮上达到 **30/30**，TTFT P50 **4.773s**、聚合 decode **15.79 tok/s**、VmHWM **3.895GB**；取消探针 **61ms** 停止且同句柄可继续生成。详细读数见 `records/local-model-benchmark-2026-12-11.md`。

SHA-256（2026-12-27 起：libdilocal.so 输出改为 `newJavaString` 标准 UTF-8→UTF-16 转换——MNN 输出的
emoji 等 4 字节 UTF-8 直接交给 `NewStringUTF` 会被 CheckJNI 以 illegal continuation byte 中止；
同时把非法/截断字节替换为 U+FFFD；libMNN.so 未动）：

```
ee33bdee3ce9f19cc9be78e1113bbfb3e710390d955e2ed458bce3563c9f24a1  arm64-v8a/libMNN.so
3ba4358ebfb5a41cb1e74bdde43937d108e085d97225a82c70fc206e26a4c748  x86_64/libMNN.so
51761d547e6e07e46fe92f2e25ec28582d4593e304c0e4de7db262fc4b798be5  arm64-v8a/libdilocal.so
2656001868f722064fe1a5374f40229813508deb00fe282efe65013bcc109d00  x86_64/libdilocal.so
```

（上一版 2026-12-24 libdilocal.so 哈希：`0f911cf3…` arm64 / `45d44c20…` x86_64；已由本轮 UTF-8 修复替代。）