#include <jni.h>
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstddef>
#include <cstdlib>
#include <mutex>
#include <ostream>
#include <sstream>
#include <streambuf>
#include <string>
#include <unordered_set>
#include <vector>
#include "llm/llm.hpp"

namespace {

using SteadyClock = std::chrono::steady_clock;

/* Token 级前缀缓存（2026-12-24）：
 * - 只有 nativeCreate 时 options 里开了 kvcache_mmap 的句柄才允许走前缀缓存路径——MNN 的
 *   setPrefixCacheFile 在 kvcache_mmap=false 时不会 arm 状态机，强行两调用会喂错上下文。
 * - 这些是进程内常量表（句柄由 nativeCreate/nativeDestroy 维护），加锁只为多线程读写安全。 */
std::mutex gPrefixMutex;
std::unordered_set<long long> gPrefixHandles;

bool optionsEnablePrefixCache(const std::string& options) {
    std::string compact;
    compact.reserve(options.size());
    for (char c : options) {
        if (!std::isspace(static_cast<unsigned char>(c))) compact.push_back(c);
    }
    return compact.find("\"kvcache_mmap\":true") != std::string::npos;
}

bool prefixCacheHandle(long long handle) {
    std::lock_guard<std::mutex> lock(gPrefixMutex);
    return gPrefixHandles.count(handle) > 0;
}

/* 读数数组与 Kotlin 侧 LocalGenReadings 同序：0=首 token（-1 读不到）、1=prefill、2=decode、3=产出 token 数。 */
constexpr int kReadingCount = 4;

long long elapsedUs(SteadyClock::time_point start) {
    return std::chrono::duration_cast<std::chrono::microseconds>(SteadyClock::now() - start).count();
}

/* 返回 s 里最长的「完整 UTF-8 序列」前缀长度；末尾被切断的多字节序列留在缓冲里等下一段。 */
size_t completeUtf8Prefix(const std::string& s) {
    size_t i = 0;
    size_t last = 0;
    while (i < s.size()) {
        const unsigned char c = static_cast<unsigned char>(s[i]);
        size_t len = 0;
        if (c < 0x80) {
            len = 1;
        } else if ((c & 0xE0) == 0xC0) {
            len = 2;
        } else if ((c & 0xF0) == 0xE0) {
            len = 3;
        } else if ((c & 0xF8) == 0xF0) {
            len = 4;
        } else {
            break;  /* 非法起始字节：不猜，停在上一个完整字符处。 */
        }
        if (i + len > s.size()) break;
        i += len;
        last = i;
    }
    return last;
}

/* 标准 UTF-8 -> Java String（UTF-16）。不能直接 NewStringUTF：
 * MNN 输出是标准 UTF-8，emoji 等补充平面字符是 4 字节，而 JNI Modified UTF-8 不接受
 * 4 字节序列（CheckJNI 会以 illegal continuation byte 直接 SIGABRT）；非法/截断字节
 * 统一替换为 U+FFFD，避免模型输出尾部截断时把进程带走。 */
jstring newJavaString(JNIEnv* env, const std::string& utf8) {
    if (env == nullptr) return nullptr;
    std::vector<jchar> out;
    out.reserve(utf8.size());
    size_t i = 0;
    while (i < utf8.size()) {
        const unsigned char c = static_cast<unsigned char>(utf8[i]);
        unsigned int cp = 0;
        size_t len = 0;
        if (c < 0x80) {
            cp = c;
            len = 1;
        } else if (c >= 0xC2 && c <= 0xDF) {
            len = 2;
            cp = c & 0x1F;
        } else if (c >= 0xE0 && c <= 0xEF) {
            len = 3;
            cp = c & 0x0F;
        } else if (c >= 0xF0 && c <= 0xF4) {
            len = 4;
            cp = c & 0x07;
        } else {
            out.push_back(static_cast<jchar>(0xFFFD));
            ++i;
            continue;
        }
        if (i + len > utf8.size()) {
            out.push_back(static_cast<jchar>(0xFFFD));
            break;
        }
        bool ok = true;
        for (size_t k = 1; k < len; ++k) {
            const unsigned char cc = static_cast<unsigned char>(utf8[i + k]);
            if ((cc & 0xC0) != 0x80) {
                ok = false;
                break;
            }
            cp = (cp << 6) | (cc & 0x3F);
        }
        if (ok) {
            if (len == 2 && cp < 0x80) ok = false;
            else if (len == 3 && (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF))) ok = false;
            else if (len == 4 && (cp < 0x10000 || cp > 0x10FFFF)) ok = false;
        }
        if (!ok) {
            out.push_back(static_cast<jchar>(0xFFFD));
            ++i;
            continue;
        }
        if (cp <= 0xFFFF) {
            out.push_back(static_cast<jchar>(cp));
        } else {
            cp -= 0x10000;
            out.push_back(static_cast<jchar>(0xD800 + (cp >> 10)));
            out.push_back(static_cast<jchar>(0xDC00 + (cp & 0x3FF)));
        }
        i += len;
    }
    if (out.empty()) return env->NewStringUTF("");
    return env->NewString(out.data(), static_cast<jsize>(out.size()));
}

/* MNN 每解码出一段就 << 到 ostream 并 flush。
 * 非流式调用只要整段；流式调用每切出一个完整 UTF-8 段就回调 Java 侧一次。 */
class ChunkBuffer : public std::streambuf {
public:
    ChunkBuffer(JNIEnv* env, jobject callback)
        : mEnv(env), mCallback(callback) {
        if (mEnv != nullptr && mCallback != nullptr) {
            jclass cls = mEnv->GetObjectClass(mCallback);
            if (cls != nullptr) {
                mOnToken = mEnv->GetMethodID(cls, "onToken", "(Ljava/lang/String;)V");
                mEnv->DeleteLocalRef(cls);
            }
        }
    }

    std::string takeAll() const { return mData; }

    long long firstWriteUs() const { return mFirstWriteUs; }

    /* 生成结束：把不足一个 UTF-8 序列的尾巴原样吐出去（正常不会发生，发生也不吞字）。 */
    void flushPending() {
        if (!mPending.empty()) {
            emit(mPending);
            mPending.clear();
        }
    }

protected:
    std::streamsize xsputn(const char* s, std::streamsize n) override {
        if (n > 0) {
            if (mFirstWriteUs < 0) mFirstWriteUs = elapsedUs(mStartedAt);
            mData.append(s, static_cast<size_t>(n));
            if (mOnToken != nullptr) {
                mPending.append(s, static_cast<size_t>(n));
                emitComplete();
            }
        }
        return n;
    }

    int_type overflow(int_type ch) override {
        if (!traits_type::eq_int_type(ch, traits_type::eof())) {
            if (mFirstWriteUs < 0) mFirstWriteUs = elapsedUs(mStartedAt);
            const char c = traits_type::to_char_type(ch);
            mData.push_back(c);
            if (mOnToken != nullptr) {
                mPending.push_back(c);
                emitComplete();
            }
        }
        return ch;
    }

    int sync() override { return 0; }

private:
    void emitComplete() {
        const size_t cut = completeUtf8Prefix(mPending);
        if (cut == 0) return;
        emit(mPending.substr(0, cut));
        mPending.erase(0, cut);
    }

    void emit(const std::string& text) {
        if (text.empty() || mEnv == nullptr || mCallback == nullptr || mOnToken == nullptr) return;
        jstring chunk = newJavaString(mEnv, text);
        if (chunk != nullptr) {
            mEnv->CallVoidMethod(mCallback, mOnToken, chunk);
            mEnv->DeleteLocalRef(chunk);
        }
    }

    JNIEnv* mEnv;
    jobject mCallback;
    jmethodID mOnToken = nullptr;
    std::string mData;
    std::string mPending;
    SteadyClock::time_point mStartedAt = SteadyClock::now();
    long long mFirstWriteUs = -1;
};

void writeReadings(JNIEnv* env, jlongArray readings, const jlong (&values)[kReadingCount]) {
    if (readings != nullptr && env->GetArrayLength(readings) >= kReadingCount) {
        env->SetLongArrayRegion(readings, 0, kReadingCount, values);
    }
}

std::string readString(JNIEnv* env, jstring value) {
    if (value == nullptr) return "";
    const char* raw = env->GetStringUTFChars(value, nullptr);
    std::string text = raw ? raw : "";
    if (raw) env->ReleaseStringUTFChars(value, raw);
    return text;
}

}  // namespace

/* optionsJson 由 Kotlin 侧给（use_mmap / reuse_kv / prompt_cache / dynamic_option / thread_num / async …）。
 * 空串 = 不调 set_config，完全按模型自带 config.json 走。必须在 load() 之前调，否则不生效。 */
extern "C" JNIEXPORT jlong JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeCreate(
    JNIEnv* env, jobject, jstring modelDir, jstring optionsJson) {
    const std::string base = readString(env, modelDir);
    if (base.empty()) return 0;
    const std::string options = readString(env, optionsJson);
    auto* llm = MNN::Transformer::Llm::createLLM(base + "/config.json");
    if (llm == nullptr) return 0;
    if (!options.empty() && !llm->set_config(options)) {
        /* 配置形状不对就当场失败，不带着半套配置跑（那会读起来像"改了没效果"） */
        delete llm;
        return 0;
    }
    if (!llm->load()) {
        delete llm;
        return 0;
    }
    const long long handle = reinterpret_cast<jlong>(llm);
    if (optionsEnablePrefixCache(options)) {
        std::lock_guard<std::mutex> lock(gPrefixMutex);
        gPrefixHandles.insert(handle);
    }
    return handle;
}

extern "C" JNIEXPORT jstring JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeGenerate(
    JNIEnv* env, jobject, jlong handle, jstring prompt, jint maxTokens, jlongArray readings) {
    jlong out[kReadingCount] = {-1, -1, -1, 0};
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm == nullptr) {
        writeReadings(env, readings, out);
        return newJavaString(env, "");
    }
    const std::string text = readString(env, prompt);
    ChunkBuffer buffer(env, nullptr);
    std::ostream os(&buffer);
    llm->response(text, &os, nullptr, static_cast<int>(maxTokens));
    buffer.flushPending();
    const auto* context = llm->getContext();
    if (buffer.firstWriteUs() >= 0) out[0] = buffer.firstWriteUs() / 1000;
    if (context != nullptr) {
        out[1] = context->prefill_us / 1000;
        out[2] = context->decode_us / 1000;
        out[3] = static_cast<jlong>(context->output_tokens.size());
    }
    writeReadings(env, readings, out);
    return newJavaString(env, buffer.takeAll());
}

/* 流式：每切出一段完整 UTF-8 就回调 tokenCallback.onToken(String)；
 * 返回值仍是整段（调用方以整段为权威，增量只用于展示——与 core 的 ChatResult 口径一致）。 */
extern "C" JNIEXPORT jstring JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeGenerateStream(
    JNIEnv* env, jobject, jlong handle, jstring prompt, jint maxTokens, jlongArray readings,
    jobject tokenCallback) {
    jlong out[kReadingCount] = {-1, -1, -1, 0};
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm == nullptr) {
        writeReadings(env, readings, out);
        return newJavaString(env, "");
    }
    const std::string text = readString(env, prompt);
    ChunkBuffer buffer(env, tokenCallback);
    std::ostream os(&buffer);
    llm->response(text, &os, nullptr, static_cast<int>(maxTokens));
    buffer.flushPending();
    const auto* context = llm->getContext();
    if (buffer.firstWriteUs() >= 0) out[0] = buffer.firstWriteUs() / 1000;
    if (context != nullptr) {
        out[1] = context->prefill_us / 1000;
        out[2] = context->decode_us / 1000;
        out[3] = static_cast<jlong>(context->output_tokens.size());
    }
    writeReadings(env, readings, out);
    return newJavaString(env, buffer.takeAll());
}

extern "C" JNIEXPORT void JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeCancel(JNIEnv*, jobject, jlong handle) {
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm != nullptr) llm->cancel();
}

extern "C" JNIEXPORT void JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeResetCancel(JNIEnv*, jobject, jlong handle) {
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm != nullptr) llm->reset_cancel();
}

extern "C" JNIEXPORT jboolean JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeWasCancelled(JNIEnv*, jobject, jlong handle) {
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm == nullptr) return JNI_FALSE;
    const auto* context = llm->getContext();
    return context != nullptr && context->status == MNN::Transformer::LlmStatus::USER_CANCEL ? JNI_TRUE : JNI_FALSE;
}

/* Token 级前缀缓存生成（2026-12-24）：payload = "cacheName\nprefixChars\nprompt"（cacheName 不含换行）。
 *
 * 为什么切分放在原生侧：MNN response(string) 每次都会 apply_chat_template——在 Kotlin 侧按字符切
 * prefix/suffix 再分别 response 会各包一层模板，token 序列对不上（12-23 文本级版本因此不可用）。
 * 这里整段 prompt 过一次模板、一次 tokenize，再把「前缀字符数」对齐到 token 边界（对不齐就砍到
 * 公共 token 前缀），然后驱动 MNN 的两调用状态机：
 *   - 缓存缺失：不在这里响应，落到下面的整段 response——正常生成，顺带把本次 prefill 的 KV
 *     写成该前缀缓存文件（后续同名命中只读前 k 个 token，文件比 k 长不影响）。
 *   - 缓存命中：response(prefixIds, …, 0) 走 passExecute 跳过前缀 prefill；
 *     response(suffixIds, …, maxTokens) 由 PendingRead 读回前缀 KV、只 prefill 后缀再 decode。
 * 前缀对不齐/过短/句柄未开 kvcache_mmap 时回退普通整段 response（零行为差异）。
 * 缓存名带补齐后的 token 数（<name>-<k>）：不同切分各持一份缓存，不互相污染。 */
extern "C" JNIEXPORT jstring JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeGenerateWithPrefix(
    JNIEnv* env, jobject, jlong handle, jstring payload, jint maxTokens, jlongArray readings,
    jobject tokenCallback) {
    jlong out[kReadingCount] = {-1, -1, -1, 0};
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm == nullptr) {
        writeReadings(env, readings, out);
        return newJavaString(env, "");
    }
    const std::string packed = readString(env, payload);
    std::string cacheName;
    std::string text;
    int prefixChars = 0;
    {
        const size_t cut1 = packed.find('\n');
        const size_t cut2 = (cut1 == std::string::npos) ? std::string::npos : packed.find('\n', cut1 + 1);
        if (cut2 != std::string::npos) {
            cacheName = packed.substr(0, cut1);
            prefixChars = std::atoi(packed.substr(cut1 + 1, cut2 - cut1 - 1).c_str());
            text = packed.substr(cut2 + 1);
        } else {
            text = packed; /* 形状不对（不该发生）：退化成整段生成，不吞内容 */
        }
    }
    ChunkBuffer buffer(env, tokenCallback);
    std::ostream os(&buffer);

    const bool canPrefix = prefixChars > 0 && !cacheName.empty() &&
                           prefixCacheHandle(static_cast<long long>(handle));
    if (!canPrefix) {
        llm->response(text, &os, nullptr, static_cast<int>(maxTokens));
    } else {
        const std::string templated = llm->apply_chat_template(text);
        const size_t at = templated.empty() ? std::string::npos : templated.find(text);
        const size_t cap = at == std::string::npos ? 0 : at + static_cast<size_t>(prefixChars);
        bool reused = false;
        if (at != std::string::npos && cap < templated.size()) {
            std::vector<int> tokens = llm->tokenizer_encode(templated);
            std::vector<int> head = llm->tokenizer_encode(templated.substr(0, cap));
            size_t k = std::min(head.size(), tokens.size());
            for (size_t i = 0; i < k; ++i) {
                if (head[i] != tokens[i]) {
                    k = i;
                    break;
                }
            }
            const size_t kMin = 128; /* 前缀太短没有复用价值，也别赌状态机 */
            if (k >= kMin && k < tokens.size()) {
                const std::string key = cacheName + "-" + std::to_string(k);
                if (llm->setPrefixCacheFile(key)) {
                    std::vector<int> prefixIds(tokens.begin(), tokens.begin() + static_cast<long>(k));
                    std::vector<int> suffixIds(tokens.begin() + static_cast<long>(k), tokens.end());
                    std::ostringstream skip; /* 一次响应只会被跳过（不产出正文） */
                    llm->response(prefixIds, &skip, nullptr, 0);
                    const auto* mid = llm->getContext();
                    const long long prefixPrefillUs = mid != nullptr ? mid->prefill_us : 0;
                    llm->response(suffixIds, &os, nullptr, static_cast<int>(maxTokens));
                    buffer.flushPending();
                    const auto* context = llm->getContext();
                    if (buffer.firstWriteUs() >= 0) out[0] = buffer.firstWriteUs() / 1000;
                    if (context != nullptr) {
                        out[1] = (prefixPrefillUs + context->prefill_us) / 1000;
                        out[2] = context->decode_us / 1000;
                        out[3] = static_cast<jlong>(context->output_tokens.size());
                    }
                    reused = true;
                }
                /* 缓存缺失：setPrefixCacheFile 已 arm 写路径，下面的整段 response 是 call1：
                 * 正常生成并把本次 prefill 的 KV 写成前缀缓存文件（completePrefixWrite 建 sync 标记）。 */
            }
        }
        if (!reused) {
            llm->response(text, &os, nullptr, static_cast<int>(maxTokens));
        }
    }
    buffer.flushPending();
    if (out[1] < 0) {
        /* 非复用路径（含 canPrefix==false）：读数沿用 response 后的 context。 */
        const auto* context = llm->getContext();
        if (buffer.firstWriteUs() >= 0) out[0] = buffer.firstWriteUs() / 1000;
        if (context != nullptr) {
            out[1] = context->prefill_us / 1000;
            out[2] = context->decode_us / 1000;
            out[3] = static_cast<jlong>(context->output_tokens.size());
        }
    }
    writeReadings(env, readings, out);
    return newJavaString(env, buffer.takeAll());
}

extern "C" JNIEXPORT void JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeDestroy(JNIEnv*, jobject, jlong handle) {
    {
        std::lock_guard<std::mutex> lock(gPrefixMutex);
        gPrefixHandles.erase(static_cast<long long>(handle));
    }
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    delete llm;
}