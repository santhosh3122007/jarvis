package com.jarvis.assistant

import com.jarvis.assistant.core.SafeLogger
import com.jarvis.assistant.device.CapabilityRegistry
import com.jarvis.assistant.voice.SpeechInputEngine
import com.jarvis.assistant.wakeword.WakeWordStateHolder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CapabilityAndVoiceTest {

    @Test
    fun capabilityRegistryReportsHonestAndroidRestrictions() {
        val specs = CapabilityRegistry.allSpecs()
        val wifiToggle = specs.first { it.id == "android.system.wifi_direct_toggle" }
        assertFalse(wifiToggle.supported)
        val screenOffWake = specs.first { it.id == "android.wakeword.screen_off_guaranteed" }
        assertFalse(screenOffWake.supported)

        val capsNoPerms = CapabilityRegistry.backendCapabilityIds(hasAccessibility = false, hasContacts = false)
        assertFalse(capsNoPerms.contains(CapabilityRegistry.CAP_WHATSAPP_SEND))
        assertFalse(capsNoPerms.contains(CapabilityRegistry.CAP_CONTACTS_READ))

        val capsFull = CapabilityRegistry.backendCapabilityIds(hasAccessibility = true, hasContacts = true)
        assertTrue(capsFull.contains(CapabilityRegistry.CAP_WHATSAPP_SEND))
        assertTrue(capsFull.contains(CapabilityRegistry.CAP_CONTACTS_READ))
    }

    @Test
    fun speechLocalesFallbackToIndianEnglish() {
        assertEquals("ta-IN", SpeechInputEngine.resolveRecognizerLocale("ta-IN"))
        assertEquals("hi-IN", SpeechInputEngine.resolveRecognizerLocale("hi-IN"))
        assertEquals("en-IN", SpeechInputEngine.resolveRecognizerLocale("en-IN"))
        assertEquals("en-IN", SpeechInputEngine.resolveRecognizerLocale("fr-FR"))
    }

    @Test
    fun wakePhraseMatchingWorksForHeyJarvisVariants() {
        assertTrue(WakeWordStateHolder.matchesWakePhrase("Hey Jarvis"))
        assertTrue(WakeWordStateHolder.matchesWakePhrase("ok jarvis, what time"))
        assertFalse(WakeWordStateHolder.matchesWakePhrase("hello world"))
    }

    @Test
    fun safeLoggerRedactsBearerTokensAndPhoneNumbers() {
        val redacted = SafeLogger.redact("Authorization: Bearer superSecretToken12345 calling +919876543210")
        assertFalse(redacted.contains("superSecretToken12345"))
        assertFalse(redacted.contains("9876543210"))
        assertTrue(redacted.contains("[REDACTED]"))
        assertTrue(redacted.contains("[PHONE_REDACTED]"))
    }
}
