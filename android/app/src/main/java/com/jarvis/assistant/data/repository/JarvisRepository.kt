package com.jarvis.assistant.data.repository

import android.os.Build
import com.jarvis.assistant.BuildConfig
import com.jarvis.assistant.core.SafeLogger
import com.jarvis.assistant.core.SecureStorage
import com.jarvis.assistant.core.SettingsStore
import com.jarvis.assistant.data.api.AgentTaskCreateRequestDto
import com.jarvis.assistant.data.api.AgentTaskDto
import com.jarvis.assistant.data.api.ApiResult
import com.jarvis.assistant.data.api.AuditEntryDto
import com.jarvis.assistant.data.api.ConfirmationDecisionRequestDto
import com.jarvis.assistant.data.api.ConfirmationRecordDto
import com.jarvis.assistant.data.api.ConversationTurnDto
import com.jarvis.assistant.data.api.DeviceContextDto
import com.jarvis.assistant.data.api.DeviceRegisterRequestDto
import com.jarvis.assistant.data.api.FactUpsertRequestDto
import com.jarvis.assistant.data.api.HealthResponseDto
import com.jarvis.assistant.data.api.JarvisApiClient
import com.jarvis.assistant.data.api.MemorySnapshotResponseDto
import com.jarvis.assistant.data.api.ReminderCreateRequestDto
import com.jarvis.assistant.data.api.StreamChatRequestDto
import com.jarvis.assistant.data.api.StreamChunk
import com.jarvis.assistant.data.api.TimerCreateRequestDto
import com.jarvis.assistant.data.api.ToolMetadataDto
import com.jarvis.assistant.data.api.ToolResultReportRequestDto
import com.jarvis.assistant.data.cache.CachedMessage
import com.jarvis.assistant.data.cache.LocalCacheSnapshot
import com.jarvis.assistant.data.cache.LocalMemoryCache
import com.jarvis.assistant.device.AndroidIntentController
import com.jarvis.assistant.device.CapabilityRegistry
import com.jarvis.assistant.device.DeviceInfoProvider
import com.jarvis.assistant.permissions.PermissionManager
import kotlinx.coroutines.flow.Flow
import java.time.Instant
import java.util.UUID

class JarvisRepository(
    val api: JarvisApiClient,
    val cache: LocalMemoryCache,
    val secureStorage: SecureStorage,
    val settingsStore: SettingsStore,
    private val permissionManager: PermissionManager,
    private val intentController: AndroidIntentController,
    private val deviceInfoProvider: DeviceInfoProvider,
) {
    fun deviceId(): String = secureStorage.getOrCreateDeviceId()

    fun currentDeviceContext(): DeviceContextDto {
        val telemetry = deviceInfoProvider.readTelemetry()
        return DeviceContextDto(
            deviceId = deviceId(),
            platform = "android",
            appVersion = BuildConfig.VERSION_NAME,
            foregroundApp = telemetry.foregroundApp.ifBlank { null },
            batteryLevel = telemetry.batteryLevel.takeIf { it >= 0 },
            networkType = telemetry.networkType,
        )
    }

    suspend fun checkHealth(): ApiResult<HealthResponseDto> = api.getHealth()

    suspend fun registerDevice(): ApiResult<String> {
        val perms = permissionManager.getBackendPermissionMap()
        val hasAccessibility = permissionManager.isAccessibilityEnabled()
        val hasContacts = permissionManager.isContactsGranted()
        val caps = CapabilityRegistry.backendCapabilityIds(hasAccessibility, hasContacts)
        val apps = runCatching { intentController.listLaunchableApps(80) }.getOrDefault(emptyList())

        val req = DeviceRegisterRequestDto(
            deviceId = deviceId(),
            deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
            platform = "android",
            osVersion = "Android ${Build.VERSION.RELEASE}",
            appVersion = BuildConfig.VERSION_NAME,
            capabilities = caps,
            permissions = perms,
            installedApps = apps,
        )
        return when (val res = api.registerDevice(req)) {
            is ApiResult.Success -> {
                SafeLogger.info("Repository", "Device registered: ${res.data.device.deviceId}")
                ApiResult.Success(res.data.device.deviceId)
            }
            is ApiResult.Error -> res
        }
    }

    suspend fun syncPermissions(): ApiResult<Unit> {
        val perms = permissionManager.getBackendPermissionMap()
        return when (val res = api.updateDevicePermissions(deviceId(), perms)) {
            is ApiResult.Success -> ApiResult.Success(Unit)
            is ApiResult.Error -> res
        }
    }

    suspend fun createAgentTask(
        message: String,
        history: List<ConversationTurnDto>,
        idempotencyKey: String = "task-${UUID.randomUUID().toString().take(16)}",
    ): ApiResult<AgentTaskDto> {
        val cfg = settingsStore.settings.value
        val req = AgentTaskCreateRequestDto(
            message = message,
            conversationId = cfg.conversationId,
            locale = cfg.inputLocale,
            confidenceThreshold = cfg.confidenceThreshold,
            history = history.takeLast(12),
            deviceContext = currentDeviceContext(),
            autoExecuteSafeTools = true,
            idempotencyKey = idempotencyKey,
        )
        return when (val res = api.createAgentTask(req, idempotencyKey)) {
            is ApiResult.Success -> ApiResult.Success(res.data.task)
            is ApiResult.Error -> res
        }
    }

    fun streamChat(message: String, history: List<ConversationTurnDto>): Flow<StreamChunk> {
        val cfg = settingsStore.settings.value
        return api.streamChat(
            StreamChatRequestDto(
                message = message,
                locale = cfg.inputLocale,
                history = history.takeLast(12),
                stream = true,
            )
        )
    }

    suspend fun respondConfirmation(
        confirmationId: String,
        approved: Boolean,
        reason: String? = null,
    ): ApiResult<AgentTaskDto> {
        val idem = "cfm-${UUID.randomUUID().toString().take(16)}"
        return when (val res = api.respondConfirmation(
            confirmationId,
            ConfirmationDecisionRequestDto(approved = approved, reason = reason, idempotencyKey = idem),
        )) {
            is ApiResult.Success -> ApiResult.Success(res.data.task)
            is ApiResult.Error -> res
        }
    }

    suspend fun reportToolResult(req: ToolResultReportRequestDto): ApiResult<AgentTaskDto> =
        when (val res = api.reportToolResult(req)) {
            is ApiResult.Success -> ApiResult.Success(res.data.task)
            is ApiResult.Error -> res
        }

    suspend fun cancelTask(taskId: String, reason: String = "Cancelled by user on Android"): ApiResult<AgentTaskDto> =
        when (val res = api.cancelTask(taskId, reason)) {
            is ApiResult.Success -> ApiResult.Success(res.data.task)
            is ApiResult.Error -> res
        }

    suspend fun listTasks(): ApiResult<List<AgentTaskDto>> =
        when (val res = api.listTasks()) {
            is ApiResult.Success -> ApiResult.Success(res.data.tasks)
            is ApiResult.Error -> res
        }

    suspend fun getTask(taskId: String): ApiResult<AgentTaskDto> =
        when (val res = api.getTask(taskId)) {
            is ApiResult.Success -> ApiResult.Success(res.data.task)
            is ApiResult.Error -> res
        }

    suspend fun listTools(): ApiResult<List<ToolMetadataDto>> =
        when (val res = api.listTools()) {
            is ApiResult.Success -> ApiResult.Success(res.data.tools)
            is ApiResult.Error -> res
        }

    suspend fun listPendingConfirmations(): ApiResult<List<ConfirmationRecordDto>> =
        when (val res = api.listPendingConfirmations()) {
            is ApiResult.Success -> ApiResult.Success(res.data.confirmations)
            is ApiResult.Error -> res
        }

    suspend fun listAudit(limit: Int = 40): ApiResult<List<AuditEntryDto>> =
        when (val res = api.getAudit(limit)) {
            is ApiResult.Success -> ApiResult.Success(res.data.entries)
            is ApiResult.Error -> res
        }

    suspend fun refreshMemory(): ApiResult<MemorySnapshotResponseDto> {
        return when (val res = api.getMemory()) {
            is ApiResult.Success -> {
                val m = res.data
                cache.update { snap ->
                    snap.copy(
                        facts = m.facts,
                        preferences = m.preferences,
                        notes = m.notes,
                        reminders = m.reminders,
                        timers = m.timers,
                        lastSyncedAt = Instant.now().toString(),
                    )
                }
                res
            }
            is ApiResult.Error -> res
        }
    }

    suspend fun saveFact(key: String, value: String, category: String = "fact"): ApiResult<Unit> =
        when (val res = api.upsertFact(FactUpsertRequestDto(key, value, category))) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun deleteFact(key: String): ApiResult<Unit> =
        when (val res = api.deleteFact(key)) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun addNote(text: String): ApiResult<Unit> =
        when (val res = api.createNote(text)) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun deleteNote(id: Int): ApiResult<Unit> =
        when (val res = api.deleteNote(id)) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun addReminder(text: String, whenAtIso: String, isAlarm: Boolean): ApiResult<Unit> =
        when (val res = api.createReminder(ReminderCreateRequestDto(text, whenAtIso, isAlarm))) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun deleteReminder(id: Int): ApiResult<Unit> =
        when (val res = api.deleteReminder(id)) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun addTimer(label: String, seconds: Int): ApiResult<Unit> =
        when (val res = api.createTimer(TimerCreateRequestDto(label.ifBlank { null }, seconds))) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun deleteTimer(id: Int): ApiResult<Unit> =
        when (val res = api.deleteTimer(id)) {
            is ApiResult.Success -> {
                refreshMemory()
                ApiResult.Success(Unit)
            }
            is ApiResult.Error -> res
        }

    suspend fun syncConversationHistory(): ApiResult<List<CachedMessage>> {
        val convId = settingsStore.settings.value.conversationId
        return when (val res = api.getConversationHistory(convId, limit = 50)) {
            is ApiResult.Success -> {
                val mapped = res.data.turns.map { t ->
                    CachedMessage(
                        id = "srv-${t.id}",
                        text = t.content,
                        fromUser = t.role == "user",
                        timestamp = t.createdAt.ifBlank { Instant.now().toString() },
                        meta = "SYNCED",
                    )
                }
                cache.update { it.copy(messages = mapped) }
                ApiResult.Success(mapped)
            }
            is ApiResult.Error -> res
        }
    }

    suspend fun clearConversationHistory(): ApiResult<Unit> {
        cache.clearMessages()
        val convId = settingsStore.settings.value.conversationId
        return when (val res = api.clearConversation(convId)) {
            is ApiResult.Success -> ApiResult.Success(Unit)
            is ApiResult.Error -> res
        }
    }

    fun cachedSnapshot(): LocalCacheSnapshot = cache.snapshot()
}
