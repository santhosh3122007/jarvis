package com.jarvis.assistant.wakeword

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.jarvis.assistant.core.SettingsStore
import com.jarvis.assistant.notifications.JarvisNotificationManager

/**
 * Android 14+ (API 34+) prohibits starting a microphone foreground service directly
 * from BOOT_COMPLETED / background. Instead of crashing or bypassing OS security,
 * we post a notification inviting Santhosh to tap to resume wake-word listening.
 */
class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        val settings = SettingsStore(context).settings.value
        if (!settings.wakeWordEnabled) return

        JarvisNotificationManager(context).showAlert(
            id = JarvisNotificationManager.BOOT_REMINDER_NOTIFICATION_ID,
            title = "JARVIS // Tap to resume listening",
            body = "Android requires opening JARVIS after restart to re-enable microphone wake-word service.",
            openWakeHint = true,
        )
    }
}
