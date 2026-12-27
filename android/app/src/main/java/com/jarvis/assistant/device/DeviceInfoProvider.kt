package com.jarvis.assistant.device

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.provider.Settings
import com.jarvis.assistant.accessibility.AccessibilityState
import com.jarvis.assistant.permissions.PermissionManager

data class DeviceTelemetry(
    val deviceName: String,
    val osVersion: String,
    val batteryLevel: Int,
    val isCharging: Boolean,
    val networkType: String, // "wifi" | "cellular" | "offline" | "unknown"
    val mediaVolumePercent: Int,
    val brightnessPercent: Int,
    val foregroundApp: String,
)

class DeviceInfoProvider(
    context: Context,
    private val permissionManager: PermissionManager,
) {
    private val appContext = context.applicationContext

    fun readTelemetry(): DeviceTelemetry {
        val (battery, charging) = readBattery()
        return DeviceTelemetry(
            deviceName = "${Build.MANUFACTURER} ${Build.MODEL}".trim(),
            osVersion = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
            batteryLevel = battery,
            isCharging = charging,
            networkType = readNetworkType(),
            mediaVolumePercent = readMediaVolumePercent(),
            brightnessPercent = readBrightnessPercent(),
            foregroundApp = AccessibilityState.foregroundPackage.value,
        )
    }

    fun setMediaVolumePercent(percent: Int): Pair<Boolean, String> {
        val audio = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            ?: return false to "AudioManager unavailable."
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val target = ((percent.coerceIn(0, 100) / 100f) * max).toInt()
        return runCatching {
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, target, AudioManager.FLAG_SHOW_UI)
            true to "Media volume set to ${percent.coerceIn(0, 100)}%."
        }.getOrElse {
            false to "Blocked from changing volume (check DND/policy)."
        }
    }

    fun setBrightnessPercent(percent: Int): Pair<Boolean, String> {
        if (!permissionManager.canWriteSystemSettings()) {
            return false to "Requires 'Modify system settings' approval."
        }
        val value = ((percent.coerceIn(5, 100) / 100f) * 255).toInt()
        return runCatching {
            Settings.System.putInt(
                appContext.contentResolver,
                Settings.System.SCREEN_BRIGHTNESS_MODE,
                Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL,
            )
            Settings.System.putInt(
                appContext.contentResolver,
                Settings.System.SCREEN_BRIGHTNESS,
                value,
            )
            true to "Brightness set to ${percent.coerceIn(5, 100)}%."
        }.getOrElse {
            false to "Android denied brightness update."
        }
    }

    private fun readBattery(): Pair<Int, Boolean> {
        val intent = appContext.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            ?: return -1 to false
        val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
        val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
        val pct = if (level >= 0) ((level * 100f) / scale).toInt() else -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        return pct to charging
    }

    private fun readNetworkType(): String {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return "unknown"
        val network = cm.activeNetwork ?: return "offline"
        val caps = cm.getNetworkCapabilities(network) ?: return "offline"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "unknown"
        }
    }

    private fun readMediaVolumePercent(): Int {
        val audio = appContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return -1
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
        return (audio.getStreamVolume(AudioManager.STREAM_MUSIC) * 100) / max
    }

    private fun readBrightnessPercent(): Int {
        val value = runCatching {
            Settings.System.getInt(appContext.contentResolver, Settings.System.SCREEN_BRIGHTNESS)
        }.getOrDefault(-1)
        return if (value >= 0) ((value * 100f) / 255f).toInt() else -1
    }
}
