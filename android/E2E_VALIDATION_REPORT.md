# JARVIS — Nothing Phone End-to-End Validation Report

> **Honest Status Notice**: This Mac does **not** currently have **Node.js/npm**, **JDK 17+**, **Gradle**, **Android SDK (API 35)**, or **adb** installed, and no physical Nothing Phone is attached.
> Therefore:
> - **APK Build**: Not executed locally (`app-debug.apk` has NOT been built yet).
> - **Emulator Tests**: Not executed.
> - **Physical Nothing Phone Tests**: Not executed.
> - **Static Code Verification & JVM Unit/MockWebServer Test Suites**: Written and statically verified (brace balance, XML validity, import checks, endpoint-to-route matching, secret scan).

---

## 1. End-to-End Test Matrix

| E2E Scenario | Implemented | Automated Unit Test | Tested on Emulator | Tested on Nothing Phone | Blocked / Notes |
|---|---|---|---|---|---|
| Wake word while app is open | Yes (FGS + `WakeWordStateHolder` + mic pause/resume handoff) | `EndToEndScenarioTest.wakePhraseMatchesJarvisVariantsAndEmitsState`, `CapabilityAndVoiceTest` | No | No | Needs bundled local KWS model (Porcupine `.ppn` / Sherpa-ONNX / Vosk) inside `WakeWordEngine` for acoustic `"Hey Jarvis"` spotting. |
| Wake word while app is in background | Yes (`WakeWordForegroundService` with `foregroundServiceType="microphone"` + persistent notification) | No | No | No | Must be started from foreground UI; Nothing OS battery must be set to **Unrestricted**. |
| Screen-off wake word | Scaffold only | No | No | No | **Blocked by Android restrictions & hardware**: Android 14+ prohibits background mic FGS launches; no DSP hotword chip API for third-party apps. Unverified on Nothing Phone. |
| Voice input (STT: `en-IN`, `en-US`, `ta-IN`, `hi-IN`) | Yes (`SpeechInputEngine` + `AudioFocusController` + wake mic pause/resume) | Locale fallback tested in `CapabilityAndVoiceTest` | No | No | Requires Android `SpeechRecognizer` service & `RECORD_AUDIO` permission on device. |
| Spoken AI response (TTS + barge-in interruption) | Yes (`SpeechOutputEngine` + `VoiceSessionManager`) | No | No | No | Requires Android TTS engine voices installed for selected locale. |
| Open an application by voice | Yes (`AndroidIntentController.openApp` + `open_app` tool) | Mocked flow in `EndToEndScenarioTest` | No | No | Requires device package visibility (`<queries>`) & target app installed. |
| Navigate an application (scroll, back, UI inspection) | Yes (`JarvisAccessibilityService.scroll()`, `pressBack()`, `dumpCompactHierarchy()`) | No | No | No | Scoped strictly to allowlisted packages; requires manual user enablement in Android Accessibility settings. |
| Prepare and send WhatsApp message after approval | Yes (`WhatsAppAutomationController` + `ConfirmationModal` + `POST /api/confirmations/:id/respond`) | `EndToEndScenarioTest.multiStepOpenAppThenWhatsAppRequiresConfirmationAndVerifiesResult`, `WhatsAppControllerTest` | No | No | Never claims sent merely because WhatsApp opened. Requires WhatsApp installed, `READ_CONTACTS`, Accessibility enabled, and screen unlocked. |
| Handle denied permissions | Yes (`PermissionManager` never assumes granted + dialer/SMS composer fallbacks) | `EndToEndScenarioTest.deniedPermissionsReturnHonestFailureWithoutClaimingSuccess` | No | No | Verified in code/tests; needs live Nothing Phone deny-flow check. |
| Handle internet disconnection & reconnect | Yes (`NetworkMonitor` + `JarvisApiClient` typed retryable errors + auto-resync) | `EndToEndScenarioTest.networkFailureReturnsRetryableErrorAndDoesNotCrash` | No | No | Auto-refreshes backend status & session recovery when connectivity returns. |
| Recover after application restart | Yes (`LocalMemoryCache.lastActiveTaskId` + `JarvisViewModel.recoverPendingSession()` + persisted v3 confirmations + `BootCompletedReceiver` notification) | `EndToEndScenarioTest.restartRecoveryFetchesPendingConfirmationsFromBackend` | No | No | Android 14+ prevents silent mic FGS restart from `BOOT_COMPLETED`; user taps resume prompt notification. |
| Verify completed actions actually happened | Yes (`AgentExecutionBridge` + `WhatsAppAutomationController` post-send check + server `verify` hooks) | `EndToEndScenarioTest`, `WhatsAppControllerTest`, `AgentExecutionBridgeTest` | No | No | Reports `NOT_VERIFIED_SENT` if composer didn't clear or message isn't visible. |

---

## 2. Exact Build, Test & Nothing Phone Installation Instructions

### A. Backend (Node.js 22+)
```bash
cd /Users/santhosh/Downloads/jarvis
cp .env.example .env
# Edit .env:
#   SHARED_TOKEN=<random-hex-token>
#   DEVICE_TOKENS=nothing-phone-jarvis:<random-device-token>
#   LLM_ENABLED=true
#   GEMINI_API_KEY=<your-key>    # and/or GROQ_API_KEY=<your-key>

npm install
npm run lint
npm test
npm run eval
npm run build
npm run dev
```

### B. Android Debug APK (JDK 17+ & Android SDK API 35)
```bash
cd /Users/santhosh/Downloads/jarvis/android

# Generate Gradle wrapper once (if not using Android Studio):
gradle wrapper --gradle-version 8.11.1

# Run JVM unit + MockWebServer E2E tests:
./gradlew :app:testDebugUnitTest

# Build Debug APK:
./gradlew :app:assembleDebug

# Expected APK output path:
# /Users/santhosh/Downloads/jarvis/android/app/build/outputs/apk/debug/app-debug.apk
```

> **Tip**: Pushing this repo to GitHub also triggers [.github/workflows/ci.yml](file:///Users/santhosh/Downloads/jarvis/.github/workflows/ci.yml), which builds `app-debug.apk` in Ubuntu CI and uploads it as the `jarvis-debug-apk` artifact even without installing Android Studio locally.

### C. Install & Validate on Physical Nothing Phone
1. On your Nothing Phone: **Settings → About phone → tap Build number 7 times** → enable **Developer options → USB debugging**.
2. Connect via USB and confirm:
   ```bash
   adb devices
   adb install -r /Users/santhosh/Downloads/jarvis/android/app/build/outputs/apk/debug/app-debug.apk
   ```
3. Launch **JARVIS** → open **VOICE** tab:
   - Enter your backend HTTPS URL (e.g., Tailscale HTTPS / Cloudflare Tunnel) or `http://10.0.2.2:3000` on emulator debug builds.
   - Enter the exact `DEVICE_TOKENS` value for your phone.
   - Tap **SAVE & CONNECT**.
4. Open **PERM** tab:
   - Grant **Microphone**, **Contacts**, **Notifications** (and optionally **Phone Calls** / **SMS**).
   - Enable **JARVIS Device Controller** in Accessibility Settings (optional, required for WhatsApp send verification & scroll/back).
   - Set **Battery → Unrestricted** on Nothing OS (**Settings → Apps → JARVIS → Battery → Unrestricted**).
5. Work through the checklist in Section 1 on the device and record real pass/fail observations (including `adb logcat -s JARVIS/*` — safe/redacted).
