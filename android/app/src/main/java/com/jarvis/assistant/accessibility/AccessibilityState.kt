package com.jarvis.assistant.accessibility

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

object AccessibilityState {
    private val _isConnected = MutableStateFlow(false)
    val isConnected: StateFlow<Boolean> = _isConnected.asStateFlow()

    private val _foregroundPackage = MutableStateFlow("")
    val foregroundPackage: StateFlow<String> = _foregroundPackage.asStateFlow()

    private val _lastEventAtMs = MutableStateFlow(0L)
    val lastEventAtMs: StateFlow<Long> = _lastEventAtMs.asStateFlow()

    @Volatile
    var serviceInstance: JarvisAccessibilityService? = null

    fun setConnected(service: JarvisAccessibilityService?) {
        serviceInstance = service
        _isConnected.value = service != null
    }

    fun onForegroundPackage(pkg: String) {
        if (pkg.isNotBlank()) {
            _foregroundPackage.value = pkg
            _lastEventAtMs.value = System.currentTimeMillis()
        }
    }
}
