# JARVIS — Native Android Assistant (Nothing Phone)

Native **Kotlin + Jetpack Compose** Android client connected to the existing JARVIS Node.js/Express AI agent backend.

## 1. Architecture

```text
android/app/src/main/java/com/jarvis/assistant/
├── core/            AppContainer (DI), SecureStorage (Keystore), SettingsStore, SafeLogger
├── data/
│   ├── api/         JarvisApiModels (exact server DTOs), JarvisApiClient (OkHttp + SSE + Bearer auth)
│   ├── cache/       LocalMemoryCache (atomic private JSON cache)
│   └── repository/  JarvisRepository (API + cache + device/permission sync)
├── permissions/     PermissionManager (real OS checks; never assumes granted)
├── notifications/   JarvisNotificationManager, JarvisNotificationListenerService
├── voice/           AudioFocusController, SpeechInputEngine (en-IN/en-US/ta-IN/hi-IN), SpeechOutputEngine, VoiceSessionManager
├── wakeword/        WakeWordEngine, LocalPcmWakeWordScaffold, WakeWordForegroundService, BootCompletedReceiver
├── accessibility/   AccessibilityState, JarvisAccessibilityService, WhatsAppAutomationController
├── device/          CapabilityRegistry, AndroidIntentController, DeviceInfoProvider, DeviceController
├── execution/       AgentExecutionBridge (confirmation gate, dedup, timeout, cancel, verification report)
└── ui/              JARVIS dark terminal + #00E5FF cyan Compose HUD (7 screens)
```

## 2. Backend Connection Configuration

1. Start the JARVIS backend (from the repo root):
   ```bash
   cp .env.example .env
   # Set SHARED_TOKEN and DEVICE_TOKENS, e.g.:
   # DEVICE_TOKENS=nothing-phone-jarvis:<long-random-token>
   npm install && npm run dev
   ```
2. Open the Android app → **VOICE** tab:
   - **Backend URL**:
     - Emulator (debug build): `http://10.0.2.2:3000`
     - Physical Nothing Phone on LAN: use an HTTPS tunnel (e.g. Tailscale HTTPS / Cloudflare Tunnel) because release builds enforce HTTPS via `network_security_config.xml`.
   - **Device Bearer Token**: paste the token configured in `DEVICE_TOKENS`. Stored strictly in Android Keystore-backed `EncryptedSharedPreferences`.
   - **Display Name**: `Santhosh` (default).
3. Tap **SAVE & CONNECT**. The app calls `GET /api/health`, registers via `POST /api/devices/register`, and syncs permissions & memory.

## 3. Permissions Setup (Nothing Phone)

Open the **PERM** tab to request/configure:
- **Microphone (`RECORD_AUDIO`)** — voice input and user-started foreground wake-word monitor.
- **Contacts (`READ_CONTACTS`)** — resolves names like `"Amma"` for calls, SMS, and WhatsApp drafts.
- **Phone Calls (`CALL_PHONE`)** — places confirmed calls directly; otherwise falls back to `ACTION_DIAL`.
- **SMS (`SEND_SMS`)** — sends confirmed SMS; otherwise falls back to `ACTION_SENDTO` composer.
- **Notifications (`POST_NOTIFICATIONS`)** — persistent wake-word indicator & reminders.
- **Accessibility Service (optional)** — Settings → Accessibility → **JARVIS Device Controller**. Scoped strictly to WhatsApp, WhatsApp Business, Settings, Dialer, and Messaging.
- **Notification Reader (optional)** — Settings → Notification access → **JARVIS Notification Reader**.
- **Modify System Settings (optional)** — required only for direct brightness adjustments.
- **Battery Optimization** — Nothing OS: **Settings → Apps → JARVIS → Battery → Unrestricted**.

## 4. Wake-Word Architecture & Honest Restrictions

- **Zero cloud audio streaming**: `WakeWordForegroundService` runs with `foregroundServiceType="microphone"` and persistent notification only.
- **Neural model required**: `LocalPcmWakeWordScaffold` provides local 16kHz PCM `AudioRecord` framing so the FGS lifecycle can be verified without fake detections. To enable real `"Hey Jarvis"` detection on-device, plug a local KWS model (e.g., Picovoice Porcupine `.ppn`, Sherpa-ONNX KWS, or Vosk) into the `WakeWordEngine` interface.
- **Android 14+ / 15 restrictions**: Microphone foreground services **cannot** be launched from `BOOT_COMPLETED` or the background. `BootCompletedReceiver` posts a notification prompting you to tap to resume listening instead of crashing.
- **Screen-off status**: **NOT tested on physical Nothing Phone yet.** Do not assume reliable screen-off detection until verified on hardware with Nothing OS battery controls.

## 5. WhatsApp Safety Flow

1. Backend plans `send_whatsapp_message` and pauses at `awaiting_confirmation`.
2. Android displays the **CONFIRM ACTION** modal with exact recipient & message.
3. Only after you tap **CONFIRM**, `WhatsAppAutomationController`:
   - Resolves the contact via `ContactsContract`.
   - Opens WhatsApp chat with draft text.
   - If Accessibility Service is enabled and WhatsApp stays in foreground, checks composer text, taps Send, and verifies that the message appears in chat AND composer cleared.
   - **Never claims a message was sent merely because WhatsApp was opened.** If Accessibility is disabled or verification fails, it reports `DraftOpenedNotSent` honestly.

## 6. Build, Test & Install on Nothing Phone

> Note: When built in an environment with **JDK 17+**, **Android SDK (API 35)**, and **Gradle 8.11+** (or Android Studio Ladybug+):

```bash
cd android
# Generate Gradle wrapper once if opening from CLI:
gradle wrapper --gradle-version 8.11.1

# Run unit tests:
./gradlew :app:testDebugUnitTest

# Build debug APK:
./gradlew :app:assembleDebug

# Output APK location:
# android/app/build/outputs/apk/debug/app-debug.apk

# Install to Nothing Phone via ADB (USB Debugging enabled):
adb devices
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## 7. Known Backend Findings (Preserved Untouched)

1. `server/agent/orchestrator.ts` → `recordDeviceToolResult` marks a device step `completed`, but does **not** call `executeRemainingSteps(task)` afterwards. Multi-step tasks like `open_app` → `send_whatsapp_message` leave step 2 in `pending` until that server method advances the loop. `AgentExecutionBridge` surfaces this transparently rather than faking completion.
2. `ConfirmationManager` is in-memory only (lost on server restart while `tasks` persist).
3. No WebSocket/push channel exists yet for server-initiated device tasks.
4. `server/app.ts` validates confirmation argument equality using `JSON.stringify`; task-based confirmation via `POST /api/confirmations/:id/respond` avoids key-ordering sensitivity.
