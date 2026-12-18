#include <jni.h>
#if defined(__aarch64__)
#include <sys/auxv.h>
#include <asm/hwcap.h>
#endif

JNIEXPORT jboolean JNICALL
Java_uk_org_netscope_ChatNative_accelerated(JNIEnv *env, jobject self) {
#if defined(__aarch64__)
    const unsigned long required = HWCAP_ASIMDDP | HWCAP_ASIMDHP | HWCAP_FPHP;
    return (getauxval(AT_HWCAP) & required) == required;
#else
    return JNI_FALSE;
#endif
}
