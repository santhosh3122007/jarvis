package com.jarvis.assistant.core

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class AssistantSettings(
    val backendBaseUrl: String = "",
    val conversationId: String = "android-main",
    val userDisplayName: String = "Santhosh",
    val inputLocale: String = "en-IN",
    val ttsLocale: String = "en-IN",
    val speechRate: Float = 1.0f,
    val pitch: Float = 1.0f,
    val speakReplies: Boolean = true,
    val followUpConversation: Boolean = true,
    val allowBargeIn: Boolean = true,
    val wakeWordEnabled: Boolean = false,
    val wakeWordSensitivity: Float = 0.65f,
    val confidenceThreshold: Float = 0.60f,
    val useStreamingChat: Boolean = true,
    val requireConfirmationForCalls: Boolean = true,
    val requireConfirmationForMessages: Boolean = true,
)

class SettingsStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val _settings = MutableStateFlow(load())
    val settings: StateFlow<AssistantSettings> = _settings.asStateFlow()

    private fun load(): AssistantSettings = AssistantSettings(
        backendBaseUrl = prefs.getString(K_URL, "").orEmpty(),
        conversationId = prefs.getString(K_CONV_ID, "android-main").orEmpty().ifBlank { "android-main" },
        userDisplayName = prefs.getString(K_USER_NAME, "Santhosh").orEmpty().ifBlank { "Santhosh" },
        inputLocale = prefs.getString(K_INPUT_LOCALE, "en-IN").orEmpty(),
        ttsLocale = prefs.getString(K_TTS_LOCALE, "en-IN").orEmpty(),
        speechRate = prefs.getFloat(K_RATE, 1.0f).coerceIn(0.6f, 1.8f),
        pitch = prefs.getFloat(K_PITCH, 1.0f).coerceIn(0.6f, 1.6f),
        speakReplies = prefs.getBoolean(K_SPEAK, true),
        followUpConversation = prefs.getBoolean(K_FOLLOW_UP, true),
        allowBargeIn = prefs.getBoolean(K_BARGE_IN, true),
        wakeWordEnabled = prefs.getBoolean(K_WAKE_WORD, false),
        wakeWordSensitivity = prefs.getFloat(K_WAKE_SENS, 0.65f).coerceIn(0.1f, 0.95f),
        confidenceThreshold = prefs.getFloat(K_CONF, 0.60f).coerceIn(0.1f, 0.99f),
        useStreamingChat = prefs.getBoolean(K_STREAM, true),
        requireConfirmationForCalls = prefs.getBoolean(K_CFM_CALLS, true),
        requireConfirmationForMessages = prefs.getBoolean(K_CFM_MSGS, true),
    )

    fun update(transform: (AssistantSettings) -> AssistantSettings) {
        val next = transform(_settings.value)
        _settings.value = next
        prefs.edit()
            .putString(K_URL, next.backendBaseUrl.trim())
            .putString(K_CONV_ID, next.conversationId.trim().ifBlank { "android-main" })
            .putString(K_USER_NAME, next.userDisplayName.trim().ifBlank { "Santhosh" })
            .putString(K_INPUT_LOCALE, next.inputLocale)
            .putString(K_TTS_LOCALE, next.ttsLocale)
            .putFloat(K_RATE, next.speechRate)
            .putFloat(K_PITCH, next.pitch)
            .putBoolean(K_SPEAK, next.speakReplies)
            .putBoolean(K_FOLLOW_UP, next.followUpConversation)
            .putBoolean(K_BARGE_IN, next.allowBargeIn)
            .putBoolean(K_WAKE_WORD, next.wakeWordEnabled)
            .putFloat(K_WAKE_SENS, next.wakeWordSensitivity)
            .putFloat(K_CONF, next.confidenceThreshold)
            .putBoolean(K_STREAM, next.useStreamingChat)
            .putBoolean(K_CFM_CALLS, next.requireConfirmationForCalls)
            .putBoolean(K_CFM_MSGS, next.requireConfirmationForMessages)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "jarvis_settings"
        private const val K_URL = "backend_base_url"
        private const val K_CONV_ID = "conversation_id"
        private const val K_USER_NAME = "user_display_name"
        private const val K_INPUT_LOCALE = "input_locale"
        private const val K_TTS_LOCALE = "tts_locale"
        private const val K_RATE = "speech_rate"
        private const val K_PITCH = "speech_pitch"
        private const val K_SPEAK = "speak_replies"
        private const val K_FOLLOW_UP = "follow_up_conversation"
        private const val K_BARGE_IN = "allow_barge_in"
        private const val K_WAKE_WORD = "wake_word_enabled"
        private const val K_WAKE_SENS = "wake_word_sensitivity"
        private const val K_CONF = "confidence_threshold"
        private const val K_STREAM = "use_streaming_chat"
        private const val K_CFM_CALLS = "cfm_calls"
        private const val K_CFM_MSGS = "cfm_msgs"
    }
}
