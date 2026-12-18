#include <jni.h>
#include "_cgo_export.h"

#define JNI(name) Java_uk_org_netscope_NativeStack_##name
JNIEXPORT jlong JNICALL JNI(begin)(JNIEnv *env, jobject obj, jint mtu) { return Begin(mtu); }
JNIEXPORT void JNICALL JNI(end)(JNIEnv *env, jobject obj, jlong id) { End(id); }
JNIEXPORT void JNICALL JNI(push)(JNIEnv *env, jobject obj, jlong id, jbyteArray data, jint n) {
    if(n<20 || n>1500 || n>(*env)->GetArrayLength(env,data)) return;
    jbyte packet[1500];
    (*env)->GetByteArrayRegion(env,data,0,n,packet);
    Push(id,packet,n);
}
JNIEXPORT jint JNICALL JNI(pull)(JNIEnv *env, jobject obj, jlong id, jobject data) {
    void *dst = (*env)->GetDirectBufferAddress(env, data);
    jlong capacity = (*env)->GetDirectBufferCapacity(env, data);
    if(!dst || capacity < 1280 || capacity > 65535) return -2;
    return Pull(id,dst,(int)capacity);
}
JNIEXPORT jlongArray JNICALL JNI(counters)(JNIEnv *env, jobject obj, jlong id) {
    long long values[6] = {0};
    Counters(id,values);
    jlongArray result = (*env)->NewLongArray(env,6);
    if (result) (*env)->SetLongArrayRegion(env,result,0,6,(const jlong*)values);
    return result;
}
