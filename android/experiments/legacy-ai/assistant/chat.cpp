#include "llama.h"
#include <jni.h>
#include <memory>
#include <mutex>
#include <vector>
#include <string>

// Context and mmap are scoped to a single response. A request never changes VPN rules.
extern "C" JNIEXPORT jint JNICALL
Java_uk_org_netscope_ChatNative_generate(JNIEnv *env, jobject, jstring path,
        jbyteArray prompt, jint limit, jobject sink) {
    static std::once_flag init;
    static std::mutex inference;
    std::lock_guard<std::mutex> guard(inference);
    try {
        std::call_once(init, [] { llama_backend_init(); });
        jmethodID emit = env->GetMethodID(env->GetObjectClass(sink), "emit", "([B)Z");
        if (!emit) return -1;
        auto send = [&](const char *data, int n) {
            jbyteArray bytes = env->NewByteArray(n);
            if (!bytes) return false;
            if (n) env->SetByteArrayRegion(bytes, 0, n, reinterpret_cast<const jbyte *>(data));
            bool ok = env->CallBooleanMethod(sink, emit, bytes);
            env->DeleteLocalRef(bytes);
            return !env->ExceptionCheck() && ok;
        };
        const char *file = env->GetStringUTFChars(path, nullptr);
        if (!file) return -1;
        std::string filename(file);
        env->ReleaseStringUTFChars(path, file);
        auto mp = llama_model_default_params();
        mp.n_gpu_layers = 0;
        mp.use_mmap = true;
        std::unique_ptr<llama_model, decltype(&llama_model_free)> model(
            llama_model_load_from_file(filename.c_str(), mp), llama_model_free);
        if (!model) return -1;
        const auto *vocab = llama_model_get_vocab(model.get());
        int size = env->GetArrayLength(prompt);
        std::vector<char> text(size);
        env->GetByteArrayRegion(prompt, 0, size, reinterpret_cast<jbyte *>(text.data()));
        std::vector<llama_token> tokens(2048);
        int total = llama_tokenize(vocab, text.data(), size, tokens.data(), tokens.size(), false, true);
        if (total <= 0 || total + limit > 2048) return -2;
        auto cp = llama_context_default_params();
        cp.n_ctx = 2048;
        cp.n_batch = cp.n_ubatch = 128;
        cp.n_threads = cp.n_threads_batch = 3;
        std::unique_ptr<llama_context, decltype(&llama_free)> ctx(
            llama_init_from_model(model.get(), cp), llama_free);
        if (!ctx) return -1;
        for (int pos = 0; pos < total; pos += 128) {
            if (!send(nullptr, 0)) return 0;
            if (llama_decode(ctx.get(), llama_batch_get_one(tokens.data()+pos, std::min(total-pos,128)))) return -1;
        }
        std::unique_ptr<llama_sampler, decltype(&llama_sampler_free)> sampler(
            llama_sampler_chain_init(llama_sampler_chain_default_params()), llama_sampler_free);
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_penalties(64,1.1f,0,0));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_k(20));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_top_p(.88f,1));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_temp(.4f));
        llama_sampler_chain_add(sampler.get(), llama_sampler_init_dist(42));
        for (int i = 0; i < limit; ++i) {
            auto token = llama_sampler_sample(sampler.get(), ctx.get(), -1);
            if (llama_vocab_is_eog(vocab, token)) return i;
            char part[1024];
            int n = llama_token_to_piece(vocab, token, part, sizeof(part), 0, false);
            if (n < 0) return -1;
            if (!send(part, n)) return i;
            if (llama_decode(ctx.get(), llama_batch_get_one(&token, 1))) return -1;
        }
        return limit;
    } catch (...) { return -1; }
}
