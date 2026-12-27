package com.jarvis.assistant.wakeword

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class WakeWordStatus(
    val running: Boolean = false,
    val pausedForCommand: Boolean = false,
    val resumePromptPending: Boolean = false,
    val engineName: String = "OfflineKeywordGate (Model Required)",
    val neuralModelLoaded: Boolean = false,
    val cloudAudioStreaming: Boolean = false, // Always false — never stream mic continuously to cloud.
    val detectionsCount: Int = 0,
    val lastDetectionAtMs: Long? = null,
    val lastError: String? = null,
    val restrictionNote: String = "Screen-off wake-word is NOT verified on Nothing Phone until an on-device KWS model (.ppn/ONNX) is bundled and tested on hardware.",
)

/**
 * Contract for pluggable on-device wake-word engines (e.g., Picovoice Porcupine,
 * Sherpa-ONNX, Vosk, or custom TFLite micro-speech). Zero cloud audio streaming.
 */
interface WakeWordEngine {
    val engineName: String
    val neuralModelLoaded: Boolean
    fun start(sensitivity: Float, onDetected: () -> Unit, onError: (String) -> Unit)
    fun stop()
}

object WakeWordStateHolder {
    private val _status = MutableStateFlow(WakeWordStatus())
    val status: StateFlow<WakeWordStatus> = _status.asStateFlow()

    private val _wakeEvents = MutableStateFlow(0L)
    val wakeEvents: StateFlow<Long> = _wakeEvents.asStateFlow()

    fun update(transform: (WakeWordStatus) -> WakeWordStatus) {
        _status.value = transform(_status.value)
    }

    fun emitDetection(nowMs: Long = System.currentTimeMillis()) {
        _status.value = _status.value.copy(
            detectionsCount = _status.value.detectionsCount + 1,
            lastDetectionAtMs = nowMs,
        )
        _wakeEvents.value = nowMs
    }

    fun setResumePromptPending(pending: Boolean) {
        _status.value = _status.value.copy(resumePromptPending = pending)
    }

    fun matchesWakePhrase(transcript: String): Boolean {
        val normalized = transcript.lowercase()
            .replace(Regex("[^a-z\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        return normalized.contains("hey jarvis") ||
            normalized.contains("hi jarvis") ||
            normalized.contains("ok jarvis") ||
            normalized == "jarvis"
    }
}
