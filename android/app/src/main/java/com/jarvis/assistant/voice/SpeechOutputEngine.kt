package com.jarvis.assistant.voice

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.jarvis.assistant.core.SafeLogger
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.Locale
import java.util.UUID

data class SpeechOutputState(
    val initialized: Boolean = false,
    val isSpeaking: Boolean = false,
    val activeLocale: String = "en-IN",
    val availableLocales: List<String> = emptyList(),
    val lastError: String? = null,
)

/**
 * Native Android TextToSpeech wrapper with en-IN / en-US / ta-IN / hi-IN fallback
 * and instant stop() for conversation interruption / barge-in.
 */
class SpeechOutputEngine(
    context: Context,
    private val audioFocus: AudioFocusController,
) : TextToSpeech.OnInitListener {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = TextToSpeech(appContext, this)
    private var onCompleteCallback: (() -> Unit)? = null

    private val _state = MutableStateFlow(SpeechOutputState())
    val state: StateFlow<SpeechOutputState> = _state.asStateFlow()

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) {
            _state.value = _state.value.copy(initialized = false, lastError = "TTS initialization failed.")
            SafeLogger.error("SpeechOutput", "TTS init failed with status=$status")
            return
        }

        val engine = tts ?: return
        val supported = SpeechInputEngine.SUPPORTED_LOCALES.filter { tag ->
            val locale = Locale.forLanguageTag(tag)
            val result = engine.isLanguageAvailable(locale)
            result >= TextToSpeech.LANG_AVAILABLE
        }

        engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                _state.value = _state.value.copy(isSpeaking = true, lastError = null)
            }

            override fun onDone(utteranceId: String?) {
                audioFocus.abandonFocus()
                _state.value = _state.value.copy(isSpeaking = false)
                mainHandler.post {
                    val cb = onCompleteCallback
                    onCompleteCallback = null
                    cb?.invoke()
                }
            }

            @Deprecated("Deprecated in API 21")
            override fun onError(utteranceId: String?) {
                handleError("TTS playback error.")
            }

            override fun onError(utteranceId: String?, errorCode: Int) {
                handleError("TTS playback error ($errorCode).")
            }

            private fun handleError(message: String) {
                audioFocus.abandonFocus()
                _state.value = _state.value.copy(isSpeaking = false, lastError = message)
                onCompleteCallback = null
            }
        })

        _state.value = _state.value.copy(
            initialized = true,
            availableLocales = supported,
            lastError = null,
        )
    }

    fun speak(
        text: String,
        localeTag: String = "en-IN",
        speechRate: Float = 1.0f,
        pitch: Float = 1.0f,
        onComplete: (() -> Unit)? = null,
    ) {
        val clean = text.trim()
        if (clean.isEmpty()) {
            onComplete?.invoke()
            return
        }
        val engine = tts
        if (engine == null || !_state.value.initialized) {
            _state.value = _state.value.copy(lastError = "TTS engine not ready yet.")
            onComplete?.invoke()
            return
        }

        val resolvedLocale = chooseBestLocale(engine, localeTag)
        engine.language = resolvedLocale
        engine.setSpeechRate(speechRate.coerceIn(0.6f, 1.8f))
        engine.setPitch(pitch.coerceIn(0.6f, 1.6f))
        audioFocus.requestSpeechFocus(forListening = false)
        onCompleteCallback = onComplete

        val utteranceId = "jarvis-${UUID.randomUUID().toString().take(8)}"
        val result = engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        if (result == TextToSpeech.ERROR) {
            audioFocus.abandonFocus()
            _state.value = _state.value.copy(isSpeaking = false, lastError = "Failed to queue TTS speech.")
            onCompleteCallback = null
            onComplete?.invoke()
        } else {
            _state.value = _state.value.copy(activeLocale = resolvedLocale.toLanguageTag(), isSpeaking = true)
        }
    }

    fun stop() {
        onCompleteCallback = null
        runCatching { tts?.stop() }
        audioFocus.abandonFocus()
        _state.value = _state.value.copy(isSpeaking = false)
    }

    fun release() {
        stop()
        runCatching { tts?.shutdown() }
        tts = null
    }

    private fun chooseBestLocale(engine: TextToSpeech, preferredTag: String): Locale {
        val candidates = listOf(preferredTag, "en-IN", "en-US", "en")
        for (tag in candidates) {
            val locale = Locale.forLanguageTag(tag)
            if (engine.isLanguageAvailable(locale) >= TextToSpeech.LANG_AVAILABLE) {
                return locale
            }
        }
        return Locale.getDefault()
    }
}
