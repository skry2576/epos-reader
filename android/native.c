#include <jni.h>
#include <stdlib.h>
#include <string.h>

extern int node_mobile_start(int argc, char **argv) __asm__("_ZN4node5StartEiPPc");

JNIEXPORT jint JNICALL Java_ru_epos_reader_RuntimeHost_startNode(
        JNIEnv *env, jclass cls, jstring script, jstring handoff, jstring home, jstring cache) {
    (void)cls;
    const char *path = (*env)->GetStringUTFChars(env, script, NULL);
    const char *state = (*env)->GetStringUTFChars(env, handoff, NULL);
    const char *dir = (*env)->GetStringUTFChars(env, home, NULL);
    const char *tmp = (*env)->GetStringUTFChars(env, cache, NULL);
    if (!path || !state || !dir || !tmp) return -1;
    setenv("HOME", dir, 1);
    setenv("TMPDIR", tmp, 1);
    setenv("NODE_NO_WARNINGS", "1", 1);

    // libuv expects argv to point into a contiguous, writable string buffer.
    const char *input[] = {"node", path, state};
    char *argv[4] = {0};
    char *buffer = calloc(1, strlen(path) + strlen(state) + 7);
    if (!buffer) return -1;
    char *cursor = buffer;
    for (int i = 0; i < 3; ++i) {
        argv[i] = cursor;
        size_t length = strlen(input[i]) + 1;
        memcpy(cursor, input[i], length);
        cursor += length;
    }
    (*env)->ReleaseStringUTFChars(env, script, path);
    (*env)->ReleaseStringUTFChars(env, handoff, state);
    (*env)->ReleaseStringUTFChars(env, home, dir);
    (*env)->ReleaseStringUTFChars(env, cache, tmp);
    int status = node_mobile_start(3, argv);
    free(buffer);
    return status;
}
