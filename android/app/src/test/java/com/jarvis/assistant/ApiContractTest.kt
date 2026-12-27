package com.jarvis.assistant

import com.jarvis.assistant.data.api.AgentTaskCreateRequestDto
import com.jarvis.assistant.data.api.ApiResult
import com.jarvis.assistant.data.api.DeviceRegisterRequestDto
import com.jarvis.assistant.data.api.JarvisApiClient
import com.jarvis.assistant.data.api.ToolResultReportRequestDto
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ApiContractTest {
    private lateinit var server: MockWebServer
    private lateinit var client: JarvisApiClient

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        client = JarvisApiClient(
            baseUrlProvider = { server.url("").toString().trimEnd('/') },
            tokenProvider = { "device-secret-token" },
        )
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun healthEndpointIsPublicAndParsesToolCount() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"status":"ok","schemaVersion":1,"app":"JARVIS","llmConfigured":false,"llmEnabled":false,"providers":[],"tokenRequired":true,"modelLoaded":true,"toolsCount":20}""")
        )
        val res = client.getHealth()
        val req = server.takeRequest()
        assertEquals("/api/health", req.path)
        assertEquals(null, req.getHeader("Authorization"))
        assertTrue(res is ApiResult.Success)
        assertEquals(20, (res as ApiResult.Success).data.toolsCount)
    }

    @Test
    fun createAgentTaskSendsBearerAndIdempotencyKey() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody("""{"schemaVersion":1,"requestId":"r1","task":{"id":"task_1","status":"completed","intent":"time","source":"rule","reply":"It is 10:00 AM","steps":[]}}""")
        )
        val res = client.createAgentTask(
            AgentTaskCreateRequestDto(message = "what time is it", idempotencyKey = "idem-12345678")
        )
        val req = server.takeRequest()
        assertEquals("/api/agent/tasks", req.path)
        assertEquals("Bearer device-secret-token", req.getHeader("Authorization"))
        assertEquals("idem-12345678", req.getHeader("Idempotency-Key"))
        assertNotNull(req.getHeader("X-Request-Id"))
        assertTrue(res is ApiResult.Success)
        assertEquals("task_1", (res as ApiResult.Success).data.task.id)
    }

    @Test
    fun maps401And429And503Properly() = runTest {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"error":"Invalid JARVIS token","code":"AUTH_INVALID"}"""))
        val r401 = client.listTools() as ApiResult.Error
        assertEquals(401, r401.httpStatus)
        assertEquals("AUTH_INVALID", r401.code)

        server.enqueue(MockResponse().setResponseCode(429).setBody("""{"error":"Rate limit","code":"RATE_LIMITED"}"""))
        val r429 = client.listTools() as ApiResult.Error
        assertEquals(429, r429.httpStatus)
        assertTrue(r429.retryable)

        server.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"Unconfigured","code":"AUTH_NOT_CONFIGURED"}"""))
        val r503 = client.listTools() as ApiResult.Error
        assertEquals(503, r503.httpStatus)
    }

    @Test
    fun registerDeviceAndReportToolResultMatchBackendContract() = runTest {
        server.enqueue(
            MockResponse()
                .setResponseCode(201)
                .setBody("""{"schemaVersion":1,"device":{"deviceId":"nothing-1","deviceName":"Nothing Phone","platform":"android","osVersion":"Android 15","appVersion":"1.0.0","capabilities":["android.intents.launch_app"],"permissions":{"android.permission.RECORD_AUDIO":"granted"}}}""")
        )
        val reg = client.registerDevice(
            DeviceRegisterRequestDto(
                deviceId = "nothing-1",
                deviceName = "Nothing Phone",
                osVersion = "Android 15",
                appVersion = "1.0.0",
                capabilities = listOf("android.intents.launch_app"),
                permissions = mapOf("android.permission.RECORD_AUDIO" to "granted"),
            )
        )
        assertTrue(reg is ApiResult.Success)
        assertEquals("/api/devices/register", server.takeRequest().path)

        server.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"schemaVersion":1,"task":{"id":"task_1","status":"completed","intent":"open_app","source":"rule","reply":"Done","steps":[]}}""")
        )
        val rep = client.reportToolResult(
            ToolResultReportRequestDto(
                taskId = "task_1",
                stepId = "step_1",
                deviceId = "nothing-1",
                success = true,
                verified = true,
                verificationDetail = "App launched",
            )
        )
        assertTrue(rep is ApiResult.Success)
        assertEquals("/api/tools/results", server.takeRequest().path)
    }
}
