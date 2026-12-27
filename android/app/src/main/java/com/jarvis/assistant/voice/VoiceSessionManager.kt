package com.jarvis.assistant.voice

import com.jarvis.assistant.core.SettingsStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Coordinates natural turn-taking, follow-up listening, and barge-in interruption
 * between SpeechInputEngine and SpeechOutputEngine.
 */
class VoiceSessionManager(
    val input: SpeechInputEngine,
    val output: SpeechOutputEngine,
    private val settingsStore: SettingsStore,
) {
    private val _handsFreeLoop = MutableStateFlow(false)
    val handsFreeLoop: StateFlow<Boolean> = _handsFreeLoop.asStateFlow()

    fun buildWakeGreeting(userName: String = settingsStore.settings.value.userDisplayName): String {
        val clean = userName.trim().ifBlank { "Santhosh" }
        return "Hi $clean, what can I help you with?"
    }

    /**
     * Supports barge-in: if TTS is currently speaking, immediately stop speaking before listening.
     */
    fun startPushToTalk(
        onTranscript: (String) -> Unit,
        onError: (String) -> Unit,
    ) {
        val cfg = settingsStore.settings.value
        if (cfg.allowBargeIn && output.state.value.isSpeaking) {
            output.stop()
        }
        input.startListening(
            localeTag = cfg.inputLocale,
            onResult = onTranscript,
            onError = { msg, _ -> onError(msg) },
        )
    }

    fun startHandsFreeLoop(
        onTranscript: (String) -> Unit,
        onError: (String) -> Unit,
    ) {
        _handsFreeLoop.value = true
        startPushToTalk(onTranscript, onError)
    }

    fun stopAll() {
        _handsFreeLoop.value = false
        input.cancel()
        output.stop()
    }

    fun speakReply(
        text: String,
        allowFollowUp: Boolean = true,
        onFollowUpTranscript: ((String) -> Unit)? = null,
        onError: ((String) -> Unit)? = null,
    ) {
        val cfg = settingsStore.settings.value
        if (!cfg.speakReplies) {
            if (allowFollowUp && _handsFreeLoop.value && onFollowUpTranscript != null) {
                startPushToTalk(onFollowUpTranscript) { onError?.invoke(it) }
            }
            return
        }
        output.speak(
            text = text,
            localeTag = cfg.ttsLocale,
            speechRate = cfg.speechRate,
            pitch = cfg.pitch,
            onComplete = {
                if (allowFollowUp && cfg.followUpConversation && _handsFreeLoop.value && onFollowUpTranscript != null) {
                    startPushToTalk(onFollowUpTranscript) { onError?.invoke(it) }
                }
            },
        )
    }

    fun triggerWakeWordGreeting(
        onFollowUpTranscript: (String) -> Unit,
        onError: (String) -> Unit,
    ) {
        val greeting = buildWakeGreeting()
        speakReply(
            text = greeting,
            allowFollowUp = true,
            onFollowUpTranscript = onFollowUpTranscript,
            onError = onError,
        )
    }

    fun release() {
        stopAll()
        input.release()
        output.release()
    }
}
