package com.jarvis.assistant.core

import android.content.Context
import com.jarvis.assistant.data.api.JarvisApiClient
import com.jarvis.assistant.data.cache.LocalMemoryCache
import com.jarvis.assistant.data.repository.JarvisRepository
import com.jarvis.assistant.device.AndroidIntentController
import com.jarvis.assistant.device.DeviceController
import com.jarvis.assistant.device.DeviceInfoProvider
import com.jarvis.assistant.execution.AgentExecutionBridge
import com.jarvis.assistant.notifications.JarvisNotificationManager
import com.jarvis.assistant.permissions.PermissionManager
import com.jarvis.assistant.voice.AudioFocusController
import com.jarvis.assistant.voice.SpeechInputEngine
import com.jarvis.assistant.voice.SpeechOutputEngine
import com.jarvis.assistant.voice.VoiceSessionManager

/**
 * Clean, lightweight manual dependency injection container (avoids KSP/Hilt build fragility).
 */
class AppContainer(context: Context) {
    private val appContext = context.applicationContext

    val settingsStore = SettingsStore(appContext)
    val secureStorage = SecureStorage(appContext)
    val permissionManager = PermissionManager(appContext)
    val notificationManager = JarvisNotificationManager(appContext)
    val networkMonitor = NetworkMonitor(appContext)
    val localCache = LocalMemoryCache(appContext)

    val intentController = AndroidIntentController(appContext, permissionManager)
    val deviceInfoProvider = DeviceInfoProvider(appContext, permissionManager)
    val deviceController = DeviceController(intentController, deviceInfoProvider, permissionManager)

    val apiClient = JarvisApiClient(
        baseUrlProvider = { settingsStore.settings.value.backendBaseUrl },
        tokenProvider = { secureStorage.getBackendToken() },
    )

    val repository = JarvisRepository(
        api = apiClient,
        cache = localCache,
        secureStorage = secureStorage,
        settingsStore = settingsStore,
        permissionManager = permissionManager,
        intentController = intentController,
        deviceInfoProvider = deviceInfoProvider,
    )

    val executionBridge = AgentExecutionBridge(
        deviceIdProvider = { secureStorage.getOrCreateDeviceId() },
        executeLocalTool = { toolName, step, confirmed ->
            deviceController.executeContractTool(toolName, step.args, confirmed)
        },
        reportResultToBackend = { req -> repository.reportToolResult(req) },
    )

    val audioFocus = AudioFocusController(appContext)
    val speechInput = SpeechInputEngine(appContext, audioFocus)
    val speechOutput = SpeechOutputEngine(appContext, audioFocus)
    val voiceSession = VoiceSessionManager(speechInput, speechOutput, settingsStore)

    init {
        notificationManager.ensureChannels()
        networkMonitor.start()
    }
}
