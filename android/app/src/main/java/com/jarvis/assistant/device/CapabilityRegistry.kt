package com.jarvis.assistant.device

data class CapabilitySpec(
    val id: String,
    val title: String,
    val supported: Boolean,
    val mechanism: String,
    val requiredPermissions: List<String> = emptyList(),
    val limitationNote: String? = null,
)

/**
 * Source of truth for what JARVIS can and cannot do on this Android device.
 * Matches backend tool capability IDs in server/tools/builtinTools.ts exactly.
 */
object CapabilityRegistry {
    const val CAP_LAUNCH_APP = "android.intents.launch_app"
    const val CAP_CONTACTS_READ = "android.contacts.read"
    const val CAP_CALL = "android.telephony.call"
    const val CAP_SMS = "android.telephony.sms"
    const val CAP_WHATSAPP_SEND = "android.accessibility.whatsapp_send"
    const val CAP_DEVICE_INFO = "android.device.read_info"
    const val CAP_ALARM_TIMER = "android.intents.alarm_timer"
    const val CAP_SETTINGS_PANELS = "android.intents.settings_panels"
    const val CAP_VOLUME = "android.media.volume"
    const val CAP_BRIGHTNESS = "android.display.brightness"
    const val CAP_NOTIFICATIONS = "android.notifications.read"

    fun allSpecs(): List<CapabilitySpec> = listOf(
        CapabilitySpec(
            id = CAP_LAUNCH_APP,
            title = "Open Installed Apps",
            supported = true,
            mechanism = "PackageManager launch intent",
        ),
        CapabilitySpec(
            id = CAP_CONTACTS_READ,
            title = "Contact Lookup",
            supported = true,
            mechanism = "ContactsContract query",
            requiredPermissions = listOf("android.permission.READ_CONTACTS"),
        ),
        CapabilitySpec(
            id = CAP_CALL,
            title = "Phone Calls (Confirm Required)",
            supported = true,
            mechanism = "ACTION_CALL (with permission) or ACTION_DIAL fallback",
            requiredPermissions = listOf("android.permission.CALL_PHONE", "android.permission.READ_CONTACTS"),
        ),
        CapabilitySpec(
            id = CAP_SMS,
            title = "SMS (Confirm Required)",
            supported = true,
            mechanism = "SmsManager (with permission) or ACTION_SENDTO composer",
            requiredPermissions = listOf("android.permission.SEND_SMS", "android.permission.READ_CONTACTS"),
        ),
        CapabilitySpec(
            id = CAP_WHATSAPP_SEND,
            title = "WhatsApp Assisted Send (Confirm Required)",
            supported = true,
            mechanism = "WhatsApp deep link + Accessibility Service verification",
            requiredPermissions = listOf(
                "android.permission.BIND_ACCESSIBILITY_SERVICE",
                "android.permission.READ_CONTACTS",
            ),
            limitationNote = "Requires WhatsApp installed and screen unlocked. Never claims sent unless verified on screen.",
        ),
        CapabilitySpec(
            id = CAP_DEVICE_INFO,
            title = "Battery, Network & Device Info",
            supported = true,
            mechanism = "BatteryManager, ConnectivityManager, AudioManager, Build",
        ),
        CapabilitySpec(
            id = CAP_ALARM_TIMER,
            title = "Alarms & Timers",
            supported = true,
            mechanism = "AlarmClock.ACTION_SET_ALARM / ACTION_SET_TIMER",
            requiredPermissions = listOf("com.android.alarm.permission.SET_ALARM"),
        ),
        CapabilitySpec(
            id = CAP_VOLUME,
            title = "Media / Call Volume Control",
            supported = true,
            mechanism = "AudioManager.setStreamVolume",
            limitationNote = "Cannot override DND/Do Not Disturb restrictions without policy access.",
        ),
        CapabilitySpec(
            id = CAP_BRIGHTNESS,
            title = "Screen Brightness Control",
            supported = true,
            mechanism = "Settings.System.SCREEN_BRIGHTNESS",
            requiredPermissions = listOf("android.permission.WRITE_SETTINGS"),
            limitationNote = "Requires explicit user grant in 'Modify system settings'.",
        ),
        CapabilitySpec(
            id = CAP_SETTINGS_PANELS,
            title = "Wi-Fi & Bluetooth Settings Panels",
            supported = true,
            mechanism = "Settings.Panel.ACTION_WIFI / ACTION_BLUETOOTH_SETTINGS",
            limitationNote = "Android 10+ forbids ordinary apps from directly toggling Wi-Fi or Bluetooth hardware.",
        ),
        CapabilitySpec(
            id = CAP_NOTIFICATIONS,
            title = "Read Recent Notifications",
            supported = true,
            mechanism = "NotificationListenerService (opt-in)",
            requiredPermissions = listOf("android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"),
        ),
        CapabilitySpec(
            id = "android.system.wifi_direct_toggle",
            title = "Silent Wi-Fi / Bluetooth Toggle",
            supported = false,
            mechanism = "Restricted by Android OS",
            limitationNote = "Blocked by Android 10+ security policy for non-system apps. JARVIS opens the settings panel instead.",
        ),
        CapabilitySpec(
            id = "android.wakeword.screen_off_guaranteed",
            title = "Screen-Off Wake Word (Untested)",
            supported = false,
            mechanism = "Requires DSP/KWS hardware verification",
            limitationNote = "Android 14+ restricts background mic FGS launches and Nothing OS may kill idle services. Must be verified on physical Nothing Phone.",
        ),
    )

    fun backendCapabilityIds(
        hasAccessibility: Boolean,
        hasContacts: Boolean,
    ): List<String> = buildList {
        add(CAP_LAUNCH_APP)
        add(CAP_DEVICE_INFO)
        add(CAP_ALARM_TIMER)
        add(CAP_SETTINGS_PANELS)
        add(CAP_VOLUME)
        if (hasContacts) add(CAP_CONTACTS_READ)
        add(CAP_CALL)
        add(CAP_SMS)
        if (hasAccessibility && hasContacts) add(CAP_WHATSAPP_SEND)
    }
}
