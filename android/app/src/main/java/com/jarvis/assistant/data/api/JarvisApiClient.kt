package com.jarvis.assistant.data.api

import com.jarvis.assistant.core.SafeLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.sse.EventSource
import okhttp3.sse.EventSourceListener
import okhttp3.sse.EventSources
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.TimeUnit

sealed class StreamChunk {
    data class Start(val provider: String?, val model: String?) : StreamChunk()
    data class Delta(val text: String) : StreamChunk()
    data class Done(val provider: String?, val fullText: String?) : StreamChunk()
    data class Error(val code: String, val message: String) : StreamChunk()
}

/**
 * Authenticated HTTP + SSE client strictly adhering to the actual JARVIS backend endpoints.
 * Adds Authorization: Bearer <token>, X-Request-Id, and Idempotency-Key when supplied.
 */
class JarvisApiClient(
    private val baseUrlProvider: () -> String,
    private val tokenProvider: () -> String,
    private val okHttpClient: OkHttpClient = defaultOkHttpClient(),
) {
    @OptIn(ExperimentalSerializationApi::class)
    val json: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        isLenient = true
        explicitNulls = false
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    private fun normalizedBaseUrl(): String? {
        val raw = baseUrlProvider().trim().trimEnd('/')
        if (raw.isEmpty()) return null
        if (!raw.startsWith("https://") && !raw.startsWith("http://")) return null
        return raw
    }

    private fun buildUrl(path: String): ApiResult<String> {
        val base = normalizedBaseUrl()
            ?: return ApiResult.Error(
                code = "BACKEND_URL_MISSING",
                message = "Backend URL is not configured. Set it in Voice & Settings.",
            )
        return ApiResult.Success("$base$path")
    }

    private fun Request.Builder.applyJarvisHeaders(
        idempotencyKey: String? = null,
        includeAuth: Boolean = true,
    ): Request.Builder {
        header("Accept", "application/json")
        header("X-Request-Id", "and-${UUID.randomUUID().toString().take(16)}")
        if (includeAuth) {
            val token = tokenProvider().trim()
            if (token.isNotEmpty()) {
                header("Authorization", "Bearer $token")
            }
        }
        if (!idempotencyKey.isNullOrBlank()) {
            header("Idempotency-Key", idempotencyKey.take(128))
        }
        return this
    }

    private suspend inline fun <reified T> executeWithRetry(
        request: Request,
        maxRetries: Int = 1,
        retrySafe: Boolean = false,
    ): ApiResult<T> = withContext(Dispatchers.IO) {
        val attempts = if (retrySafe) (maxRetries + 1).coerceAtLeast(1) else 1
        var lastError: ApiResult.Error? = null

        for (attempt in 1..attempts) {
            try {
                okHttpClient.newCall(request).execute().use { response ->
                    val rawBody = response.body?.string().orEmpty()
                    if (response.isSuccessful) {
                        return@withContext try {
                            ApiResult.Success(json.decodeFromString<T>(rawBody))
                        } catch (e: Exception) {
                            SafeLogger.error("ApiClient", "Decode failed for ${request.url.encodedPath}", e)
                            ApiResult.Error("DECODE_ERROR", "Unexpected response format from backend.", response.code)
                        }
                    }

                    val error = parseHttpError(response.code, rawBody)
                    lastError = error
                    if (!error.retryable || attempt >= attempts) {
                        return@withContext error
                    }
                }
            } catch (e: SocketTimeoutException) {
                lastError = ApiResult.Error("TIMEOUT", "Request timed out reaching JARVIS backend.", retryable = true)
                if (attempt >= attempts) return@withContext lastError!!
            } catch (e: IOException) {
                SafeLogger.warn("ApiClient", "Network error on ${request.url.encodedPath}: ${e::class.simpleName}")
                lastError = ApiResult.Error(
                    code = "NETWORK_ERROR",
                    message = "Cannot reach JARVIS backend. Check URL, Wi-Fi, or server status.",
                    retryable = true,
                )
                if (attempt >= attempts) return@withContext lastError!!
            }
            delay(350L * attempt)
        }
        lastError ?: ApiResult.Error("UNKNOWN", "Request failed.")
    }

    private fun parseHttpError(code: Int, rawBody: String): ApiResult.Error {
        val parsed = runCatching { json.decodeFromString<ApiErrorDto>(rawBody) }.getOrNull()
        val msg = parsed?.error ?: parsed?.detail
        return when (code) {
            401 -> ApiResult.Error(parsed?.code ?: "AUTH_REQUIRED", msg ?: "Invalid or missing backend token.", 401)
            403 -> ApiResult.Error(parsed?.code ?: "FORBIDDEN", msg ?: "Action not authorized by server.", 403)
            404 -> ApiResult.Error(parsed?.code ?: "NOT_FOUND", msg ?: "Requested resource not found.", 404)
            409 -> ApiResult.Error(parsed?.code ?: "CONFLICT", msg ?: "Conflict or duplicate request.", 409)
            410 -> ApiResult.Error(parsed?.code ?: "EXPIRED", msg ?: "Confirmation has expired.", 410)
            429 -> ApiResult.Error(parsed?.code ?: "RATE_LIMITED", msg ?: "Rate limit reached. Please wait.", 429, retryable = true)
            503 -> ApiResult.Error(parsed?.code ?: "SERVICE_UNAVAILABLE", msg ?: "Backend service unavailable or auth not configured.", 503, retryable = true)
            in 500..599 -> ApiResult.Error(parsed?.code ?: "SERVER_ERROR", msg ?: "Server error ($code).", code, retryable = true)
            else -> ApiResult.Error(parsed?.code ?: "HTTP_$code", msg ?: "HTTP error $code.", code)
        }
    }

    // -------------------------------------------------------------------------
    // Public Health
    // -------------------------------------------------------------------------
    suspend fun getHealth(): ApiResult<HealthResponseDto> {
        val url = when (val r = buildUrl("/api/health")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders(includeAuth = false).build()
        return executeWithRetry(req, retrySafe = true, maxRetries = 1)
    }

    // -------------------------------------------------------------------------
    // Chat & Streaming
    // -------------------------------------------------------------------------
    suspend fun postChat(body: ChatRequestDto): ApiResult<ChatResponseDto> {
        val url = when (val r = buildUrl("/api/chat")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = false)
    }

    fun streamChat(body: StreamChatRequestDto): Flow<StreamChunk> = callbackFlow {
        val base = normalizedBaseUrl()
        if (base == null) {
            trySend(StreamChunk.Error("BACKEND_URL_MISSING", "Backend URL is not configured."))
            close()
            return@callbackFlow
        }

        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val request = Request.Builder()
            .url("$base/api/chat/stream")
            .post(reqBody)
            .applyJarvisHeaders()
            .header("Accept", "text/event-stream")
            .build()

        val listener = object : EventSourceListener() {
            override fun onEvent(eventSource: EventSource, id: String?, type: String?, data: String) {
                val payload = runCatching { json.decodeFromString<SseEventPayloadDto>(data) }.getOrNull()
                when (type ?: payload?.type) {
                    "start" -> trySend(StreamChunk.Start(payload?.provider, payload?.model))
                    "delta" -> {
                        val text = payload?.text ?: payload?.delta ?: ""
                        if (text.isNotEmpty()) trySend(StreamChunk.Delta(text))
                    }
                    "done" -> {
                        trySend(StreamChunk.Done(payload?.provider, payload?.reply ?: payload?.text))
                        close()
                    }
                    "error" -> {
                        trySend(
                            StreamChunk.Error(
                                payload?.code ?: "STREAM_ERROR",
                                payload?.message ?: "Streaming failed.",
                            )
                        )
                        close()
                    }
                }
            }

            override fun onFailure(eventSource: EventSource, t: Throwable?, response: Response?) {
                val status = response?.code
                val msg = when (status) {
                    401 -> "Authentication failed. Check device token."
                    429 -> "LLM quota/rate limit reached."
                    503 -> "LLM streaming disabled or unavailable."
                    else -> t?.message ?: "Stream connection failed."
                }
                trySend(StreamChunk.Error(status?.let { "HTTP_$it" } ?: "STREAM_FAILURE", msg))
                close()
            }

            override fun onClosed(eventSource: EventSource) {
                close()
            }
        }

        val factory = EventSources.createFactory(okHttpClient)
        val source = factory.newEventSource(request, listener)
        awaitClose { source.cancel() }
    }

    // -------------------------------------------------------------------------
    // Agent Tasks
    // -------------------------------------------------------------------------
    suspend fun createAgentTask(
        body: AgentTaskCreateRequestDto,
        idempotencyKey: String? = body.idempotencyKey,
    ): ApiResult<AgentTaskResponseDto> {
        val url = when (val r = buildUrl("/api/agent/tasks")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders(idempotencyKey).build()
        return executeWithRetry(req, retrySafe = !idempotencyKey.isNullOrBlank(), maxRetries = 1)
    }

    suspend fun listTasks(): ApiResult<AgentTaskListResponseDto> {
        val url = when (val r = buildUrl("/api/agent/tasks")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun getTask(taskId: String): ApiResult<AgentTaskResponseDto> {
        val url = when (val r = buildUrl("/api/agent/tasks/${encodeSegment(taskId)}")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun cancelTask(taskId: String, reason: String? = "Cancelled on Android"): ApiResult<AgentTaskResponseDto> {
        val url = when (val r = buildUrl("/api/agent/tasks/${encodeSegment(taskId)}/cancel")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(TaskCancelRequestDto(reason)).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = false)
    }

    // -------------------------------------------------------------------------
    // Tools & Confirmations
    // -------------------------------------------------------------------------
    suspend fun listTools(): ApiResult<ToolsListResponseDto> {
        val url = when (val r = buildUrl("/api/tools")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun executeTool(
        body: ToolExecuteRequestDto,
        idempotencyKey: String? = body.idempotencyKey,
    ): ApiResult<ToolExecuteResponseDto> {
        val url = when (val r = buildUrl("/api/tools/execute")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders(idempotencyKey).build()
        return executeWithRetry(req, retrySafe = false)
    }

    suspend fun reportToolResult(body: ToolResultReportRequestDto): ApiResult<AgentTaskResponseDto> {
        val url = when (val r = buildUrl("/api/tools/results")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true, maxRetries = 1)
    }

    suspend fun listPendingConfirmations(): ApiResult<ConfirmationsListResponseDto> {
        val url = when (val r = buildUrl("/api/confirmations")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun respondConfirmation(
        confirmationId: String,
        body: ConfirmationDecisionRequestDto,
    ): ApiResult<AgentTaskResponseDto> {
        val url = when (val r = buildUrl("/api/confirmations/${encodeSegment(confirmationId)}/respond")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders(body.idempotencyKey).build()
        return executeWithRetry(req, retrySafe = false)
    }

    // -------------------------------------------------------------------------
    // Device Registration & Permission Sync
    // -------------------------------------------------------------------------
    suspend fun registerDevice(body: DeviceRegisterRequestDto): ApiResult<DeviceResponseDto> {
        val url = when (val r = buildUrl("/api/devices/register")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true, maxRetries = 1)
    }

    suspend fun updateDevicePermissions(
        deviceId: String,
        permissions: Map<String, String>,
    ): ApiResult<DeviceResponseDto> {
        val url = when (val r = buildUrl("/api/devices/${encodeSegment(deviceId)}/permissions")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(DevicePermissionUpdateRequestDto(permissions)).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).patch(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true, maxRetries = 1)
    }

    suspend fun listDevices(): ApiResult<DevicesListResponseDto> {
        val url = when (val r = buildUrl("/api/devices")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    // -------------------------------------------------------------------------
    // Memory & Conversations
    // -------------------------------------------------------------------------
    suspend fun getMemory(): ApiResult<MemorySnapshotResponseDto> {
        val url = when (val r = buildUrl("/api/memory")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun searchMemory(query: String, limit: Int = 15): ApiResult<MemorySearchResponseDto> {
        val url = when (val r = buildUrl("/api/memory/search?q=${encodeSegment(query)}&limit=$limit")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun upsertFact(body: FactUpsertRequestDto): ApiResult<FactItemDto> {
        val url = when (val r = buildUrl("/api/memory/facts")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun deleteFact(key: String): ApiResult<DeletedResponseDto> {
        val url = when (val r = buildUrl("/api/memory/facts/${encodeSegment(key)}")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).delete().applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun createNote(text: String): ApiResult<NoteItemDto> {
        val url = when (val r = buildUrl("/api/memory/notes")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(NoteCreateRequestDto(text)).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun deleteNote(id: Int): ApiResult<DeletedResponseDto> {
        val url = when (val r = buildUrl("/api/memory/notes/$id")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).delete().applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun createReminder(body: ReminderCreateRequestDto): ApiResult<ReminderItemDto> {
        val url = when (val r = buildUrl("/api/memory/reminders")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun deleteReminder(id: Int): ApiResult<DeletedResponseDto> {
        val url = when (val r = buildUrl("/api/memory/reminders/$id")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).delete().applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun createTimer(body: TimerCreateRequestDto): ApiResult<TimerItemDto> {
        val url = when (val r = buildUrl("/api/memory/timers")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val reqBody = json.encodeToString(body).toRequestBody(jsonMediaType)
        val req = Request.Builder().url(url).post(reqBody).applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun deleteTimer(id: Int): ApiResult<DeletedResponseDto> {
        val url = when (val r = buildUrl("/api/memory/timers/$id")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).delete().applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun getConversationHistory(conversationId: String, limit: Int = 40): ApiResult<ConversationHistoryResponseDto> {
        val url = when (val r = buildUrl("/api/conversations/${encodeSegment(conversationId)}/history?limit=$limit")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun clearConversation(conversationId: String): ApiResult<DeletedTurnsResponseDto> {
        val url = when (val r = buildUrl("/api/conversations/${encodeSegment(conversationId)}")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).delete().applyJarvisHeaders().build()
        return executeWithRetry(req)
    }

    suspend fun getAudit(limit: Int = 50): ApiResult<AuditListResponseDto> {
        val url = when (val r = buildUrl("/api/audit?limit=$limit")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun getObservabilityMetrics(): ApiResult<ObservabilityMetricsResponseDto> {
        val url = when (val r = buildUrl("/api/observability/metrics")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    suspend fun getObservabilityTraces(limit: Int = 40): ApiResult<TracesListResponseDto> {
        val url = when (val r = buildUrl("/api/observability/traces?limit=$limit")) {
            is ApiResult.Success -> r.data
            is ApiResult.Error -> return r
        }
        val req = Request.Builder().url(url).get().applyJarvisHeaders().build()
        return executeWithRetry(req, retrySafe = true)
    }

    private fun encodeSegment(value: String): String =
        URLEncoder.encode(value, Charsets.UTF_8.name()).replace("+", "%20")

    companion object {
        fun defaultOkHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(35, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
    }
}
