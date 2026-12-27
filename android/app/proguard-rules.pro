# Keep kotlinx.serialization DTOs
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.jarvis.assistant.data.api.**$$serializer { *; }
-keepclassmembers class com.jarvis.assistant.data.api.** {
    *** Companion;
}
-keep,includedescriptorclasses class com.jarvis.assistant.data.cache.**$$serializer { *; }
-keepclassmembers class com.jarvis.assistant.data.cache.** {
    *** Companion;
}
