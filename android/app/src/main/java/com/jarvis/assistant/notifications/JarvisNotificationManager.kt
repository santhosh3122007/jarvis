package com.jarvis.assistant.notifications

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.jarvis.assistant.MainActivity
import com.jarvis.assistant.R

class JarvisNotificationManager(context: Context) {
    private val appContext = context.applicationContext
    private val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    fun ensureChannels() {
        val wakeChannel = NotificationChannel(
            CHANNEL_WAKE_WORD,
            appContext.getString(R.string.notif_channel_wakeword),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Persistent indicator while on-device wake-word listening is active."
            setShowBadge(false)
        }
        val alertsChannel = NotificationChannel(
            CHANNEL_ALERTS,
            appContext.getString(R.string.notif_channel_alerts),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Reminders, timers, and boot re-enable prompts."
        }
        val tasksChannel = NotificationChannel(
            CHANNEL_TASKS,
            appContext.getString(R.string.notif_channel_tasks),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "Updates when agent actions need confirmation or complete."
        }
        manager.createNotificationChannels(listOf(wakeChannel, alertsChannel, tasksChannel))
    }

    fun buildWakeWordNotification(statusText: String, stopActionIntent: PendingIntent): Notification {
        ensureChannels()
        val openApp = PendingIntent.getActivity(
            appContext,
            100,
            Intent(appContext, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(appContext, CHANNEL_WAKE_WORD)
            .setSmallIcon(R.drawable.ic_jarvis_notification)
            .setContentTitle("JARVIS // Listening locally")
            .setContentText(statusText)
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(openApp)
            .addAction(0, "STOP", stopActionIntent)
            .build()
    }

    fun showAlert(id: Int, title: String, body: String, openWakeHint: Boolean = false) {
        ensureChannels()
        val intent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (openWakeHint) putExtra(EXTRA_PROMPT_WAKE_WORD, true)
        }
        val pending = PendingIntent.getActivity(
            appContext,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = NotificationCompat.Builder(appContext, CHANNEL_ALERTS)
            .setSmallIcon(R.drawable.ic_jarvis_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pending)
            .build()
        runCatching { manager.notify(id, notification) }
    }

    companion object {
        const val CHANNEL_WAKE_WORD = "jarvis_wake_word"
        const val CHANNEL_ALERTS = "jarvis_alerts"
        const val CHANNEL_TASKS = "jarvis_tasks"
        const val WAKE_WORD_NOTIFICATION_ID = 1001
        const val BOOT_REMINDER_NOTIFICATION_ID = 1002
        const val EXTRA_PROMPT_WAKE_WORD = "extra_prompt_wake_word"
    }
}
