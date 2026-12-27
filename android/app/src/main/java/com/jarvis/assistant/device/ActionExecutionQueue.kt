package com.jarvis.assistant.device

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Serializes device/Accessibility actions so conflicting simultaneous UI operations
 * can never interleave or corrupt state on the phone.
 */
class ActionExecutionQueue {
    private val mutex = Mutex()

    suspend fun <T> enqueue(block: suspend () -> T): T = mutex.withLock {
        block()
    }
}
