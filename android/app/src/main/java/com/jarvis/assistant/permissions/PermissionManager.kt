package com.jarvis.assistant.permissions

import android.Manifest
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.jarvis.assistant.accessibility.AccessibilityState
import com.jarvis.assistant.notifications.JarvisNotificationListenerService

data class PermissionItemStatus(
    val permissionId: String,
    val label: String,
    val description: String,
    val status: String, // "granted" | "denied" | "not_requested" | "restricted"
    val isSpecialSetting: Boolean = false,
)

/**
 * Checks real Android runtime permissions and special system accesses.
 * Never fabricates "granted" status.
 */
class PermissionManager(context: Context) {
    private val appContext = context.applicationContext

    private fun runtimeStatus(permission: String, requestedBefore: Boolean = false): String {
        val granted = ContextCompat.checkSelfPermission(appContext, permission) == PackageManager.PERMISSION_GRANTED
        if (granted) return STATUS_GRANTED
        return if (requestedBefore) STATUS_DENIED else STATUS_NOT_REQUESTED
    }

    fun isMicGranted(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun isContactsGranted(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

    fun isCallGranted(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.CALL_PHONE) == PackageManager.PERMISSION_GRANTED

    fun isSmsGranted(): Boolean =
        ContextCompat.checkSelfPermission(appContext, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED

    fun isNotificationsGranted(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
    }

    fun isAccessibilityEnabled(): Boolean {
        if (AccessibilityState.isConnected.value) return true
        val enabled = Settings.Secure.getString(
            appContext.contentResolver,
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        ).orEmpty()
        return enabled.contains(appContext.packageName) && enabled.contains("JarvisAccessibilityService")
    }

    fun isNotificationListenerEnabled(): Boolean {
        val flat = Settings.Secure.getString(
            appContext.contentResolver,
            "enabled_notification_listeners",
        ).orEmpty()
        val expected = ComponentName(appContext, JarvisNotificationListenerService::class.java).flattenToString()
        return flat.contains(expected)
    }

    fun isIgnoringBatteryOptimizations(): Boolean {
        val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return pm.isIgnoringBatteryOptimizations(appContext.packageName)
    }

    fun canWriteSystemSettings(): Boolean = Settings.System.canWrite(appContext)

    /**
     * Exact permission map synced with POST /api/devices/register and PATCH /api/devices/:id/permissions.
     */
    fun getBackendPermissionMap(): Map<String, String> = buildMap {
        put(Manifest.permission.RECORD_AUDIO, runtimeStatus(Manifest.permission.RECORD_AUDIO))
        put(Manifest.permission.READ_CONTACTS, runtimeStatus(Manifest.permission.READ_CONTACTS))
        put(Manifest.permission.CALL_PHONE, runtimeStatus(Manifest.permission.CALL_PHONE))
        put(Manifest.permission.SEND_SMS, runtimeStatus(Manifest.permission.SEND_SMS))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            put(Manifest.permission.POST_NOTIFICATIONS, runtimeStatus(Manifest.permission.POST_NOTIFICATIONS))
        } else {
            put("android.permission.POST_NOTIFICATIONS", STATUS_GRANTED)
        }
        put(
            "android.permission.BIND_ACCESSIBILITY_SERVICE",
            if (isAccessibilityEnabled()) STATUS_GRANTED else STATUS_NOT_REQUESTED,
        )
        put(
            "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
            if (isNotificationListenerEnabled()) STATUS_GRANTED else STATUS_NOT_REQUESTED,
        )
        put(
            Manifest.permission.WRITE_SETTINGS,
            if (canWriteSystemSettings()) STATUS_GRANTED else STATUS_RESTRICTED,
        )
    }

    fun getDisplayStatuses(): List<PermissionItemStatus> = listOf(
        PermissionItemStatus(
            permissionId = Manifest.permission.RECORD_AUDIO,
            label = "Microphone",
            description = "Required for speech-to-text and user-started foreground wake-word listening.",
            status = runtimeStatus(Manifest.permission.RECORD_AUDIO),
        ),
        PermissionItemStatus(
            permissionId = Manifest.permission.READ_CONTACTS,
            label = "Contacts",
            description = "Resolves names like \"Amma\" for calls, SMS, and confirmed WhatsApp drafts.",
            status = runtimeStatus(Manifest.permission.READ_CONTACTS),
        ),
        PermissionItemStatus(
            permissionId = Manifest.permission.CALL_PHONE,
            label = "Phone Calls",
            description = "Allows placing calls after explicit confirmation. Without it, JARVIS opens the dialer.",
            status = runtimeStatus(Manifest.permission.CALL_PHONE),
        ),
        PermissionItemStatus(
            permissionId = Manifest.permission.SEND_SMS,
            label = "SMS",
            description = "Allows sending confirmed SMS messages. Without it, JARVIS opens the SMS composer.",
            status = runtimeStatus(Manifest.permission.SEND_SMS),
        ),
        PermissionItemStatus(
            permissionId = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Manifest.permission.POST_NOTIFICATIONS
            } else {
                "android.permission.POST_NOTIFICATIONS"
            },
            label = "Notifications",
            description = "Displays the persistent wake-word indicator, reminders, and task alerts.",
            status = if (isNotificationsGranted()) STATUS_GRANTED else STATUS_NOT_REQUESTED,
        ),
        PermissionItemStatus(
            permissionId = "android.permission.BIND_ACCESSIBILITY_SERVICE",
            label = "Accessibility Service",
            description = "Optional. Enables safe UI reading and confirmed WhatsApp send verification.",
            status = if (isAccessibilityEnabled()) STATUS_GRANTED else STATUS_NOT_REQUESTED,
            isSpecialSetting = true,
        ),
        PermissionItemStatus(
            permissionId = "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
            label = "Notification Reader",
            description = "Optional. Lets JARVIS summarize recent notifications on request.",
            status = if (isNotificationListenerEnabled()) STATUS_GRANTED else STATUS_NOT_REQUESTED,
            isSpecialSetting = true,
        ),
        PermissionItemStatus(
            permissionId = Manifest.permission.WRITE_SETTINGS,
            label = "System Settings (Brightness)",
            description = "Optional. Permits adjusting screen brightness directly when approved.",
            status = if (canWriteSystemSettings()) STATUS_GRANTED else STATUS_RESTRICTED,
            isSpecialSetting = true,
        ),
        PermissionItemStatus(
            permissionId = "android.os.battery_optimization",
            label = "Unrestricted Battery",
            description = "Reduces Nothing OS background kills for foreground listening and reminders.",
            status = if (isIgnoringBatteryOptimizations()) STATUS_GRANTED else STATUS_RESTRICTED,
            isSpecialSetting = true,
        ),
    )

    fun openAccessibilitySettingsIntent(): Intent =
        Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun openNotificationListenerSettingsIntent(): Intent =
        Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun openWriteSettingsIntent(): Intent =
        Intent(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${appContext.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun openBatteryOptimizationSettingsIntent(): Intent =
        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    fun openAppDetailsSettingsIntent(): Intent =
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${appContext.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

    companion object {
        const val STATUS_GRANTED = "granted"
        const val STATUS_DENIED = "denied"
        const val STATUS_NOT_REQUESTED = "not_requested"
        const val STATUS_RESTRICTED = "restricted"

        val RUNTIME_PERMISSIONS: Array<String> = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            add(Manifest.permission.READ_CONTACTS)
            add(Manifest.permission.CALL_PHONE)
            add(Manifest.permission.SEND_SMS)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }.toTypedArray()
    }
}
