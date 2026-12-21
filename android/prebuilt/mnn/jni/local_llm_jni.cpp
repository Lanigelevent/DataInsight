#include <jni.h>
#include <chrono>
#include <cstddef>
#include <ostream>
#include <streambuf>
#include <string>
#include "llm/llm.hpp"

namespace {

using SteadyClock = std::chrono::steady_clock;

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
        jstring chunk = mEnv->NewStringUTF(text.c_str());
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
    return reinterpret_cast<jlong>(llm);
}

extern "C" JNIEXPORT jstring JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeGenerate(
    JNIEnv* env, jobject, jlong handle, jstring prompt, jint maxTokens, jlongArray readings) {
    jlong out[kReadingCount] = {-1, -1, -1, 0};
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    if (llm == nullptr) {
        writeReadings(env, readings, out);
        return env->NewStringUTF("");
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
    return env->NewStringUTF(buffer.takeAll().c_str());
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
        return env->NewStringUTF("");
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
    return env->NewStringUTF(buffer.takeAll().c_str());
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

extern "C" JNIEXPORT void JNICALL
Java_zcx_datainsight_platform_agent_NativeLocalLlm_nativeDestroy(JNIEnv*, jobject, jlong handle) {
    auto* llm = reinterpret_cast<MNN::Transformer::Llm*>(handle);
    delete llm;
}