package com.jarvis.assistant.core

import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.Instant

data class SafeLogEntry(
    val timestamp: String,
    val level: String,
    val tag: String,
    val message: String,
)

/**
 * Redacts tokens, API keys, phone numbers, and message bodies from local logs.
 * Keeps a bounded in-memory ring buffer for the Diagnostics screen.
 */
object SafeLogger {
    private const val MAX_ENTRIES = 120
    private val secretPatterns = listOf(
        Regex("(?i)(bearer\\s+)[A-Za-z0-9._\\-]{6,}"),
        Regex("(?i)(token|api[_-]?key|authorization|secret|password)([\"'\\s:=]+)[A-Za-z0-9._\\-]{6,}"),
        Regex("\\b\\+?\\d{10,15}\\b"),
    )

    private val _entries = MutableStateFlow<List<SafeLogEntry>>(emptyList())
    val entries: StateFlow<List<SafeLogEntry>> = _entries.asStateFlow()

    fun redact(raw: String): String {
        var out = raw
        out = secretPatterns[0].replace(out) { "${it.groupValues[1]}[REDACTED]" }
        out = secretPatterns[1].replace(out) { "${it.groupValues[1]}${it.groupValues[2]}[REDACTED]" }
        out = secretPatterns[2].replace(out, "[PHONE_REDACTED]")
        return out.take(400)
    }

    fun info(tag: String, message: String) = record("INFO", tag, message)
    fun warn(tag: String, message: String) = record("WARN", tag, message)
    fun error(tag: String, message: String, throwable: Throwable? = null) {
        val suffix = throwable?.let { " (${it::class.simpleName}: ${it.message ?: "error"})" } ?: ""
        record("ERROR", tag, message + suffix)
    }

    fun clear() {
        _entries.value = emptyList()
    }

    private fun record(level: String, tag: String, rawMessage: String) {
        val safe = redact(rawMessage)
        when (level) {
            "WARN" -> Log.w("JARVIS/$tag", safe)
            "ERROR" -> Log.e("JARVIS/$tag", safe)
            else -> Log.i("JARVIS/$tag", safe)
        }
        val entry = SafeLogEntry(
            timestamp = Instant.now().toString(),
            level = level,
            tag = tag,
            message = safe,
        )
        val current = _entries.value
        _entries.value = (listOf(entry) + current).take(MAX_ENTRIES)
    }
}
