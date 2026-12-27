package com.jarvis.assistant.device

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.Settings
import android.telephony.SmsManager
import com.jarvis.assistant.accessibility.ResolvedContact
import com.jarvis.assistant.core.SafeLogger
import com.jarvis.assistant.permissions.PermissionManager
import java.net.URLEncoder

/**
 * Uses standard Android APIs & Intents wherever possible before ever touching Accessibility.
 */
class AndroidIntentController(
    context: Context,
    private val permissionManager: PermissionManager,
) {
    private val appContext = context.applicationContext

    fun isPackageInstalled(pkg: String): Boolean = runCatching {
        appContext.packageManager.getPackageInfo(pkg, 0)
        true
    }.getOrDefault(false)

    fun listLaunchableApps(maxCount: Int = 80): List<String> {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val pm = appContext.packageManager
        val resolves = runCatching { pm.queryIntentActivities(intent, PackageManager.MATCH_ALL) }
            .getOrDefault(emptyList())
        return resolves
            .mapNotNull { it.loadLabel(pm)?.toString()?.trim() }
            .filter { it.isNotEmpty() }
            .distinct()
            .sorted()
            .take(maxCount)
    }

    fun openApp(appQuery: String): Pair<Boolean, String> {
        val query = appQuery.trim()
        if (query.isEmpty()) return false to "No application name specified."

        val pm = appContext.packageManager
        val mainIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val candidates = runCatching { pm.queryIntentActivities(mainIntent, PackageManager.MATCH_ALL) }
            .getOrDefault(emptyList())

        val matched = candidates.firstOrNull { ri ->
            val label = ri.loadLabel(pm)?.toString().orEmpty()
            label.equals(query, ignoreCase = true)
        } ?: candidates.firstOrNull { ri ->
            val label = ri.loadLabel(pm)?.toString().orEmpty()
            label.contains(query, ignoreCase = true) ||
                ri.activityInfo.packageName.contains(query, ignoreCase = true)
        } ?: return false to "App \"$query\" is not installed or visible on this phone."

        val launch = pm.getLaunchIntentForPackage(matched.activityInfo.packageName)
            ?: return false to "Could not build launch intent for \"$query\"."

        return runCatching {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            appContext.startActivity(launch)
            true to "Launched ${matched.loadLabel(pm)}."
        }.getOrElse { err ->
            SafeLogger.error("IntentController", "Failed launching $query", err)
            false to "Android blocked launching \"$query\"."
        }
    }

    fun lookupContacts(query: String): List<ResolvedContact> {
        if (!permissionManager.isContactsGranted()) return emptyList()
        val clean = query.trim()
        if (clean.isEmpty()) return emptyList()

        val results = mutableListOf<ResolvedContact>()
        var cursor: Cursor? = null
        try {
            cursor = appContext.contentResolver.query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                arrayOf(
                    ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                    ContactsContract.CommonDataKinds.Phone.NUMBER,
                ),
                "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?",
                arrayOf("%$clean%"),
                "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} ASC",
            )
            while (cursor != null && cursor.moveToNext() && results.size < 10) {
                val name = cursor.getString(0)?.trim().orEmpty()
                val phone = cursor.getString(1)?.trim().orEmpty()
                if (name.isNotEmpty() && phone.isNotEmpty()) {
                    results.add(ResolvedContact(name, phone))
                }
            }
        } catch (e: Exception) {
            SafeLogger.error("IntentController", "Contact query failed", e)
        } finally {
            cursor?.close()
        }
        return results
    }

    fun placeCall(phoneNumber: String, directCall: Boolean = true): Pair<Boolean, String> {
        val cleaned = phoneNumber.filter { it.isDigit() || it == '+' }
        if (cleaned.isEmpty()) return false to "Invalid phone number."

        val useDirect = directCall && permissionManager.isCallGranted()
        val action = if (useDirect) Intent.ACTION_CALL else Intent.ACTION_DIAL
        val intent = Intent(action, Uri.parse("tel:$cleaned")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

        return runCatching {
            appContext.startActivity(intent)
            if (useDirect) true to "Placed call request via Android telephony."
            else true to "Opened dialer with number pre-filled (CALL_PHONE not granted)."
        }.getOrElse { err ->
            SafeLogger.error("IntentController", "Call intent failed", err)
            false to "Failed to initiate phone call."
        }
    }

    fun sendSms(phoneNumber: String, message: String): Pair<Boolean, String> {
        val cleaned = phoneNumber.filter { it.isDigit() || it == '+' }
        val text = message.trim()
        if (cleaned.isEmpty() || text.isEmpty()) return false to "Phone number and message are required."

        if (permissionManager.isSmsGranted()) {
            return runCatching {
                val smsManager = appContext.getSystemService(SmsManager::class.java)
                    ?: @Suppress("DEPRECATION") SmsManager.getDefault()
                val parts = smsManager.divideMessage(text)
                if (parts.size > 1) {
                    smsManager.sendMultipartTextMessage(cleaned, null, parts, null, null)
                } else {
                    smsManager.sendTextMessage(cleaned, null, text, null, null)
                }
                true to "SMS handed off to Android SmsManager."
            }.getOrElse { err ->
                SafeLogger.error("IntentController", "SmsManager send failed", err)
                openSmsComposer(cleaned, text)
            }
        }
        return openSmsComposer(cleaned, text)
    }

    private fun openSmsComposer(phoneNumber: String, message: String): Pair<Boolean, String> {
        val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:$phoneNumber")).apply {
            putExtra("sms_body", message)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return runCatching {
            appContext.startActivity(intent)
            true to "Opened SMS composer (SEND_SMS not granted; please tap Send)."
        }.getOrElse {
            false to "Could not open SMS composer."
        }
    }

    fun openWhatsAppDraft(phoneDigits: String, message: String): Boolean {
        val encoded = URLEncoder.encode(message, Charsets.UTF_8.name())
        val uri = Uri.parse("https://api.whatsapp.com/send?phone=$phoneDigits&text=$encoded")
        val intent = Intent(Intent.ACTION_VIEW, uri).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            when {
                isPackageInstalled("com.whatsapp") -> setPackage("com.whatsapp")
                isPackageInstalled("com.whatsapp.w4b") -> setPackage("com.whatsapp.w4b")
            }
        }
        return runCatching {
            appContext.startActivity(intent)
            true
        }.getOrElse { err ->
            SafeLogger.error("IntentController", "Failed opening WhatsApp draft", err)
            false
        }
    }

    fun setAlarm(hour: Int, minute: Int, label: String): Pair<Boolean, String> {
        val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
            putExtra(AlarmClock.EXTRA_HOUR, hour.coerceIn(0, 23))
            putExtra(AlarmClock.EXTRA_MINUTES, minute.coerceIn(0, 59))
            putExtra(AlarmClock.EXTRA_MESSAGE, label.ifBlank { "JARVIS Alarm" })
            putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return runCatching {
            appContext.startActivity(intent)
            true to "Alarm intent sent for %02d:%02d.".format(hour, minute)
        }.getOrElse {
            false to "No Clock app handled alarm creation."
        }
    }

    fun setTimer(seconds: Int, label: String): Pair<Boolean, String> {
        val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
            putExtra(AlarmClock.EXTRA_LENGTH, seconds.coerceAtLeast(1))
            putExtra(AlarmClock.EXTRA_MESSAGE, label.ifBlank { "JARVIS Timer" })
            putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return runCatching {
            appContext.startActivity(intent)
            true to "Timer intent sent for ${seconds}s."
        }.getOrElse {
            false to "No Clock app handled timer creation."
        }
    }

    fun openWifiPanel(): Boolean = runCatching {
        appContext.startActivity(Intent(Settings.Panel.ACTION_WIFI).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrDefault(false)

    fun openBluetoothPanel(): Boolean = runCatching {
        appContext.startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
    }.getOrDefault(false)
}
