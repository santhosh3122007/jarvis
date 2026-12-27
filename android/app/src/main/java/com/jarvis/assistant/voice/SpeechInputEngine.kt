package com.jarvis.assistant.voice

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import com.jarvis.assistant.core.SafeLogger
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class SpeechRecognitionState(
    val isListening: Boolean = false,
    val partialText: String = "",
    val rmsDb: Float = 0f,
    val lastError: String? = null,
    val isAvailable: Boolean = true,
)

/**
 * Native Android SpeechRecognizer wrapper supporting English, Indian English (en-IN),
 * Tamil (ta-IN), and Hindi (hi-IN) where installed on the device.
 */
class SpeechInputEngine(
    context: Context,
    private val audioFocus: AudioFocusController,
) {
    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private var recognizer: SpeechRecognizer? = null
    private var onFinalResult: ((String) -> Unit)? = null
    private var onErrorCallback: ((String, Boolean) -> Unit)? = null

    private val _state = MutableStateFlow(
        SpeechRecognitionState(isAvailable = SpeechRecognizer.isRecognitionAvailable(appContext))
    )
    val state: StateFlow<SpeechRecognitionState> = _state.asStateFlow()

    fun startListening(
        localeTag: String,
        onResult: (String) -> Unit,
        onError: (message: String, recoverable: Boolean) -> Unit,
    ) {
        mainHandler.post {
            if (!SpeechRecognizer.isRecognitionAvailable(appContext)) {
                _state.value = _state.value.copy(
                    isAvailable = false,
                    isListening = false,
                    lastError = "Speech recognition service unavailable on this device.",
                )
                onError("Speech recognition service unavailable on this device.", false)
                return@post
            }

            destroyInternal()
            onFinalResult = onResult
            onErrorCallback = onError
            audioFocus.requestSpeechFocus(forListening = true)

            val sr = SpeechRecognizer.createSpeechRecognizer(appContext)
            recognizer = sr
            sr.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    _state.value = _state.value.copy(isListening = true, partialText = "", lastError = null)
                }

                override fun onBeginningOfSpeech() = Unit

                override fun onRmsChanged(rmsdB: Float) {
                    _state.value = _state.value.copy(rmsDb = rmsdB)
                }

                override fun onBufferReceived(buffer: ByteArray?) = Unit

                override fun onEndOfSpeech() {
                    _state.value = _state.value.copy(isListening = false)
                }

                override fun onError(error: Int) {
                    audioFocus.abandonFocus()
                    val (msg, recoverable) = mapError(error)
                    SafeLogger.warn("SpeechInput", "STT error $error: $msg")
                    _state.value = _state.value.copy(isListening = false, lastError = msg, rmsDb = 0f)
                    onErrorCallback?.invoke(msg, recoverable)
                }

                override fun onResults(results: Bundle?) {
                    audioFocus.abandonFocus()
                    val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
                    val text = matches.firstOrNull()?.trim().orEmpty()
                    _state.value = _state.value.copy(isListening = false, partialText = "", rmsDb = 0f, lastError = null)
                    if (text.isNotEmpty()) {
                        onFinalResult?.invoke(text)
                    } else {
                        onErrorCallback?.invoke("Didn't catch any speech.", true)
                    }
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull().orEmpty()
                    _state.value = _state.value.copy(partialText = text)
                }

                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, resolveRecognizerLocale(localeTag))
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, resolveRecognizerLocale(localeTag))
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, appContext.packageName)
            }

            runCatching {
                sr.startListening(intent)
            }.onFailure { err ->
                audioFocus.abandonFocus()
                SafeLogger.error("SpeechInput", "startListening failed", err)
                _state.value = _state.value.copy(isListening = false, lastError = "Failed to start microphone.")
                onError("Failed to start microphone.", false)
            }
        }
    }

    fun stopListening() {
        mainHandler.post {
            runCatching { recognizer?.stopListening() }
            audioFocus.abandonFocus()
            _state.value = _state.value.copy(isListening = false, rmsDb = 0f)
        }
    }

    fun cancel() {
        mainHandler.post {
            destroyInternal()
            audioFocus.abandonFocus()
            _state.value = _state.value.copy(isListening = false, partialText = "", rmsDb = 0f)
        }
    }

    fun release() {
        mainHandler.post {
            destroyInternal()
            audioFocus.abandonFocus()
        }
    }

    private fun destroyInternal() {
        recognizer?.let {
            runCatching { it.cancel() }
            runCatching { it.destroy() }
        }
        recognizer = null
    }

    companion object {
        val SUPPORTED_LOCALES = listOf("en-IN", "en-US", "ta-IN", "hi-IN")

        fun resolveRecognizerLocale(localeTag: String): String =
            if (localeTag in SUPPORTED_LOCALES) localeTag else "en-IN"

        fun mapError(code: Int): Pair<String, Boolean> = when (code) {
            SpeechRecognizer.ERROR_NO_MATCH -> "No speech matched. Try speaking again." to true
            SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Listening timed out." to true
            SpeechRecognizer.ERROR_AUDIO -> "Microphone audio error." to true
            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                "Speech recognition network error." to true
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                "Microphone permission is required." to false
            SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Speech engine busy. Retrying." to true
            SpeechRecognizer.ERROR_CLIENT -> "Speech recognition cancelled." to false
            else -> "Speech recognition error ($code)." to true
        }
    }
}
