package com.jarvis.assistant.wakeword

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.ServiceCompat
import com.jarvis.assistant.JarvisApplication
import com.jarvis.assistant.core.SafeLogger

/**
 * Properly managed foreground service with foregroundServiceType="microphone".
 *
 * Android 14+ / 15 restrictions:
 * - Must be started while the app is visible (cannot be started from BOOT_COMPLETED or background).
 * - Requires RECORD_AUDIO permission and persistent notification.
 * - Does NOT continuously upload audio to the cloud.
 */
class WakeWordForegroundService : Service() {
    private val engine: WakeWordEngine = LocalPcmWakeWordScaffold()
    private var pausedForCapture = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as JarvisApplication
        when (intent?.action) {
            ACTION_STOP -> {
                stopWakeService()
                return START_NOT_STICKY
            }
            ACTION_PAUSE_MIC -> {
                // Release AudioRecord immediately so SpeechRecognizer never fights for mic on Nothing OS.
                if (!pausedForCapture) {
                    pausedForCapture = true
                    engine.stop()
                    WakeWordStateHolder.update { it.copy(pausedForCommand = true) }
                    SafeLogger.info("WakeWordService", "Paused local mic monitor for active voice command.")
                }
                return START_NOT_STICKY
            }
            ACTION_RESUME_MIC -> {
                if (pausedForCapture && app.container.permissionManager.isMicGranted()) {
                    pausedForCapture = false
                    val sensitivity = app.container.settingsStore.settings.value.wakeWordSensitivity
                    engine.start(
                        sensitivity = sensitivity,
                        onDetected = { WakeWordStateHolder.emitDetection() },
                        onError = { err ->
                            WakeWordStateHolder.update { it.copy(lastError = err, running = false, pausedForCommand = false) }
                            stopWakeService()
                        },
                    )
                    WakeWordStateHolder.update { it.copy(pausedForCommand = false, running = true) }
                    SafeLogger.info("WakeWordService", "Resumed local mic monitor after voice command.")
                }
                return START_NOT_STICKY
            }
            ACTION_SIMULATE_WAKE -> {
                // Explicit manual test trigger only (never automatic)
                WakeWordStateHolder.emitDetection()
                return START_STICKY
            }
        }

        if (!app.container.permissionManager.isMicGranted()) {
            SafeLogger.warn("WakeWordService", "Cannot start: RECORD_AUDIO not granted.")
            WakeWordStateHolder.update {
                it.copy(running = false, lastError = "Microphone permission not granted.")
            }
            stopSelf()
            return START_NOT_STICKY
        }

        val stopIntent = PendingIntent.getService(
            this,
            200,
            Intent(this, WakeWordForegroundService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = app.container.notificationManager.buildWakeWordNotification(
            statusText = "Local mic monitor active · No cloud audio streaming · Tap STOP to disable",
            stopActionIntent = stopIntent,
        )

        try {
            val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                0
            }
            ServiceCompat.startForeground(
                this,
                com.jarvis.assistant.notifications.JarvisNotificationManager.WAKE_WORD_NOTIFICATION_ID,
                notification,
                fgsType,
            )
        } catch (e: Exception) {
            SafeLogger.error("WakeWordService", "startForeground rejected by OS", e)
            WakeWordStateHolder.update {
                it.copy(running = false, lastError = "OS blocked microphone foreground service: ${e.message}")
            }
            stopSelf()
            return START_NOT_STICKY
        }

        val sensitivity = app.container.settingsStore.settings.value.wakeWordSensitivity
        WakeWordStateHolder.update {
            it.copy(
                running = true,
                engineName = engine.engineName,
                neuralModelLoaded = engine.neuralModelLoaded,
                cloudAudioStreaming = false,
                lastError = null,
            )
        }

        engine.start(
            sensitivity = sensitivity,
            onDetected = { WakeWordStateHolder.emitDetection() },
            onError = { err ->
                WakeWordStateHolder.update { it.copy(lastError = err, running = false) }
                stopWakeService()
            },
        )

        return START_NOT_STICKY
    }

    private fun stopWakeService() {
        engine.stop()
        WakeWordStateHolder.update { it.copy(running = false) }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        engine.stop()
        WakeWordStateHolder.update { it.copy(running = false) }
        super.onDestroy()
    }

    companion object {
        const val ACTION_START = "com.jarvis.assistant.wakeword.START"
        const val ACTION_STOP = "com.jarvis.assistant.wakeword.STOP"
        const val ACTION_PAUSE_MIC = "com.jarvis.assistant.wakeword.PAUSE_MIC"
        const val ACTION_RESUME_MIC = "com.jarvis.assistant.wakeword.RESUME_MIC"
        const val ACTION_SIMULATE_WAKE = "com.jarvis.assistant.wakeword.SIMULATE"

        fun start(context: Context) {
            val intent = Intent(context, WakeWordForegroundService::class.java).apply {
                action = ACTION_START
            }
            context.startForegroundService(intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, WakeWordForegroundService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }

        fun pauseForCommandCapture(context: Context) {
            if (!WakeWordStateHolder.status.value.running) return
            val intent = Intent(context, WakeWordForegroundService::class.java).apply {
                action = ACTION_PAUSE_MIC
            }
            runCatching { context.startService(intent) }
        }

        fun resumeAfterCommandCapture(context: Context) {
            if (!WakeWordStateHolder.status.value.running) return
            val intent = Intent(context, WakeWordForegroundService::class.java).apply {
                action = ACTION_RESUME_MIC
            }
            runCatching { context.startService(intent) }
        }
    }
}
