package com.jarvis.assistant.ui.viewmodel

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.jarvis.assistant.core.AppContainer
import com.jarvis.assistant.core.AssistantSettings
import com.jarvis.assistant.core.SafeLogger
import com.jarvis.assistant.data.api.ApiResult
import com.jarvis.assistant.data.api.ConversationTurnDto
import com.jarvis.assistant.data.cache.CachedMessage
import com.jarvis.assistant.permissions.PermissionItemStatus
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.state.PendingConfirmationUi
import com.jarvis.assistant.wakeword.WakeWordForegroundService
import com.jarvis.assistant.wakeword.WakeWordStateHolder
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.Instant
import java.util.UUID

class JarvisViewModel(
    private val container: AppContainer,
    private val appContext: Context,
) : ViewModel() {

    private val repo = container.repository
    private val bridge = container.executionBridge
    val voice = container.voiceSession
    val permissions = container.permissionManager
    val intentController = container.intentController
    val deviceInfo = container.deviceInfoProvider

    private val _uiState = MutableStateFlow(
        JarvisUiState(
            settings = container.settingsStore.settings.value,
            tokenConfigured = container.secureStorage.hasBackendToken(),
            deviceId = container.secureStorage.getOrCreateDeviceId(),
            messages = repo.cachedSnapshot().messages,
            facts = repo.cachedSnapshot().facts,
            preferences = repo.cachedSnapshot().preferences,
            notes = repo.cachedSnapshot().notes,
            reminders = repo.cachedSnapshot().reminders,
            timers = repo.cachedSnapshot().timers,
            permissions = permissions.getDisplayStatuses(),
            telemetry = deviceInfo.readTelemetry(),
            encryptedStorageReady = container.secureStorage.isEncryptedAvailable,
        )
    )
    val uiState: StateFlow<JarvisUiState> = _uiState.asStateFlow()

    val speechInputState = container.speechInput.state
    val speechOutputState = container.speechOutput.state
    val handsFreeLoop = container.voiceSession.handsFreeLoop
    val wakeWordStatus = WakeWordStateHolder.status
    val safeLogs = SafeLogger.entries

    private var activeJob: Job? = null
    private var wasOnline = container.networkMonitor.isOnline.value

    init {
        viewModelScope.launch {
            container.settingsStore.settings.collect { cfg ->
                _uiState.update { it.copy(settings = cfg) }
            }
        }
        viewModelScope.launch {
            WakeWordStateHolder.wakeEvents.collect { ts ->
                if (ts > 0L) {
                    onWakeWordDetected()
                }
            }
        }
        viewModelScope.launch {
            WakeWordStateHolder.status.collect { st ->
                if (st.resumePromptPending) {
                    WakeWordStateHolder.setResumePromptPending(false)
                    setBanner("Tap the Wake Word switch in VOICE tab to resume local listening after restart.")
                }
            }
        }
        viewModelScope.launch {
            container.networkMonitor.isOnline.collect { online ->
                if (!online && wasOnline) {
                    _uiState.update {
                        it.copy(
                            backendOnline = false,
                            statusBanner = "Network disconnected. Local cache & device info remain available.",
                        )
                    }
                } else if (online && !wasOnline) {
                    setBanner("Network restored. Reconnecting to JARVIS backend...")
                    if (_uiState.value.settings.backendBaseUrl.isNotBlank()) {
                        refreshBackendStatus()
                    }
                }
                wasOnline = online
            }
        }
        refreshLocalStatus()
        if (_uiState.value.settings.backendBaseUrl.isNotBlank()) {
            refreshBackendStatus()
        }
    }

    fun refreshLocalStatus() {
        _uiState.update {
            it.copy(
                permissions = permissions.getDisplayStatuses(),
                telemetry = deviceInfo.readTelemetry(),
                tokenConfigured = container.secureStorage.hasBackendToken(),
                deviceId = container.secureStorage.getOrCreateDeviceId(),
            )
        }
    }

    fun refreshBackendStatus() {
        viewModelScope.launch {
            when (val res = repo.checkHealth()) {
                is ApiResult.Success -> {
                    _uiState.update {
                        it.copy(
                            backendOnline = res.data.status == "ok",
                            backendHealth = res.data,
                            backendMessage = null,
                        )
                    }
                    if (container.secureStorage.hasBackendToken()) {
                        repo.registerDevice()
                        syncMemory()
                        recoverPendingSession()
                        loadDiagnostics()
                    }
                }
                is ApiResult.Error -> {
                    _uiState.update {
                        it.copy(
                            backendOnline = false,
                            backendMessage = res.message,
                        )
                    }
                }
            }
        }
    }

    fun saveBackendCredentials(baseUrl: String, token: String, userName: String) {
        container.settingsStore.update {
            it.copy(
                backendBaseUrl = baseUrl.trim().trimEnd('/'),
                userDisplayName = userName.trim().ifBlank { "Santhosh" },
            )
        }
        if (token.isNotBlank()) {
            container.secureStorage.saveBackendToken(token)
        }
        _uiState.update {
            it.copy(
                tokenConfigured = container.secureStorage.hasBackendToken(),
                statusBanner = "Connection settings saved securely.",
            )
        }
        refreshBackendStatus()
    }

    fun clearToken() {
        container.secureStorage.clearToken()
        _uiState.update { it.copy(tokenConfigured = false, statusBanner = "Device token removed.") }
    }

    fun updateSettings(transform: (AssistantSettings) -> AssistantSettings) {
        container.settingsStore.update(transform)
    }

    fun syncPermissionsToBackend() {
        refreshLocalStatus()
        viewModelScope.launch {
            when (val res = repo.syncPermissions()) {
                is ApiResult.Success -> setBanner("Permission states synced with backend.")
                is ApiResult.Error -> setBanner("Sync failed: ${res.message}")
            }
        }
    }

    fun sendMessage(rawText: String) {
        val text = rawText.trim()
        if (text.isEmpty()) return

        activeJob?.cancel()
        activeJob = viewModelScope.launch {
            appendMessage(text, fromUser = true, meta = null)
            _uiState.update { it.copy(isBusy = true, statusBanner = null) }

            val history = _uiState.value.messages
                .takeLast(12)
                .map { ConversationTurnDto(role = if (it.fromUser) "user" else "assistant", content = it.text) }

            when (val res = repo.createAgentTask(text, history)) {
                is ApiResult.Success -> {
                    val outcome = bridge.processTask(res.data)
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            activeTask = outcome.task,
                            pendingConfirmation = outcome.awaitingConfirmationStep?.let { step ->
                                PendingConfirmationUi(
                                    taskId = outcome.task?.id ?: res.data.id,
                                    step = step,
                                    prompt = outcome.spokenReply,
                                )
                            },
                        )
                    }
                    repo.cache.update { snap -> snap.copy(lastActiveTaskId = outcome.task?.id ?: res.data.id) }
                    val meta = buildString {
                        outcome.task?.source?.let { append(it.uppercase()) }
                        outcome.task?.provider?.let { append(" · ").append(it.uppercase()) }
                    }.ifBlank { "AGENT" }
                    appendMessage(outcome.spokenReply, fromUser = false, meta = meta, taskId = outcome.task?.id)
                    speakIfAllowed(outcome.spokenReply, allowFollowUp = outcome.awaitingConfirmationStep == null)
                }
                is ApiResult.Error -> {
                    _uiState.update { it.copy(isBusy = false, backendOnline = res.httpStatus != null && res.httpStatus < 500) }
                    val msg = "Backend error: ${res.message}"
                    appendMessage(msg, fromUser = false, meta = res.code)
                    speakIfAllowed(msg, allowFollowUp = false)
                }
            }
        }
    }

    fun respondConfirmation(approved: Boolean) {
        val pending = _uiState.value.pendingConfirmation ?: return
        val confirmationId = pending.step.confirmationId
        _uiState.update { it.copy(pendingConfirmation = null, isBusy = true) }

        if (confirmationId.isNullOrBlank()) {
            _uiState.update { it.copy(isBusy = false) }
            setBanner("Missing confirmation ID.")
            return
        }

        viewModelScope.launch {
            when (val res = repo.respondConfirmation(confirmationId, approved)) {
                is ApiResult.Success -> {
                    val confirmedIds = if (approved) setOf(pending.step.id) else emptySet()
                    val outcome = bridge.processTask(res.data, confirmedStepIds = confirmedIds)
                    _uiState.update {
                        it.copy(
                            isBusy = false,
                            activeTask = outcome.task,
                            pendingConfirmation = outcome.awaitingConfirmationStep?.let { step ->
                                PendingConfirmationUi(outcome.task?.id ?: res.data.id, step, outcome.spokenReply)
                            },
                        )
                    }
                    appendMessage(
                        outcome.spokenReply,
                        fromUser = false,
                        meta = if (approved) "CONFIRMED" else "CANCELLED",
                        taskId = outcome.task?.id,
                    )
                    speakIfAllowed(outcome.spokenReply, allowFollowUp = false)
                }
                is ApiResult.Error -> {
                    _uiState.update { it.copy(isBusy = false) }
                    setBanner("Confirmation failed: ${res.message}")
                }
            }
        }
    }

    fun cancelActiveTask() {
        val taskId = _uiState.value.activeTask?.id ?: return
        bridge.markCancelled(taskId)
        activeJob?.cancel()
        viewModelScope.launch {
            when (val res = repo.cancelTask(taskId)) {
                is ApiResult.Success -> {
                    _uiState.update { it.copy(isBusy = false, activeTask = res.data, pendingConfirmation = null) }
                    appendMessage("Task cancelled.", fromUser = false, meta = "CANCELLED", taskId = taskId)
                }
                is ApiResult.Error -> {
                    _uiState.update { it.copy(isBusy = false, pendingConfirmation = null) }
                    setBanner("Could not cancel task: ${res.message}")
                }
            }
        }
    }

    /**
     * Recovers in-flight task state and pending confirmation approvals after app restart
     * or reconnect so sensitive approvals are never silently dropped.
     */
    fun recoverPendingSession() {
        viewModelScope.launch {
            val savedTaskId = repo.cachedSnapshot().lastActiveTaskId
            val restoredTask = if (!savedTaskId.isNullOrBlank()) {
                (repo.getTask(savedTaskId) as? ApiResult.Success)?.data
            } else null

            val pendingList = (repo.listPendingConfirmations() as? ApiResult.Success)?.data.orEmpty()
            val pendingUi = pendingList.firstOrNull()?.let { cfm ->
                val task = restoredTask?.takeIf { it.id == cfm.taskId }
                    ?: (repo.getTask(cfm.taskId) as? ApiResult.Success)?.data
                val step = task?.steps?.firstOrNull { it.id == cfm.stepId }
                if (step != null) {
                    PendingConfirmationUi(taskId = cfm.taskId, step = step, prompt = cfm.prompt)
                } else null
            }

            if (restoredTask != null || pendingUi != null) {
                _uiState.update {
                    it.copy(
                        activeTask = restoredTask ?: it.activeTask,
                        pendingConfirmation = pendingUi ?: it.pendingConfirmation,
                        statusBanner = if (pendingUi != null) "Restored pending confirmation after restart." else it.statusBanner,
                    )
                }
            }
        }
    }

    fun startVoicePushToTalk() {
        if (!permissions.isMicGranted()) {
            setBanner("Grant Microphone permission in Permissions tab to speak.")
            return
        }
        WakeWordForegroundService.pauseForCommandCapture(appContext)
        voice.startPushToTalk(
            onTranscript = { text ->
                WakeWordForegroundService.resumeAfterCommandCapture(appContext)
                sendMessage(text)
            },
            onError = { err ->
                WakeWordForegroundService.resumeAfterCommandCapture(appContext)
                setBanner(err)
            },
        )
    }

    fun toggleHandsFreeLoop() {
        if (!permissions.isMicGranted()) {
            setBanner("Grant Microphone permission first.")
            return
        }
        if (voice.handsFreeLoop.value) {
            voice.stopAll()
            WakeWordForegroundService.resumeAfterCommandCapture(appContext)
        } else {
            WakeWordForegroundService.pauseForCommandCapture(appContext)
            voice.startHandsFreeLoop(
                onTranscript = { text -> sendMessage(text) },
                onError = { err ->
                    WakeWordForegroundService.resumeAfterCommandCapture(appContext)
                    setBanner(err)
                },
            )
        }
    }

    fun stopSpeaking() = voice.output.stop()

    fun toggleWakeWordService(enabled: Boolean) {
        if (enabled && !permissions.isMicGranted()) {
            setBanner("Microphone permission required for wake-word service.")
            return
        }
        container.settingsStore.update { it.copy(wakeWordEnabled = enabled) }
        if (enabled) {
            WakeWordForegroundService.start(appContext)
            setBanner("Foreground wake-word monitor started (local only, zero cloud audio streaming).")
        } else {
            WakeWordForegroundService.stop(appContext)
            setBanner("Wake-word monitor stopped.")
        }
    }

    fun testWakeGreeting() {
        val greeting = voice.buildWakeGreeting()
        WakeWordForegroundService.pauseForCommandCapture(appContext)
        viewModelScope.launch {
            appendMessage(greeting, fromUser = false, meta = "WAKE")
        }
        voice.triggerWakeWordGreeting(
            onFollowUpTranscript = { text ->
                WakeWordForegroundService.resumeAfterCommandCapture(appContext)
                sendMessage(text)
            },
            onError = { err ->
                WakeWordForegroundService.resumeAfterCommandCapture(appContext)
                setBanner(err)
            },
        )
    }

    private fun onWakeWordDetected() {
        testWakeGreeting()
    }

    fun syncMemory() {
        viewModelScope.launch {
            when (val res = repo.refreshMemory()) {
                is ApiResult.Success -> {
                    val m = res.data
                    _uiState.update {
                        it.copy(
                            facts = m.facts,
                            preferences = m.preferences,
                            notes = m.notes,
                            reminders = m.reminders,
                            timers = m.timers,
                        )
                    }
                }
                is ApiResult.Error -> setBanner("Memory sync: ${res.message}")
            }
        }
    }

    fun saveFact(key: String, value: String, category: String = "fact") {
        viewModelScope.launch {
            when (val res = repo.saveFact(key, value, category)) {
                is ApiResult.Success -> syncMemory()
                is ApiResult.Error -> setBanner(res.message)
            }
        }
    }

    fun deleteFact(key: String) {
        viewModelScope.launch {
            repo.deleteFact(key)
            syncMemory()
        }
    }

    fun addNote(text: String) {
        viewModelScope.launch {
            when (val res = repo.addNote(text)) {
                is ApiResult.Success -> syncMemory()
                is ApiResult.Error -> setBanner(res.message)
            }
        }
    }

    fun deleteNote(id: Int) {
        viewModelScope.launch {
            repo.deleteNote(id)
            syncMemory()
        }
    }

    fun addTimer(label: String, seconds: Int) {
        viewModelScope.launch {
            when (val res = repo.addTimer(label, seconds)) {
                is ApiResult.Success -> syncMemory()
                is ApiResult.Error -> setBanner(res.message)
            }
        }
    }

    fun deleteTimer(id: Int) {
        viewModelScope.launch {
            repo.deleteTimer(id)
            syncMemory()
        }
    }

    fun deleteReminder(id: Int) {
        viewModelScope.launch {
            repo.deleteReminder(id)
            syncMemory()
        }
    }

    fun syncHistory() {
        viewModelScope.launch {
            when (val res = repo.syncConversationHistory()) {
                is ApiResult.Success -> {
                    _uiState.update { it.copy(messages = res.data, statusBanner = "History synced.") }
                }
                is ApiResult.Error -> setBanner("History sync failed: ${res.message}")
            }
        }
    }

    fun clearHistory() {
        viewModelScope.launch {
            repo.clearConversationHistory()
            _uiState.update { it.copy(messages = emptyList(), statusBanner = "Conversation cleared.") }
        }
    }

    fun loadDiagnostics() {
        viewModelScope.launch {
            val tasks = (repo.listTasks() as? ApiResult.Success)?.data ?: _uiState.value.tasks
            val tools = (repo.listTools() as? ApiResult.Success)?.data ?: _uiState.value.tools
            val audit = (repo.listAudit(40) as? ApiResult.Success)?.data ?: _uiState.value.auditEntries
            _uiState.update {
                it.copy(
                    tasks = tasks,
                    tools = tools,
                    auditEntries = audit,
                    telemetry = deviceInfo.readTelemetry(),
                    permissions = permissions.getDisplayStatuses(),
                )
            }
        }
    }

    fun clearBanner() {
        _uiState.update { it.copy(statusBanner = null) }
    }

    private fun setBanner(msg: String) {
        _uiState.update { it.copy(statusBanner = msg) }
    }

    private suspend fun appendMessage(
        text: String,
        fromUser: Boolean,
        meta: String?,
        taskId: String? = null,
    ) {
        val msg = CachedMessage(
            id = "msg-${UUID.randomUUID().toString().take(10)}",
            text = text,
            fromUser = fromUser,
            timestamp = Instant.now().toString(),
            meta = meta,
            taskId = taskId,
        )
        repo.cache.appendMessage(msg)
        _uiState.update { it.copy(messages = (it.messages + msg).takeLast(200)) }
    }

    private fun speakIfAllowed(text: String, allowFollowUp: Boolean) {
        voice.speakReply(
            text = text,
            allowFollowUp = allowFollowUp,
            onFollowUpTranscript = { transcript -> sendMessage(transcript) },
            onError = { err -> setBanner(err) },
        )
    }

    override fun onCleared() {
        activeJob?.cancel()
        super.onCleared()
    }
}

class JarvisViewModelFactory(
    private val container: AppContainer,
    private val appContext: Context,
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T =
        JarvisViewModel(container, appContext) as T
}
