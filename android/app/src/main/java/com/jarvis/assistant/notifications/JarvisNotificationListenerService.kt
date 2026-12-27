package com.jarvis.assistant.notifications

import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class CapturedNotification(
    val key: String,
    val packageName: String,
    val title: String,
    val text: String,
    val postTime: Long,
)

/**
 * Optional NotificationListenerService (user must enable in Android Settings).
 * Stores only a small in-memory buffer; never uploads notifications automatically.
 */
class JarvisNotificationListenerService : NotificationListenerService() {
    override fun onListenerConnected() {
        _connected.value = true
    }

    override fun onListenerDisconnected() {
        _connected.value = false
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        sbn ?: return
        if (sbn.packageName == packageName) return
        val extras = sbn.notification?.extras ?: return
        val title = extras.getCharSequence("android.title")?.toString().orEmpty()
        val text = extras.getCharSequence("android.text")?.toString().orEmpty()
        if (title.isBlank() && text.isBlank()) return

        val item = CapturedNotification(
            key = sbn.key,
            packageName = sbn.packageName,
            title = title.take(100),
            text = text.take(240),
            postTime = sbn.postTime,
        )
        _recent.value = (listOf(item) + _recent.value.filterNot { it.key == item.key }).take(25)
    }

    override fun onNotificationRemoved(sbn: StatusBarNotification?) {
        sbn ?: return
        _recent.value = _recent.value.filterNot { it.key == sbn.key }
    }

    companion object {
        private val _connected = MutableStateFlow(false)
        val connected: StateFlow<Boolean> = _connected.asStateFlow()

        private val _recent = MutableStateFlow<List<CapturedNotification>>(emptyList())
        val recent: StateFlow<List<CapturedNotification>> = _recent.asStateFlow()
    }
}
