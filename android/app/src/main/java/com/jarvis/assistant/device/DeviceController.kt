package com.jarvis.assistant.device

import com.jarvis.assistant.accessibility.AndroidWhatsAppPlatformAdapter
import com.jarvis.assistant.accessibility.WhatsAppAutomationController
import com.jarvis.assistant.accessibility.WhatsAppExecutionOutcome
import com.jarvis.assistant.permissions.PermissionManager
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

data class LocalToolExecutionResult(
    val success: Boolean,
    val verified: Boolean,
    val summary: String,
    val output: JsonObject = JsonObject(emptyMap()),
    val error: String? = null,
    val verificationDetail: String = "",
)

/**
 * Executes ONLY the 6 allowlisted backend android_contract tools plus safe local helpers.
 * No shell execution. No arbitrary UI automation.
 */
class DeviceController(
    val intentController: AndroidIntentController,
    val deviceInfoProvider: DeviceInfoProvider,
    val permissionManager: PermissionManager,
) {
    private val actionQueue = ActionExecutionQueue()
    private val whatsAppController = WhatsAppAutomationController(
        AndroidWhatsAppPlatformAdapter(
            isPackageInstalled = intentController::isPackageInstalled,
            launchDraftIntent = intentController::openWhatsAppDraft,
        )
    )

    suspend fun executeContractTool(
        toolName: String,
        args: JsonObject,
        userConfirmed: Boolean,
    ): LocalToolExecutionResult = actionQueue.enqueue {
        executeContractToolInternal(toolName, args, userConfirmed)
    }

    private suspend fun executeContractToolInternal(
        toolName: String,
        args: JsonObject,
        userConfirmed: Boolean,
    ): LocalToolExecutionResult {
        return when (toolName) {
        "open_app" -> {
            val app = args.stringArg("app").orEmpty()
            val (ok, msg) = intentController.openApp(app)
            LocalToolExecutionResult(
                success = ok,
                verified = ok,
                summary = msg,
                output = buildJsonObject { put("app", app) },
                error = if (ok) null else "APP_LAUNCH_FAILED",
                verificationDetail = if (ok) "Launch intent accepted by Android." else msg,
            )
        }

        "lookup_contact" -> {
            if (!permissionManager.isContactsGranted()) {
                return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "READ_CONTACTS permission is required to look up contacts.",
                    error = "PERMISSION_DENIED",
                )
            }
            val query = args.stringArg("query").orEmpty()
            val matches = intentController.lookupContacts(query)
            LocalToolExecutionResult(
                success = matches.isNotEmpty(),
                verified = matches.isNotEmpty(),
                summary = if (matches.isNotEmpty()) {
                    "Found ${matches.size} contact match(es) for \"$query\"."
                } else {
                    "No contacts found matching \"$query\"."
                },
                output = buildJsonObject {
                    put("query", query)
                    put("matchCount", matches.size)
                    matches.firstOrNull()?.let { put("topDisplayName", it.displayName) }
                },
                error = if (matches.isEmpty()) "CONTACT_NOT_FOUND" else null,
                verificationDetail = "Queried Android ContactsContract.",
            )
        }

        "make_phone_call" -> {
            if (!userConfirmed) {
                return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "Confirmation required before placing a call.",
                    error = "CONFIRMATION_REQUIRED",
                )
            }
            val contact = args.stringArg("contact").orEmpty()
            val phone = resolvePhoneOrRaw(contact)
                ?: return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "Could not find a phone number for \"$contact\".",
                    error = "CONTACT_NOT_FOUND",
                )
            val (ok, msg) = intentController.placeCall(phone)
            LocalToolExecutionResult(
                success = ok,
                verified = ok && permissionManager.isCallGranted(),
                summary = msg,
                error = if (ok) null else "CALL_FAILED",
                verificationDetail = msg,
            )
        }

        "send_sms" -> {
            if (!userConfirmed) {
                return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "Confirmation required before sending SMS.",
                    error = "CONFIRMATION_REQUIRED",
                )
            }
            val contact = args.stringArg("contact").orEmpty()
            val message = args.stringArg("message").orEmpty()
            val phone = resolvePhoneOrRaw(contact)
                ?: return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "Could not find a phone number for \"$contact\".",
                    error = "CONTACT_NOT_FOUND",
                )
            val (ok, msg) = intentController.sendSms(phone, message)
            LocalToolExecutionResult(
                success = ok,
                verified = ok && permissionManager.isSmsGranted(),
                summary = msg,
                error = if (ok) null else "SMS_FAILED",
                verificationDetail = msg,
            )
        }

        "send_whatsapp_message" -> {
            if (!userConfirmed) {
                return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "Confirmation required before sending WhatsApp message.",
                    error = "CONFIRMATION_REQUIRED",
                )
            }
            val contact = args.stringArg("contact").orEmpty()
            val message = args.stringArg("message").orEmpty()
            if (!permissionManager.isContactsGranted()) {
                return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = "READ_CONTACTS permission is needed to resolve \"$contact\" safely.",
                    error = "PERMISSION_DENIED",
                )
            }
            val draftResult = whatsAppController.prepareDraft(contact, message) { q ->
                intentController.lookupContacts(q)
            }
            val draft = draftResult.getOrElse { err ->
                return LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = err.message ?: "Could not prepare WhatsApp draft.",
                    error = "DRAFT_FAILED",
                )
            }
            when (val outcome = whatsAppController.executeConfirmedSend(draft, userConfirmed = true)) {
                is WhatsAppExecutionOutcome.VerifiedSent -> LocalToolExecutionResult(
                    success = true,
                    verified = true,
                    summary = "WhatsApp message sent to ${outcome.recipient} (verified).",
                    output = buildJsonObject {
                        put("recipient", outcome.recipient)
                        put("verified", true)
                    },
                    verificationDetail = outcome.detail,
                )
                is WhatsAppExecutionOutcome.DraftOpenedNotSent -> LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = outcome.reason,
                    output = buildJsonObject {
                        put("recipient", outcome.recipient)
                        put("draftOpened", true)
                        put("verified", false)
                    },
                    error = "NOT_VERIFIED_SENT",
                    verificationDetail = outcome.reason,
                )
                is WhatsAppExecutionOutcome.Failed -> LocalToolExecutionResult(
                    success = false,
                    verified = false,
                    summary = outcome.reason,
                    error = outcome.code,
                    verificationDetail = outcome.reason,
                )
            }
        }

        "read_device_info" -> {
            val t = deviceInfoProvider.readTelemetry()
            LocalToolExecutionResult(
                success = true,
                verified = true,
                summary = "${t.deviceName}: battery ${t.batteryLevel}%${if (t.isCharging) " (charging)" else ""}, network ${t.networkType}, volume ${t.mediaVolumePercent}%.",
                output = buildJsonObject {
                    put("deviceName", t.deviceName)
                    put("osVersion", t.osVersion)
                    put("batteryLevel", t.batteryLevel)
                    put("isCharging", t.isCharging)
                    put("networkType", t.networkType)
                    put("mediaVolumePercent", t.mediaVolumePercent)
                    put("brightnessPercent", t.brightnessPercent)
                    if (t.foregroundApp.isNotBlank()) put("foregroundApp", t.foregroundApp)
                },
                verificationDetail = "Read directly from Android system services.",
            )
        }

        else -> LocalToolExecutionResult(
            success = false,
            verified = false,
            summary = "Tool \"$toolName\" is not permitted on this Android device.",
            error = "TOOL_NOT_ALLOWED",
        )
        }
    }

    private fun resolvePhoneOrRaw(contact: String): String? {
        val rawDigits = contact.filter { it.isDigit() }
        if (rawDigits.length >= 7) return contact
        return intentController.lookupContacts(contact).firstOrNull()?.phoneNumber
    }

    private fun JsonObject.stringArg(key: String): String? =
        (this[key] as? JsonPrimitive)?.jsonPrimitive?.contentOrNull?.trim()
}
