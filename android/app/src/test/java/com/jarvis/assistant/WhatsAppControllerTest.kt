package com.jarvis.assistant

import com.jarvis.assistant.accessibility.ResolvedContact
import com.jarvis.assistant.accessibility.WhatsAppAutomationController
import com.jarvis.assistant.accessibility.WhatsAppExecutionOutcome
import com.jarvis.assistant.accessibility.WhatsAppPlatformAdapter
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeWhatsAppAdapter(
    var installed: Boolean = true,
    var a11y: Boolean = true,
    var openOk: Boolean = true,
    var foreground: Boolean = true,
    var composer: String = "Good morning",
    var writeOk: Boolean = true,
    var clickSendOk: Boolean = true,
    var visibleAfterSend: Boolean = true,
    var clearComposerAfterSend: Boolean = true,
) : WhatsAppPlatformAdapter {
    var sendClicked = false
    override fun isWhatsAppInstalled() = installed
    override fun isAccessibilityConnected() = a11y
    override fun openChatWithDraft(phoneDigits: String, message: String) = openOk
    override fun isWhatsAppForeground() = foreground
    override fun readComposerText(): String = if (sendClicked && clearComposerAfterSend) "" else composer
    override fun writeComposerText(message: String): Boolean {
        composer = message
        return writeOk
    }
    override fun clickSendButton(): Boolean {
        if (clickSendOk) sendClicked = true
        return clickSendOk
    }
    override fun isMessageVisibleInChat(message: String) = sendClicked && visibleAfterSend
}

class WhatsAppControllerTest {

    @Test
    fun refusesToSendWithoutUserConfirmation() = runTest {
        val adapter = FakeWhatsAppAdapter()
        val ctrl = WhatsAppAutomationController(adapter)
        val draft = ctrl.prepareDraft("Amma", "Good morning") {
            listOf(ResolvedContact("Amma", "9876543210"))
        }.getOrThrow()

        val outcome = ctrl.executeConfirmedSend(draft, userConfirmed = false, waitMs = 0)
        assertTrue(outcome is WhatsAppExecutionOutcome.Failed)
        assertEquals("CONFIRMATION_REQUIRED", (outcome as WhatsAppExecutionOutcome.Failed).code)
        assertEquals(false, adapter.sendClicked)
    }

    @Test
    fun handlesMissingContactSafely() {
        val ctrl = WhatsAppAutomationController(FakeWhatsAppAdapter())
        val result = ctrl.prepareDraft("UnknownPerson", "Hi") { emptyList() }
        assertTrue(result.isFailure)
    }

    @Test
    fun neverClaimsSentWhenAccessibilityIsDisabled() = runTest {
        val adapter = FakeWhatsAppAdapter(a11y = false)
        val ctrl = WhatsAppAutomationController(adapter)
        val draft = ctrl.prepareDraft("Amma", "Good morning") {
            listOf(ResolvedContact("Amma", "9876543210"))
        }.getOrThrow()

        val outcome = ctrl.executeConfirmedSend(draft, userConfirmed = true, waitMs = 0)
        assertTrue(outcome is WhatsAppExecutionOutcome.DraftOpenedNotSent)
        assertEquals(false, adapter.sendClicked)
    }

    @Test
    fun neverClaimsSentWhenPostSendVerificationFails() = runTest {
        val adapter = FakeWhatsAppAdapter(visibleAfterSend = false)
        val ctrl = WhatsAppAutomationController(adapter)
        val draft = ctrl.prepareDraft("Amma", "Good morning") {
            listOf(ResolvedContact("Amma", "9876543210"))
        }.getOrThrow()

        val outcome = ctrl.executeConfirmedSend(draft, userConfirmed = true, waitMs = 0, pollAttempts = 1)
        assertTrue(outcome is WhatsAppExecutionOutcome.DraftOpenedNotSent)
    }

    @Test
    fun returnsVerifiedSentOnlyWhenMessageVisibleAndComposerCleared() = runTest {
        val adapter = FakeWhatsAppAdapter(visibleAfterSend = true, clearComposerAfterSend = true)
        val ctrl = WhatsAppAutomationController(adapter)
        val draft = ctrl.prepareDraft("Amma", "Good morning") {
            listOf(ResolvedContact("Amma", "9876543210"))
        }.getOrThrow()

        val outcome = ctrl.executeConfirmedSend(draft, userConfirmed = true, waitMs = 0, pollAttempts = 2)
        assertTrue(outcome is WhatsAppExecutionOutcome.VerifiedSent)
        assertEquals("Amma", (outcome as WhatsAppExecutionOutcome.VerifiedSent).recipient)
    }

    @Test
    fun normalizesTenDigitIndianNumber() {
        val ctrl = WhatsAppAutomationController(FakeWhatsAppAdapter())
        assertEquals("919876543210", ctrl.normalizePhoneDigits("98765-43210"))
    }
}
