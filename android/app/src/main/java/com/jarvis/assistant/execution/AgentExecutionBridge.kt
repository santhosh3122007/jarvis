package com.jarvis.assistant.execution

import com.jarvis.assistant.core.SafeLogger
import com.jarvis.assistant.data.api.AgentTaskDto
import com.jarvis.assistant.data.api.ApiResult
import com.jarvis.assistant.data.api.TaskStepDto
import com.jarvis.assistant.data.api.ToolResultReportRequestDto
import com.jarvis.assistant.device.LocalToolExecutionResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import java.util.concurrent.ConcurrentHashMap

data class BridgeOutcome(
    val task: AgentTaskDto?,
    val spokenReply: String,
    val awaitingConfirmationStep: TaskStepDto? = null,
    val lastDeviceResult: LocalToolExecutionResult? = null,
    val error: String? = null,
)

/**
 * Reliable execution bridge connecting backend AgentTasks to Android tool execution:
 * - Duplicate-action prevention via executedStepKeys ("taskId:stepId")
 * - Per-step timeout enforcement
 * - Explicit user confirmation gate
 * - Honest verification reporting back to POST /api/tools/results
 * - Cancellation support
 */
class AgentExecutionBridge(
    private val deviceIdProvider: () -> String,
    private val executeLocalTool: suspend (toolName: String, step: TaskStepDto, userConfirmed: Boolean) -> LocalToolExecutionResult,
    private val reportResultToBackend: suspend (ToolResultReportRequestDto) -> ApiResult<AgentTaskDto>,
    private val stepTimeoutMs: Long = 15_000L,
) {
    private val executedStepKeys = ConcurrentHashMap.newKeySet<String>()
    private val cancelledTaskIds = ConcurrentHashMap.newKeySet<String>()

    fun markCancelled(taskId: String) {
        cancelledTaskIds.add(taskId)
    }

    suspend fun processTask(
        task: AgentTaskDto,
        confirmedStepIds: Set<String> = emptySet(),
    ): BridgeOutcome {
        if (task.id in cancelledTaskIds || task.status == "cancelled") {
            return BridgeOutcome(
                task = task,
                spokenReply = task.reply.ifBlank { "Task cancelled." },
            )
        }

        val confirmStep = task.steps.firstOrNull { it.status == "awaiting_confirmation" }
        if (confirmStep != null) {
            return BridgeOutcome(
                task = task,
                spokenReply = task.reply.ifBlank { "Confirmation required for ${confirmStep.toolName}." },
                awaitingConfirmationStep = confirmStep,
            )
        }

        val deviceStep = task.steps.firstOrNull { it.status == "awaiting_device" }
            ?: return BridgeOutcome(
                task = task,
                spokenReply = task.reply.ifBlank { "Done." },
            )

        val dedupKey = "${task.id}:${deviceStep.id}"
        if (!executedStepKeys.add(dedupKey)) {
            SafeLogger.warn("ExecutionBridge", "Skipped duplicate device execution for $dedupKey")
            return BridgeOutcome(
                task = task,
                spokenReply = "That device action is already being processed.",
            )
        }

        val userConfirmed = !deviceStep.requiresConfirmation || deviceStep.id in confirmedStepIds || !deviceStep.confirmationId.isNullOrBlank()
        val localResult = try {
            withTimeout(stepTimeoutMs) {
                executeLocalTool(deviceStep.toolName, deviceStep, userConfirmed)
            }
        } catch (_: TimeoutCancellationException) {
            LocalToolExecutionResult(
                success = false,
                verified = false,
                summary = "Device action \"${deviceStep.toolName}\" timed out.",
                error = "TIMEOUT",
                verificationDetail = "Exceeded ${stepTimeoutMs}ms execution timeout.",
            )
        } catch (ce: CancellationException) {
            executedStepKeys.remove(dedupKey)
            throw ce
        } catch (e: Exception) {
            SafeLogger.error("ExecutionBridge", "Device tool ${deviceStep.toolName} crashed", e)
            LocalToolExecutionResult(
                success = false,
                verified = false,
                summary = "Device action \"${deviceStep.toolName}\" failed unexpectedly.",
                error = e::class.simpleName ?: "EXECUTION_ERROR",
                verificationDetail = e.message ?: "Unexpected exception",
            )
        }

        if (task.id in cancelledTaskIds) {
            return BridgeOutcome(
                task = task,
                spokenReply = "Task was cancelled.",
                lastDeviceResult = localResult,
            )
        }

        val reportRes = reportResultToBackend(
            ToolResultReportRequestDto(
                taskId = task.id,
                stepId = deviceStep.id,
                deviceId = deviceIdProvider(),
                success = localResult.success,
                output = localResult.output.takeIf { it.isNotEmpty() },
                error = localResult.error,
                verified = localResult.verified,
                verificationDetail = localResult.verificationDetail.ifBlank { localResult.summary },
            )
        )

        return when (reportRes) {
            is ApiResult.Success -> {
                val updatedTask = reportRes.data
                val hasRemainingPending = updatedTask.steps.any { it.status == "pending" }
                val replyText = if (hasRemainingPending && localResult.success) {
                    "${localResult.summary} Note: Next step is still queued on the server (requires backend multi-step auto-advance)."
                } else {
                    localResult.summary
                }
                BridgeOutcome(
                    task = updatedTask,
                    spokenReply = replyText,
                    lastDeviceResult = localResult,
                    awaitingConfirmationStep = updatedTask.steps.firstOrNull { it.status == "awaiting_confirmation" },
                )
            }
            is ApiResult.Error -> BridgeOutcome(
                task = task,
                spokenReply = "${localResult.summary} (Could not sync outcome to backend: ${reportRes.message})",
                lastDeviceResult = localResult,
                error = reportRes.message,
            )
        }
    }

    fun clearHistory() {
        executedStepKeys.clear()
        cancelledTaskIds.clear()
    }
}
