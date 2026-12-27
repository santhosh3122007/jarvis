package com.jarvis.assistant.ui.state

import com.jarvis.assistant.core.AssistantSettings
import com.jarvis.assistant.data.api.AgentTaskDto
import com.jarvis.assistant.data.api.AuditEntryDto
import com.jarvis.assistant.data.api.FactItemDto
import com.jarvis.assistant.data.api.HealthResponseDto
import com.jarvis.assistant.data.api.NoteItemDto
import com.jarvis.assistant.data.api.ReminderItemDto
import com.jarvis.assistant.data.api.TaskStepDto
import com.jarvis.assistant.data.api.TimerItemDto
import com.jarvis.assistant.data.api.ToolMetadataDto
import com.jarvis.assistant.data.cache.CachedMessage
import com.jarvis.assistant.device.DeviceTelemetry
import com.jarvis.assistant.permissions.PermissionItemStatus

data class PendingConfirmationUi(
    val taskId: String,
    val step: TaskStepDto,
    val prompt: String,
)

data class JarvisUiState(
    val settings: AssistantSettings = AssistantSettings(),
    val tokenConfigured: Boolean = false,
    val deviceId: String = "",
    val backendOnline: Boolean = false,
    val backendHealth: HealthResponseDto? = null,
    val backendMessage: String? = null,
    val messages: List<CachedMessage> = emptyList(),
    val streamingDraft: String? = null,
    val isBusy: Boolean = false,
    val activeTask: AgentTaskDto? = null,
    val pendingConfirmation: PendingConfirmationUi? = null,
    val tasks: List<AgentTaskDto> = emptyList(),
    val tools: List<ToolMetadataDto> = emptyList(),
    val auditEntries: List<AuditEntryDto> = emptyList(),
    val facts: List<FactItemDto> = emptyList(),
    val preferences: List<FactItemDto> = emptyList(),
    val notes: List<NoteItemDto> = emptyList(),
    val reminders: List<ReminderItemDto> = emptyList(),
    val timers: List<TimerItemDto> = emptyList(),
    val permissions: List<PermissionItemStatus> = emptyList(),
    val telemetry: DeviceTelemetry? = null,
    val statusBanner: String? = null,
    val encryptedStorageReady: Boolean = true,
)
