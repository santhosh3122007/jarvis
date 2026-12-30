package com.jarvis.assistant.data.cache

import android.content.Context
import com.jarvis.assistant.core.SafeLogger
import com.jarvis.assistant.data.api.FactItemDto
import com.jarvis.assistant.data.api.NoteItemDto
import com.jarvis.assistant.data.api.ReminderItemDto
import com.jarvis.assistant.data.api.TimerItemDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File

@Serializable
data class CachedMessage(
    val id: String,
    val text: String,
    val fromUser: Boolean,
    val timestamp: String,
    val meta: String? = null,
    val taskId: String? = null,
)

@Serializable
data class LocalCacheSnapshot(
    val messages: List<CachedMessage> = emptyList(),
    val facts: List<FactItemDto> = emptyList(),
    val preferences: List<FactItemDto> = emptyList(),
    val notes: List<NoteItemDto> = emptyList(),
    val reminders: List<ReminderItemDto> = emptyList(),
    val timers: List<TimerItemDto> = emptyList(),
    val lastActiveTaskId: String? = null,
    val lastSyncedAt: String? = null,
)

/**
 * Atomic JSON cache stored in app-private storage (excluded from cloud backup).
 * Lets JARVIS stay usable offline without pretending remote actions succeeded.
 */
class LocalMemoryCache(context: Context) {
    private val file = File(context.applicationContext.filesDir, "jarvis_cache.json")
    private val tmpFile = File(context.applicationContext.filesDir, "jarvis_cache.json.tmp")
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    @Volatile
    private var memoryCopy: LocalCacheSnapshot = loadSync()

    private fun loadSync(): LocalCacheSnapshot = runCatching {
        if (!file.exists()) LocalCacheSnapshot()
        else json.decodeFromString<LocalCacheSnapshot>(file.readText())
    }.getOrElse { err ->
        SafeLogger.warn("LocalMemoryCache", "Failed to read cache, resetting: ${err::class.simpleName}")
        LocalCacheSnapshot()
    }

    fun snapshot(): LocalCacheSnapshot = memoryCopy

    suspend fun update(transform: (LocalCacheSnapshot) -> LocalCacheSnapshot) = withContext(Dispatchers.IO) {
        val next = transform(memoryCopy)
        memoryCopy = next
        runCatching {
            tmpFile.writeText(json.encodeToString(next))
            if (!tmpFile.renameTo(file)) {
                file.writeText(json.encodeToString(next))
                tmpFile.delete()
            }
        }.onFailure { err ->
            SafeLogger.error("LocalMemoryCache", "Failed to persist cache", err)
        }
    }

    suspend fun appendMessage(message: CachedMessage) {
        update { snap ->
            snap.copy(messages = (snap.messages + message).takeLast(200))
        }
    }

    suspend fun clearMessages() {
        update { snap -> snap.copy(messages = emptyList()) }
    }
}
