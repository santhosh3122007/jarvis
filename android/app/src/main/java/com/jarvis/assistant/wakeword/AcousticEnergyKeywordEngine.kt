package com.jarvis.assistant.wakeword

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import com.jarvis.assistant.core.SafeLogger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlin.math.sqrt

/**
 * Local-only AudioRecord monitor scaffold.
 *
 * IMPORTANT:
 * - Never sends raw microphone audio to any cloud API.
 * - Does NOT claim neural "Hey Jarvis" keyword accuracy without a bundled KWS model
 *   (e.g., Porcupine .ppn, Vosk, or Sherpa-ONNX KWS). Instead, it runs low-power PCM
 *   energy telemetry cleanly so the foreground service lifecycle can be verified on device,
 *   and offers a clean frame hook for plugging in a real on-device keyword spotter.
 */
class LocalPcmWakeWordScaffold : WakeWordEngine {
    override val engineName: String = "LocalPcmScaffold (Bundle KWS model for Hey Jarvis)"
    override val neuralModelLoaded: Boolean = false

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private var audioRecord: AudioRecord? = null

    @Volatile
    var lastFrameRms: Double = 0.0
        private set

    @SuppressLint("MissingPermission")
    override fun start(sensitivity: Float, onDetected: () -> Unit, onError: (String) -> Unit) {
        stop()
        val sampleRate = 16_000
        val minBuf = AudioRecord.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minBuf <= 0) {
            onError("AudioRecord buffer initialization failed.")
            return
        }

        val recorder = runCatching {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                minBuf * 2,
            )
        }.getOrElse { err ->
            SafeLogger.error("WakeWord", "AudioRecord creation failed", err)
            onError("Unable to open microphone (${err::class.simpleName}).")
            return
        }

        if (recorder.state != AudioRecord.STATE_INITIALIZED) {
            recorder.release()
            onError("Microphone failed to initialize.")
            return
        }

        audioRecord = recorder
        recorder.startRecording()

        job = scope.launch {
            val buffer = ShortArray(512)
            while (isActive) {
                val read = recorder.read(buffer, 0, buffer.size)
                if (read > 0) {
                    var sum = 0.0
                    for (i in 0 until read) {
                        val s = buffer[i].toDouble()
                        sum += s * s
                    }
                    lastFrameRms = sqrt(sum / read)
                    // Hook point: feed `buffer[0 until read]` into a local KWS model
                    // (Porcupine / Sherpa-ONNX / Vosk). Do NOT trigger fake "Hey Jarvis" detections
                    // from energy alone, as that would cause constant false positives.
                } else if (read < 0) {
                    onError("Microphone read error ($read).")
                    break
                }
            }
        }
    }

    override fun stop() {
        job?.cancel()
        job = null
        audioRecord?.let { rec ->
            runCatching { rec.stop() }
            runCatching { rec.release() }
        }
        audioRecord = null
        lastFrameRms = 0.0
    }
}
