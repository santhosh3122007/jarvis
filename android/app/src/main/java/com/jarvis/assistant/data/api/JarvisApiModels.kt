package com.jarvis.assistant.data.api

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Exact wire-format DTOs matching server/app.ts, server/agent/types.ts,
 * server/tools/types.ts, server/memory/types.ts, and server/validation/schemas.ts.
 * Do not invent fields or endpoints here.
 */

@Serializable
data class ApiErrorDto(
    val error: String? = null,
    val detail: String? = null,
    val code: String? = null,
    val requestId: String? = null,
)

@Serializable
data class ProviderStatusDto(
    val name: String,
    val configured: Boolean = false,
    val enabled: Boolean = false,
    val model: String? = null,
    val lastError: String? = null,
)

@Serializable
data class LlmUsageDto(
    val requests: Int = 0,
    val failures: Int = 0,
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
)

@Serializable
data class HealthResponseDto(
    val status: String,
    val schemaVersion: Int = 1,
    val app: String = "JARVIS",
    val llmConfigured: Boolean = false,
    val llmEnabled: Boolean = false,
    val providers: List<ProviderStatusDto> = emptyList(),
    val tokenRequired: Boolean = true,
    val modelLoaded: Boolean = false,
    val toolsCount: Int = 0,
    val llmUsage: LlmUsageDto? = null,
)

@Serializable
data class ConversationTurnDto(
    val role: String, // "user" | "assistant"
    val content: String,
)

@Serializable
data class PendingSlotDto(
    val intent: String,
    val slot: String,
)

@Serializable
data class DeviceContextDto(
    val deviceId: String? = null,
    val platform: String = "android",
    val appVersion: String? = null,
    val foregroundApp: String? = null,
    val batteryLevel: Int? = null,
    val networkType: String? = null, // "wifi" | "cellular" | "offline" | "unknown"
)

@Serializable
data class ChatRequestDto(
    val message: String,
    val confidenceThreshold: Float? = null,
    val locale: String? = null,
    val pendingSlot: PendingSlotDto? = null,
    val history: List<ConversationTurnDto>? = null,
    val conversationId: String? = null,
    val deviceContext: DeviceContextDto? = null,
)

@Serializable
data class StreamChatRequestDto(
    val message: String,
    val locale: String? = null,
    val factsJson: String? = null,
    val history: List<ConversationTurnDto>? = null,
    val provider: String? = null,
    val stream: Boolean = true,
)

@Serializable
data class VerificationOutcomeDto(
    val verified: Boolean = false,
    val detail: String = "",
)

@Serializable
data class RequiresDeviceActionDto(
    val toolName: String,
    val capability: String,
    val requiredPermissions: List<String> = emptyList(),
    val args: JsonObject = JsonObject(emptyMap()),
    val deviceReady: Boolean = false,
    val missingPermissions: List<String> = emptyList(),
    val reason: String? = null,
)

@Serializable
data class ToolResultDto(
    val ok: Boolean,
    val status: String, // "executed" | "awaiting_device" | "failed"
    val summary: String,
    val data: JsonElement? = null,
    val error: String? = null,
    val retryable: Boolean? = null,
    val verification: VerificationOutcomeDto? = null,
    val requiresDeviceAction: RequiresDeviceActionDto? = null,
)

@Serializable
data class TaskStepDto(
    val id: String,
    val index: Int = 0,
    val toolName: String,
    val args: JsonObject = JsonObject(emptyMap()),
    val reason: String = "",
    val status: String,
    val requiresConfirmation: Boolean = false,
    val confirmationId: String? = null,
    val attempts: Int = 0,
    val result: ToolResultDto? = null,
    val error: String? = null,
    val updatedAt: String = "",
)

@Serializable
data class ChatResponseDto(
    val schemaVersion: Int = 1,
    val requestId: String? = null,
    val taskId: String? = null,
    val status: String? = null,
    val reply: String,
    val action: String? = null,
    val actionData: Map<String, String>? = null,
    val source: String? = null,
    val intent: String? = null,
    val confidence: Double? = null,
    val provider: String? = null,
    val pendingSlot: PendingSlotDto? = null,
    val steps: List<TaskStepDto> = emptyList(),
)

@Serializable
data class AgentTaskDto(
    val id: String,
    val principalId: String = "",
    val conversationId: String = "",
    val deviceId: String? = null,
    val inputMessage: String = "",
    val status: String,
    val intent: String = "unknown",
    val confidence: Double? = null,
    val source: String = "fallback",
    val provider: String? = null,
    val reply: String = "",
    val steps: List<TaskStepDto> = emptyList(),
    val pendingSlot: PendingSlotDto? = null,
    val legacyAction: String? = null,
    val legacyActionData: Map<String, String>? = null,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class AgentTaskCreateRequestDto(
    val message: String,
    val conversationId: String? = null,
    val locale: String? = null,
    val confidenceThreshold: Float? = null,
    val history: List<ConversationTurnDto>? = null,
    val deviceContext: DeviceContextDto? = null,
    val autoExecuteSafeTools: Boolean = true,
    val idempotencyKey: String? = null,
)

@Serializable
data class AgentTaskResponseDto(
    val schemaVersion: Int = 1,
    val requestId: String? = null,
    val task: AgentTaskDto,
)

@Serializable
data class AgentTaskListResponseDto(
    val schemaVersion: Int = 1,
    val tasks: List<AgentTaskDto> = emptyList(),
)

@Serializable
data class TaskCancelRequestDto(
    val reason: String? = null,
)

@Serializable
data class ConfirmationRecordDto(
    val id: String,
    val taskId: String,
    val stepId: String,
    val principalId: String = "",
    val toolName: String,
    val args: JsonObject = JsonObject(emptyMap()),
    val prompt: String,
    val status: String,
    val expiresAt: String = "",
    val createdAt: String = "",
    val resolvedAt: String? = null,
    val reason: String? = null,
)

@Serializable
data class ConfirmationsListResponseDto(
    val schemaVersion: Int = 1,
    val confirmations: List<ConfirmationRecordDto> = emptyList(),
)

@Serializable
data class ConfirmationDecisionRequestDto(
    val approved: Boolean,
    val reason: String? = null,
    val idempotencyKey: String? = null,
)

@Serializable
data class ToolMetadataDto(
    val id: String,
    val name: String,
    val description: String,
    val target: String, // "server" | "android_contract"
    val permissionLevel: String,
    val requiresConfirmation: Boolean = false,
    val timeoutMs: Int = 5000,
    val requiredCapability: String? = null,
    val requiredAndroidPermissions: List<String> = emptyList(),
)

@Serializable
data class ToolsListResponseDto(
    val schemaVersion: Int = 1,
    val tools: List<ToolMetadataDto> = emptyList(),
)

@Serializable
data class ToolExecuteRequestDto(
    val toolName: String,
    val args: JsonObject = JsonObject(emptyMap()),
    val deviceId: String? = null,
    val taskId: String? = null,
    val confirmationId: String? = null,
    val idempotencyKey: String? = null,
)

@Serializable
data class ToolExecuteResponseDto(
    val schemaVersion: Int = 1,
    val requestId: String? = null,
    val status: String? = null,
    val toolName: String? = null,
    val result: ToolResultDto? = null,
    val confirmation: ConfirmationRecordDto? = null,
)

@Serializable
data class ToolResultReportRequestDto(
    val taskId: String,
    val stepId: String,
    val deviceId: String,
    val success: Boolean,
    val output: JsonObject? = null,
    val error: String? = null,
    val verified: Boolean? = null,
    val verificationDetail: String? = null,
)

@Serializable
data class DeviceRegisterRequestDto(
    val deviceId: String,
    val deviceName: String,
    val platform: String = "android",
    val osVersion: String,
    val appVersion: String,
    val capabilities: List<String>,
    val permissions: Map<String, String>,
    val installedApps: List<String>? = null,
)

@Serializable
data class DevicePermissionUpdateRequestDto(
    val permissions: Map<String, String>,
)

@Serializable
data class DeviceProfileDto(
    val deviceId: String,
    val deviceName: String,
    val platform: String = "android",
    val osVersion: String = "",
    val appVersion: String = "",
    val capabilities: List<String> = emptyList(),
    val permissions: Map<String, String> = emptyMap(),
    val installedApps: List<String> = emptyList(),
    val updatedAt: String = "",
)

@Serializable
data class DeviceResponseDto(
    val schemaVersion: Int = 1,
    val device: DeviceProfileDto,
)

@Serializable
data class DevicesListResponseDto(
    val schemaVersion: Int = 1,
    val devices: List<DeviceProfileDto> = emptyList(),
)

@Serializable
data class FactItemDto(
    val key: String,
    val value: String,
    val category: String = "fact",
    val source: String? = null,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class NoteItemDto(
    val id: Int,
    val text: String,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class ReminderItemDto(
    val id: Int,
    val text: String,
    val whenAt: String,
    val fired: Boolean = false,
    val isAlarm: Boolean = false,
    val createdAt: String = "",
    val updatedAt: String = "",
)

@Serializable
data class TimerItemDto(
    val id: Int,
    val label: String,
    val durationSec: Int,
    val endsAt: String,
    val pausedRemainingSec: Int? = null,
    val status: String = "running",
    val createdAt: String = "",
)

@Serializable
data class UnknownMessageDto(
    val id: Int,
    val message: String,
    val confidence: Double = 0.0,
    val createdAt: String = "",
)

@Serializable
data class MemorySnapshotResponseDto(
    val schemaVersion: Int = 1,
    val facts: List<FactItemDto> = emptyList(),
    val preferences: List<FactItemDto> = emptyList(),
    val allFacts: List<FactItemDto> = emptyList(),
    val notes: List<NoteItemDto> = emptyList(),
    val reminders: List<ReminderItemDto> = emptyList(),
    val timers: List<TimerItemDto> = emptyList(),
    val unknown: List<UnknownMessageDto> = emptyList(),
)

@Serializable
data class FactUpsertRequestDto(
    val key: String,
    val value: String,
    val category: String? = "fact",
)

@Serializable
data class NoteCreateRequestDto(val text: String)

@Serializable
data class ReminderCreateRequestDto(
    val text: String,
    val whenAt: String,
    val isAlarm: Boolean = false,
)

@Serializable
data class TimerCreateRequestDto(
    val label: String? = null,
    val seconds: Int,
)

@Serializable
data class StoredTurnDto(
    val id: Int = 0,
    val conversationId: String = "",
    val role: String,
    val content: String,
    val createdAt: String = "",
)

@Serializable
data class ConversationSummaryDto(
    val conversationId: String,
    val summary: String,
    val turnCount: Int = 0,
    val updatedAt: String = "",
)

@Serializable
data class ConversationHistoryResponseDto(
    val schemaVersion: Int = 1,
    val conversationId: String,
    val turns: List<StoredTurnDto> = emptyList(),
    val summary: ConversationSummaryDto? = null,
)

@Serializable
data class MemorySearchResponseDto(
    val schemaVersion: Int = 1,
    val facts: List<FactItemDto> = emptyList(),
    val history: List<StoredTurnDto> = emptyList(),
)

@Serializable
data class DeletedResponseDto(
    val deleted: Boolean = false,
)

@Serializable
data class DeletedTurnsResponseDto(
    val deletedTurns: Int = 0,
)

@Serializable
data class AuditEntryDto(
    val id: Int,
    val event: String,
    val principalId: String = "",
    val toolName: String? = null,
    val taskId: String? = null,
    val outcome: String = "",
    val detail: String? = null,
    val createdAt: String = "",
)

@Serializable
data class AuditListResponseDto(
    val schemaVersion: Int = 1,
    val entries: List<AuditEntryDto> = emptyList(),
)

@Serializable
data class ObservabilityMetricsResponseDto(
    val schemaVersion: Int = 1,
    val metrics: JsonElement? = null,
    val llmUsage: JsonElement? = null,
    val harnessPolicy: JsonElement? = null,
)

@Serializable
data class TraceSpanDto(
    val spanId: String,
    val traceId: String,
    val kind: String,
    val name: String,
    val taskId: String? = null,
    val durationMs: Int = 0,
    val status: String = "",
    val startedAt: String = "",
)

@Serializable
data class TracesListResponseDto(
    val schemaVersion: Int = 1,
    val traces: List<TraceSpanDto> = emptyList(),
)

@Serializable
data class SseEventPayloadDto(
    val type: String? = null,
    val text: String? = null,
    val delta: String? = null,
    val provider: String? = null,
    val model: String? = null,
    val code: String? = null,
    val message: String? = null,
    @SerialName("reply") val reply: String? = null,
)
