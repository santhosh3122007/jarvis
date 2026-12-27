package com.jarvis.assistant.core

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.util.UUID

/**
 * Hardware/Keystore-backed EncryptedSharedPreferences storage for auth tokens and device identity.
 * Never writes auth tokens to plain SharedPreferences.
 */
class SecureStorage(context: Context) {
    private val appContext = context.applicationContext

    var isEncryptedAvailable: Boolean = true
        private set

    var lastInitError: String? = null
        private set

    private val prefs: SharedPreferences? = try {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
        EncryptedSharedPreferences.create(
            appContext,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    } catch (e: Exception) {
        isEncryptedAvailable = false
        lastInitError = e.message ?: e::class.simpleName
        SafeLogger.error("SecureStorage", "Encrypted storage init failed", e)
        null
    }

    fun saveBackendToken(token: String) {
        val trimmed = token.trim()
        prefs?.edit()?.apply {
            if (trimmed.isEmpty()) remove(KEY_BACKEND_TOKEN)
            else putString(KEY_BACKEND_TOKEN, trimmed)
            apply()
        }
    }

    fun getBackendToken(): String = prefs?.getString(KEY_BACKEND_TOKEN, "").orEmpty()

    fun hasBackendToken(): Boolean = getBackendToken().isNotBlank()

    fun getOrCreateDeviceId(): String {
        val existing = prefs?.getString(KEY_DEVICE_ID, null)
        if (!existing.isNullOrBlank()) return existing
        val generated = "android-${UUID.randomUUID().toString().take(12)}"
        prefs?.edit()?.putString(KEY_DEVICE_ID, generated)?.apply()
        return generated
    }

    fun setDeviceId(deviceId: String) {
        val clean = deviceId.trim()
        if (clean.isNotEmpty()) {
            prefs?.edit()?.putString(KEY_DEVICE_ID, clean)?.apply()
        }
    }

    fun clearToken() {
        prefs?.edit()?.remove(KEY_BACKEND_TOKEN)?.apply()
    }

    companion object {
        private const val PREFS_NAME = "jarvis_secure_prefs"
        private const val KEY_BACKEND_TOKEN = "backend_token"
        private const val KEY_DEVICE_ID = "device_id"
    }
}
