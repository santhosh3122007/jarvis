package com.jarvis.assistant

import com.jarvis.assistant.accessibility.ResolvedContact
import com.jarvis.assistant.accessibility.WhatsAppAutomationController
import com.jarvis.assistant.accessibility.WhatsAppExecutionOutcome
import com.jarvis.assistant.accessibility.WhatsAppPlatformAdapter
import com.jarvis.assistant.data.api.AgentTaskCreateRequestDto
import com.jarvis.assistant.data.api.ApiResult
import com.jarvis.assistant.data.api.ConfirmationDecisionRequestDto
import com.jarvis.assistant.data.api.JarvisApiClient
import com.jarvis.assistant.data.api.ToolResultReportRequestDto
import com.jarvis.assistant.device.LocalToolExecutionResult
import com.jarvis.assistant.execution.AgentExecutionBridge
import com.jarvis.assistant.wakeword.WakeWordStateHolder
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * End-to-end client-side workflow tests using a real HTTP MockWebServer and
 * the real JarvisApiClient + AgentExecutionBridge + WhatsAppAutomationController.
 *
 * NOTE: These verify protocol, confirmation gating, recovery, and honest
 * verification logic in JVM unit tests. They do NOT substitute for physical
 * Nothing Phone hardware testing (mic, Accessibility UI tree, screen-off Doze).
 */
class EndToEndScenarioTest {
    private lateinit var server: MockWebServer
    private lateinit var api: JarvisApiClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        api = JarvisApiClient(
            baseUrlProvider = { server.url("").toString().trimEnd('/') },
            tokenProvider = { "nothing-phone-device-token" },
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun wakePhraseMatchesJarvisVariantsAndEmitsState() {
        assertTrue(WakeWordStateHolder.matchesWakePhrase("Hey Jarvis"))
        assertTrue(WakeWordStateHolder.matchesWakePhrase("Jarvis"))
        assertTrue(WakeWordStateHolder.matchesWakePhrase("ok jarvis open whatsapp"))
        assertFalse(WakeWordStateHolder.matchesWakePhrase("hey google"))

        val before = WakeWordStateHolder.status.value.detectionsCount
        WakeWordStateHolder.emitDetection(nowMs = 123456L)
        assertEquals(before + 1, WakeWordStateHolder.status.value.detectionsCount)
        assertEquals(123456L, WakeWordStateHolder.status.value.lastDetectionAtMs)
    }

    @Test
    fun multiStepOpenAppThenWhatsAppRequiresConfirmationAndVerifiesResult() = runTest {
        // 1. User asks to open WhatsApp and message Amma -> step 1 awaiting_device, step 2 pending
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody(
                    """{
                      "schemaVersion":1,
                      "task":{
                        "id":"task_wa_e2e",
                        "status":"awaiting_device",
                        "intent":"whatsapp_message",
                        "source":"rule",
                        "reply":"Open app request prepared for \"WhatsApp\".",
                        "steps":[
                          {"id":"step_1","index":0,"toolName":"open_app","args":{"app":"WhatsApp"},"status":"awaiting_device","requiresConfirmation":false},
                          {"id":"step_2","index":1,"toolName":"send_whatsapp_message","args":{"contact":"Amma","message":"Good morning"},"status":"pending","requiresConfirmation":true}
                        ]
                      }
                    }"""
                )
        )

        // 2. Device reports step 1 verified -> backend promotes step 2 to awaiting_confirmation
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{
                      "schemaVersion":1,
                      "task":{
                        "id":"task_wa_e2e",
                        "status":"awaiting_confirmation",
                        "intent":"whatsapp_message",
                        "source":"rule",
                        "reply":"Confirm WhatsApp message to Amma: \"Good morning\"?",
                        "steps":[
                          {"id":"step_1","index":0,"toolName":"open_app","args":{"app":"WhatsApp"},"status":"completed","requiresConfirmation":false},
                          {"id":"step_2","index":1,"toolName":"send_whatsapp_message","args":{"contact":"Amma","message":"Good morning"},"status":"awaiting_confirmation","requiresConfirmation":true,"confirmationId":"cfm_wa_1"}
                        ]
                      }
                    }"""
                )
        )

        // 3. User approves confirmation -> backend hands step 2 to device
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{
                      "schemaVersion":1,
                      "task":{
                        "id":"task_wa_e2e",
                        "status":"awaiting_device",
                        "intent":"whatsapp_message",
                        "source":"rule",
                        "reply":"WhatsApp message request prepared for \"Amma\".",
                        "steps":[
                          {"id":"step_1","index":0,"toolName":"open_app","args":{"app":"WhatsApp"},"status":"completed","requiresConfirmation":false},
                          {"id":"step_2","index":1,"toolName":"send_whatsapp_message","args":{"contact":"Amma","message":"Good morning"},"status":"awaiting_device","requiresConfirmation":true,"confirmationId":"cfm_wa_1"}
                        ]
                      }
                    }"""
                )
        )

        // 4. Device verifies message appeared & composer cleared -> reports completed
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{
                      "schemaVersion":1,
                      "task":{
                        "id":"task_wa_e2e",
                        "status":"completed",
                        "intent":"whatsapp_message",
                        "source":"rule",
                        "reply":"Android device completed send_whatsapp_message (verified).",
                        "steps":[
                          {"id":"step_1","index":0,"toolName":"open_app","status":"completed"},
                          {"id":"step_2","index":1,"toolName":"send_whatsapp_message","status":"completed"}
                        ]
                      }
                    }"""
                )
        )

        val waAdapter = object : WhatsAppPlatformAdapter {
            var clicked = false
            override fun isWhatsAppInstalled() = true
            override fun isAccessibilityConnected() = true
            override fun openChatWithDraft(phoneDigits: String, message: String) = true
            override fun isWhatsAppForeground() = true
            override fun readComposerText() = if (clicked) "" else "Good morning"
            override fun writeComposerText(message: String) = true
            override fun clickSendButton(): Boolean {
                clicked = true
                return true
            }
            override fun isMessageVisibleInChat(message: String) = clicked
        }
        val waController = WhatsAppAutomationController(waAdapter)
        val reportedResults = mutableListOf<ToolResultReportRequestDto>()

        val bridge = AgentExecutionBridge(
            deviceIdProvider = { "nothing-phone" },
            executeLocalTool = { toolName, step, confirmed ->
                when (toolName) {
                    "open_app" -> LocalToolExecutionResult(
                        success = true,
                        verified = true,
                        summary = "Launched WhatsApp.",
                        verificationDetail = "Package launch intent accepted.",
                    )
                    "send_whatsapp_message" -> {
                        val draft = waController.prepareDraft("Amma", "Good morning") {
                            listOf(ResolvedContact("Amma", "9876543210"))
                        }.getOrThrow()
                        when (val out = waController.executeConfirmedSend(draft, userConfirmed = confirmed, waitMs = 0, pollAttempts = 1)) {
                            is WhatsAppExecutionOutcome.VerifiedSent -> LocalToolExecutionResult(
                                success = true,
                                verified = true,
                                summary = "Sent to ${out.recipient} (verified).",
                                verificationDetail = out.detail,
                            )
                            is WhatsAppExecutionOutcome.DraftOpenedNotSent -> LocalToolExecutionResult(
                                success = false,
                                verified = false,
                                summary = out.reason,
                                error = "NOT_VERIFIED_SENT",
                            )
                            is WhatsAppExecutionOutcome.Failed -> LocalToolExecutionResult(
                                success = false,
                                verified = false,
                                summary = out.reason,
                                error = out.code,
                            )
                        }
                    }
                    else -> LocalToolExecutionResult(false, false, "Unknown tool")
                }
            },
            reportResultToBackend = { req ->
                reportedResults.add(req)
                when (val r = api.reportToolResult(req)) {
                    is ApiResult.Success -> ApiResult.Success(r.data.task)
                    is ApiResult.Error -> r
                }
            },
        )

        // Step 1
        val created = api.createAgentTask(
            AgentTaskCreateRequestDto(message = "open WhatsApp and text Amma saying Good morning")
        ) as ApiResult.Success
        val afterStep1 = bridge.processTask(created.data.task)
        assertNotNull(afterStep1.awaitingConfirmationStep)
        assertEquals("cfm_wa_1", afterStep1.awaitingConfirmationStep?.confirmationId)
        assertFalse(waAdapter.clicked) // Must NOT have clicked send before user confirmation

        // Step 2: Approve confirmation
        val approved = api.respondConfirmation(
            "cfm_wa_1",
            ConfirmationDecisionRequestDto(approved = true, idempotencyKey = "cfm-e2e-12345678"),
        ) as ApiResult.Success
        val afterStep2 = bridge.processTask(approved.data.task, confirmedStepIds = setOf("step_2"))
        assertTrue(waAdapter.clicked)
        assertEquals("completed", afterStep2.task?.status)
        assertEquals(2, reportedResults.size)
        assertTrue(reportedResults[0].verified == true)
        assertTrue(reportedResults[1].verified == true)
    }

    @Test
    fun deniedPermissionsReturnHonestFailureWithoutClaimingSuccess() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"schemaVersion":1,"task":{"id":"task_perm","status":"failed","reply":"Failed"}}""")
        )
        var captured: ToolResultReportRequestDto? = null
        val bridge = AgentExecutionBridge(
            deviceIdProvider = { "nothing-phone" },
            executeLocalTool = { _, _, _ ->
                LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "READ_CONTACTS permission is required.",
                    error = "PERMISSION_DENIED",
                )
            },
            reportResultToBackend = { req ->
                captured = req
                when (val r = api.reportToolResult(req)) {
                    is ApiResult.Success -> ApiResult.Success(r.data.task)
                    is ApiResult.Error -> r
                }
            },
        )
        val task = com.jarvis.assistant.data.api.AgentTaskDto(
            id = "task_perm",
            status = "awaiting_device",
            steps = listOf(
                com.jarvis.assistant.data.api.TaskStepDto(
                    id = "step_1",
                    toolName = "lookup_contact",
                    status = "awaiting_device",
                )
            ),
        )
        bridge.processTask(task)
        assertEquals(false, captured?.success)
        assertEquals(false, captured?.verified)
        assertEquals("PERMISSION_DENIED", captured?.error)
    }

    @Test
    fun networkFailureReturnsRetryableErrorAndDoesNotCrash() = runTest {
        server.shutdown()
        val res = api.getHealth()
        assertTrue(res is ApiResult.Error)
        val err = res as ApiResult.Error
        assertEquals("NETWORK_ERROR", err.code)
        assertTrue(err.retryable)

        // Restart server so TearDown doesn't fail
        server = MockWebServer()
        server.start()
    }

    @Test
    fun restartRecoveryFetchesPendingConfirmationsFromBackend() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody(
                    """{
                      "schemaVersion":1,
                      "confirmations":[
                        {
                          "id":"cfm_restart_1",
                          "taskId":"task_restart_1",
                          "stepId":"step_1",
                          "toolName":"send_sms",
                          "args":{"contact":"Amma","message":"Reached home"},
                          "prompt":"Confirm SMS to Amma?",
                          "status":"pending"
                        }
                      ]
                    }"""
                )
        )
        val pending = api.listPendingConfirmations()
        assertTrue(pending is ApiResult.Success)
        val list = (pending as ApiResult.Success).data.confirmations
        assertEquals(1, list.size)
        assertEquals("cfm_restart_1", list[0].id)
        assertEquals("send_sms", list[0].toolName)
    }
}
