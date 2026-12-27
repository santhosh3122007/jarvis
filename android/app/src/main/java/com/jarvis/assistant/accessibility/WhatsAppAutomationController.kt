package com.jarvis.assistant.accessibility

import kotlinx.coroutines.delay

data class ResolvedContact(
    val displayName: String,
    val phoneNumber: String,
)

data class WhatsAppDraft(
    val contactQuery: String,
    val resolvedContact: ResolvedContact,
    val message: String,
)

sealed class WhatsAppExecutionOutcome {
    data class VerifiedSent(
        val recipient: String,
        val detail: String,
    ) : WhatsAppExecutionOutcome()

    data class DraftOpenedNotSent(
        val recipient: String,
        val reason: String,
    ) : WhatsAppExecutionOutcome()

    data class Failed(
        val code: String,
        val reason: String,
    ) : WhatsAppExecutionOutcome()
}

/**
 * Abstraction for UI/intent side effects so WhatsAppAutomationController
 * can be thoroughly unit tested without a live device.
 */
interface WhatsAppPlatformAdapter {
    fun isWhatsAppInstalled(): Boolean
    fun isAccessibilityConnected(): Boolean
    fun openChatWithDraft(phoneDigits: String, message: String): Boolean
    fun isWhatsAppForeground(): Boolean
    fun readComposerText(): String?
    fun writeComposerText(message: String): Boolean
    fun clickSendButton(): Boolean
    fun isMessageVisibleInChat(message: String): Boolean
}

/**
 * Safe WhatsApp automation workflow:
 * 1. Validate inputs and installed app
 * 2. Resolve contact (fail safely if missing)
 * 3. Enforce explicit user confirmation (never send unconfirmed!)
 * 4. Open chat draft via official WhatsApp deep link
 * 5. Only tap Send via Accessibility when explicitly confirmed & UI node found
 * 6. Verify message actually left composer / appeared in chat
 * 7. NEVER claim sent merely because WhatsApp was opened!
 */
class WhatsAppAutomationController(
    private val adapter: WhatsAppPlatformAdapter,
) {
    fun normalizePhoneDigits(rawPhone: String): String {
        val digits = rawPhone.filter { it.isDigit() }
        // Handle 10-digit Indian mobile numbers cleanly for WhatsApp wa.me/api.whatsapp.com URLs
        return if (digits.length == 10) "91$digits" else digits
    }

    fun prepareDraft(
        contactQuery: String,
        message: String,
        lookupContacts: (String) -> List<ResolvedContact>,
    ): Result<WhatsAppDraft> {
        val cleanContact = contactQuery.trim()
        val cleanMessage = message.trim()
        if (cleanContact.isEmpty() || cleanMessage.isEmpty()) {
            return Result.failure(IllegalArgumentException("Both contact and message are required."))
        }
        val matches = lookupContacts(cleanContact)
        if (matches.isEmpty()) {
            return Result.failure(NoSuchElementException("No contact found matching \"$cleanContact\"."))
        }
        val exact = matches.firstOrNull { it.displayName.equals(cleanContact, ignoreCase = true) }
            ?: matches.first()
        return Result.success(WhatsAppDraft(cleanContact, exact, cleanMessage))
    }

    suspend fun executeConfirmedSend(
        draft: WhatsAppDraft,
        userConfirmed: Boolean,
        waitMs: Long = 1800L,
        pollAttempts: Int = 3,
    ): WhatsAppExecutionOutcome {
        if (!userConfirmed) {
            return WhatsAppExecutionOutcome.Failed(
                code = "CONFIRMATION_REQUIRED",
                reason = "User confirmation is required before sending a WhatsApp message.",
            )
        }
        if (!adapter.isWhatsAppInstalled()) {
            return WhatsAppExecutionOutcome.Failed(
                code = "WHATSAPP_NOT_INSTALLED",
                reason = "WhatsApp is not installed on this device.",
            )
        }

        val phoneDigits = normalizePhoneDigits(draft.resolvedContact.phoneNumber)
        if (phoneDigits.length < 8) {
            return WhatsAppExecutionOutcome.Failed(
                code = "INVALID_PHONE",
                reason = "Resolved contact \"${draft.resolvedContact.displayName}\" does not have a valid phone number.",
            )
        }

        val opened = adapter.openChatWithDraft(phoneDigits, draft.message)
        if (!opened) {
            return WhatsAppExecutionOutcome.Failed(
                code = "OPEN_FAILED",
                reason = "Android could not open WhatsApp chat for ${draft.resolvedContact.displayName}.",
            )
        }

        if (!adapter.isAccessibilityConnected()) {
            return WhatsAppExecutionOutcome.DraftOpenedNotSent(
                recipient = draft.resolvedContact.displayName,
                reason = "WhatsApp chat draft opened with your message, but Accessibility Service is disabled so JARVIS did NOT send it automatically. Please tap Send manually.",
            )
        }

        // Wait briefly for WhatsApp chat window to render
        delay(waitMs)
        if (!adapter.isWhatsAppForeground()) {
            return WhatsAppExecutionOutcome.DraftOpenedNotSent(
                recipient = draft.resolvedContact.displayName,
                reason = "WhatsApp did not stay in foreground (phone may be locked or UI changed). Message was NOT confirmed sent.",
            )
        }

        // Ensure draft text is actually present in composer
        val currentComposer = adapter.readComposerText().orEmpty()
        if (currentComposer.isBlank()) {
            val typed = adapter.writeComposerText(draft.message)
            if (!typed) {
                return WhatsAppExecutionOutcome.DraftOpenedNotSent(
                    recipient = draft.resolvedContact.displayName,
                    reason = "Could not locate WhatsApp message input box (UI layout may have changed). Message was NOT sent.",
                )
            }
        }

        val sendTapped = adapter.clickSendButton()
        if (!sendTapped) {
            return WhatsAppExecutionOutcome.DraftOpenedNotSent(
                recipient = draft.resolvedContact.displayName,
                reason = "WhatsApp draft is ready, but JARVIS could not tap the Send button safely. Please tap Send manually.",
            )
        }

        // Verify post-send state honestly
        for (attempt in 1..pollAttempts) {
            delay(500L)
            val composerAfter = adapter.readComposerText().orEmpty()
            val visibleInChat = adapter.isMessageVisibleInChat(draft.message)
            if (visibleInChat && composerAfter.isBlank()) {
                return WhatsAppExecutionOutcome.VerifiedSent(
                    recipient = draft.resolvedContact.displayName,
                    detail = "Verified message visible in WhatsApp chat and composer cleared.",
                )
            }
        }

        return WhatsAppExecutionOutcome.DraftOpenedNotSent(
            recipient = draft.resolvedContact.displayName,
            reason = "Send button was tapped, but delivery state could not be verified on screen. Please check WhatsApp before retrying to avoid duplicate messages.",
        )
    }
}

/**
 * Live Android implementation backed by AndroidIntentController + JarvisAccessibilityService.
 */
class AndroidWhatsAppPlatformAdapter(
    private val isPackageInstalled: (String) -> Boolean,
    private val launchDraftIntent: (phoneDigits: String, message: String) -> Boolean,
) : WhatsAppPlatformAdapter {

    private val waPackages = listOf("com.whatsapp", "com.whatsapp.w4b")

    override fun isWhatsAppInstalled(): Boolean = waPackages.any { isPackageInstalled(it) }

    override fun isAccessibilityConnected(): Boolean = AccessibilityState.isConnected.value

    override fun openChatWithDraft(phoneDigits: String, message: String): Boolean =
        launchDraftIntent(phoneDigits, message)

    override fun isWhatsAppForeground(): Boolean {
        val svc = AccessibilityState.serviceInstance ?: return false
        return waPackages.any { svc.isPackageInForeground(it) }
    }

    override fun readComposerText(): String? {
        val svc = AccessibilityState.serviceInstance ?: return null
        val entry = svc.findNodeByViewId("com.whatsapp:id/entry")
            ?: svc.findNodeByViewId("com.whatsapp.w4b:id/entry")
            ?: return null
        return entry.text?.toString()
    }

    override fun writeComposerText(message: String): Boolean {
        val svc = AccessibilityState.serviceInstance ?: return false
        val entry = svc.findNodeByViewId("com.whatsapp:id/entry")
            ?: svc.findNodeByViewId("com.whatsapp.w4b:id/entry")
            ?: return false
        return svc.setNodeText(entry, message)
    }

    override fun clickSendButton(): Boolean {
        val svc = AccessibilityState.serviceInstance ?: return false
        val sendNode = svc.findNodeByViewId("com.whatsapp:id/send")
            ?: svc.findNodeByViewId("com.whatsapp.w4b:id/send")
            ?: svc.findClickableByTextOrDesc(listOf("send"))
            ?: return false
        return svc.clickNode(sendNode)
    }

    override fun isMessageVisibleInChat(message: String): Boolean {
        val svc = AccessibilityState.serviceInstance ?: return false
        return svc.isTextVisibleOnScreen(message)
    }
}
