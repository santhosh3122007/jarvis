package com.jarvis.assistant

import com.jarvis.assistant.data.api.AgentTaskDto
import com.jarvis.assistant.data.api.ApiResult
import com.jarvis.assistant.data.api.TaskStepDto
import com.jarvis.assistant.data.api.ToolResultReportRequestDto
import com.jarvis.assistant.device.LocalToolExecutionResult
import com.jarvis.assistant.execution.AgentExecutionBridge
import kotlinx.coroutines.delay
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AgentExecutionBridgeTest {

    @Test
    fun pausesAtAwaitingConfirmationWithoutExecutingTool() = runTest {
        var executed = false
        val bridge = AgentExecutionBridge(
            deviceIdProvider = { "nothing-1" },
            executeLocalTool = { _, _, _ ->
                executed = true
                LocalToolExecutionResult(true, true, "done")
            },
            reportResultToBackend = { ApiResult.Error("ERR", "should not run") },
        )

        val task = AgentTaskDto(
            id = "task_cfm",
            status = "awaiting_confirmation",
            reply = "Confirm WhatsApp message to Amma?",
            steps = listOf(
                TaskStepDto(
                    id = "step_1",
                    toolName = "send_whatsapp_message",
                    status = "awaiting_confirmation",
                    requiresConfirmation = true,
                    confirmationId = "cfm_123",
                )
            ),
        )

        val outcome = bridge.processTask(task)
        assertEquals(false, executed)
        assertNotNull(outcome.awaitingConfirmationStep)
        assertEquals("cfm_123", outcome.awaitingConfirmationStep?.confirmationId)
    }

    @Test
    fun preventsDuplicateExecutionForSameTaskStep() = runTest {
        var count = 0
        var lastReport: ToolResultReportRequestDto? = null
        val bridge = AgentExecutionBridge(
            deviceIdProvider = { "nothing-1" },
            executeLocalTool = { _, _, _ ->
                count++
                LocalToolExecutionResult(true, true, "Opened WhatsApp")
            },
            reportResultToBackend = { req ->
                lastReport = req
                ApiResult.Success(AgentTaskDto(id = req.taskId, status = "completed", reply = "Done"))
            },
        )

        val task = AgentTaskDto(
            id = "task_dup",
            status = "awaiting_device",
            steps = listOf(TaskStepDto(id = "step_1", toolName = "open_app", status = "awaiting_device")),
        )

        bridge.processTask(task)
        bridge.processTask(task)
        assertEquals(1, count)
        assertEquals(true, lastReport?.verified)
    }

    @Test
    fun reportsTimeoutFailureWithoutCrashing() = runTest {
        var reported: ToolResultReportRequestDto? = null
        val bridge = AgentExecutionBridge(
            deviceIdProvider = { "nothing-1" },
            executeLocalTool = { _, _, _ ->
                delay(500)
                LocalToolExecutionResult(true, true, "late")
            },
            reportResultToBackend = { req ->
                reported = req
                ApiResult.Success(AgentTaskDto(id = req.taskId, status = "failed", reply = "Timed out"))
            },
            stepTimeoutMs = 50,
        )

        val task = AgentTaskDto(
            id = "task_to",
            status = "awaiting_device",
            steps = listOf(TaskStepDto(id = "step_1", toolName = "open_app", status = "awaiting_device")),
        )
        val outcome = bridge.processTask(task)
        assertEquals("TIMEOUT", reported?.error)
        assertEquals(false, reported?.success)
        assertEquals(false, reported?.verified)
        assertTrue(outcome.spokenReply.contains("timed out"))
    }

    @Test
    fun skipsCancelledTasks() = runTest {
        var ran = false
        val bridge = AgentExecutionBridge(
            deviceIdProvider = { "nothing-1" },
            executeLocalTool = { _, _, _ ->
                ran = true
                LocalToolExecutionResult(true, true, "ok")
            },
            reportResultToBackend = { ApiResult.Error("ERR", "nope") },
        )
        bridge.markCancelled("task_x")
        val outcome = bridge.processTask(
            AgentTaskDto(
                id = "task_x",
                status = "awaiting_device",
                steps = listOf(TaskStepDto(id = "step_1", toolName = "open_app", status = "awaiting_device")),
            )
        )
        assertEquals(false, ran)
        assertNull(outcome.lastDeviceResult)
    }
}
