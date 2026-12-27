# JARVIS — Personal AI Agent & Native Android Assistant

JARVIS is a personal AI assistant built with a **Node.js 22 + Express + TypeScript** agent backend, a preserved **React 19 + Vite** web HUD, and a **native Kotlin + Jetpack Compose** Android application (`android/`). Cloud LLMs (**Groq** and **Google Gemini**, plus optional local OpenAI-compatible endpoints) provide language intelligence while JARVIS controls planning, execution boundaries, tools, memory, permissions, confirmations, and audit logging.

> **Important**: The Android app is **native Kotlin + Jetpack Compose** (Gradle), **not Flutter**.

---

## Architecture

```text
React 19 Web HUD (src/)     Native Android App (android/ — Kotlin + Compose)
         │                                    │
         └──────────────┬─────────────────────┘
                        ▼  HTTPS + Authorization: Bearer <token> + Idempotency-Key
┌─────────────────────────────────────────────────────────────────────────┐
│ Express Security Layer (server/app.ts)                                  │
│  Request ID · Security Headers · CORS Allowlist · Rate Limits · Zod     │
└───────────────────────────────────┬─────────────────────────────────────┘
                                    ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ AgentOrchestrator + AgentHarness (server/agent/)                        │
│  Prompt-Injection Scan · Max Steps · Authz · Confirmation Gate ·        │
│  Safe Retries · Verification · Output Secret Redaction · Audit Log      │
└───────┬───────────────────────┬──────────────────────┬──────────────────┘
        ▼                       ▼                      ▼
┌──────────────┐      ┌──────────────────┐    ┌──────────────────┐
│ ProviderMgr  │      │ ToolRegistry     │    │ MemoryService    │
│ - Gemini     │      │ - 14 Server      │    │ - Facts & Prefs  │
│ - Groq       │      │ - 6 Android      │    │ - Notes/Timers   │
│ - Local HTTP │      │   Contracts      │    │ - Tasks/Confirm. │
└──────────────┘      └──────────────────┘    │ - Session Owners │
                                              └──────────────────┘
```

See [documentation/implementation_matrix.md](documentation/implementation_matrix.md) and [docs/backend-architecture.md](docs/backend-architecture.md) for deep technical docs.

---

## Key Features

- **Provider-Independent LLM Layer**: Ordered selection, fallback, retries with exponential backoff, timeouts, SSE streaming, token usage tracking, and strict server-side API key isolation.
- **Dedicated Agent Harness**: Max-step limits, prompt-injection screening, tool allowlisting, Zod validation, confirmation enforcement, output secret redaction, and execution tracing.
- **20 Registered Tools**: 14 server-executable tools (datetime, weather, briefing, safe math, memory, notes, reminders, timers, device capabilities) and 6 explicit `android_contract` tools (app launch, contact lookup, call, SMS, WhatsApp send, device info).
- **Observability & Evaluation**: Redacted trace spans (`GET /api/observability/traces`), metrics (`GET /api/observability/metrics`), and a 12-case golden evaluation suite (`npm run eval`).
- **Native Android App (Nothing Phone ready)**:
  - Dark terminal HUD (`#000000` / `#0A0A0A` / `#00E5FF`) matching the web interface.
  - Hardware/Keystore-backed `EncryptedSharedPreferences` for device tokens.
  - Native STT/TTS (`en-IN`, `en-US`, `ta-IN`, `hi-IN`) with barge-in and audio focus.
  - Offline-first wake-word foreground service architecture (zero cloud audio streaming) with clean mic pause/resume handoff.
  - Scoped `AccessibilityService` (`scroll`, `back`, UI summary, verified WhatsApp send workflow).
  - Live `NetworkMonitor` reconnect handling and restart/pending-confirmation recovery.
- **Persistent Layered Memory (Schema v3)**: Atomic JSON writes + `.bak` recovery, persisted confirmations, and per-principal conversation ownership.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Backend | Node.js 22, Express 4, TypeScript 5.7, Zod 4, `dotenv`, `@google/genai`, Groq HTTP API |
| Web HUD | React 19, Vite 6, Tailwind CSS 4, Lucide icons, Web Speech API |
| Android | Kotlin 2.0.21, Jetpack Compose (BOM 2024.12.01), Material 3, OkHttp 4.12 + SSE, `kotlinx.serialization`, `androidx.security:security-crypto`, AGP 8.7.3, Gradle 8.11.1 |
| Testing & CI | Vitest 5, Supertest 7, JUnit 4 + MockWebServer, GitHub Actions (`.github/workflows/ci.yml`) |
| Deployment | Docker (`oven/bun:1.2-alpine` + `bun install --frozen-lockfile`), `docker-compose.yml` |

---

## Backend Setup

```bash
cp .env.example .env
# Edit .env — set SHARED_TOKEN, DEVICE_TOKENS, and optional LLM keys
npm install
npm run lint
npm test
npm run eval
npm run build
npm run dev       # development server
npm start         # production server (requires SHARED_TOKEN or DEVICE_TOKENS)
```

---

## Environment Configuration

All variables in `.env.example` are loaded via `dotenv/config` in `server.ts` and parsed/enforced in `server/config.ts`:

| Variable | Purpose | Default | Required |
|---|---|---|---|
| `APP_NAME` | Assistant display name returned by `/api/health` | `JARVIS` | No |
| `PORT` | Server listening port (`1`–`65535`) | `3000` | No |
| `HOST` | Server bind host | `0.0.0.0` | No |
| `DEFAULT_CITY` | Default weather & briefing city | `Chennai` | No |
| `INTENT_CONFIDENCE` | TF-IDF classifier confidence threshold (`0.1`–`0.99`) | `0.6` | No |
| `SHARED_TOKEN` | Primary Bearer token for web/admin clients | *(empty)* | **Yes in prod** (or `DEVICE_TOKENS`) |
| `DEVICE_TOKENS` | Comma-separated `deviceId:token` entries for Android | *(empty)* | **Recommended** |
| `CORS_ORIGINS` | Allowed browser origins (comma-separated, no wildcard on auth) | *(same-origin)* | No |
| `LLM_ENABLED` | Master switch for LLM calls | `false` | No |
| `LLM_PROVIDER_ORDER` | Provider fallback priority (`groq,gemini,local`) | `groq,gemini` | No |
| `LLM_TIMEOUT_MS` | Per-provider timeout (ms) | `25000` | No |
| `LLM_MAX_RETRIES` | Retry count on transient errors (`0`–`5`) | `2` | No |
| `GROQ_API_KEY` | Server-side Groq API key | *(empty)* | Only if using Groq |
| `GROQ_MODEL` | Groq model ID | `llama-3.3-70b-versatile` | No |
| `GEMINI_API_KEY` | Server-side Gemini API key | *(empty)* | Only if using Gemini |
| `GEMINI_MODEL` | Gemini model ID | `gemini-helium` | No |
| `LOCAL_LLM_URL` | Optional local OpenAI-compatible URL (metadata IPs blocked) | *(empty)* | No |
| `LOCAL_LLM_MODEL` | Model name for local endpoint | *(empty)* | No |
| `RATE_LIMIT_RPM` | General API requests/min | `60` | No |
| `LLM_RATE_LIMIT_RPM` | LLM requests/min | `15` | No |
| `DAILY_LLM_CAP` | Daily LLM cap per principal | `100` | No |
| `JARVIS_DATA_FILE` | Path to JSON persistence file | `data/jarvis-db.json` | No |
| `CONFIRMATION_TTL_MS` | Confirmation expiry window (ms) | `300000` | No |
| `IDEMPOTENCY_TTL_MS` | Replay-protection TTL (ms) | `600000` | No |
| `ALLOW_DEV_UNAUTHENTICATED` | Local dev bypass (forced `false` in production) | `false` | No |

> **Never commit `.env`.** `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), local DBs, build artifacts, APKs, and signing keys.

---

## Android APK Build Instructions

Requires **JDK 17+**, **Android SDK (API 35)**, and **Gradle 8.11.1+** (or Android Studio Ladybug+):

```bash
cd android
gradle wrapper --gradle-version 8.11.1    # once, if using CLI

# Run unit + MockWebServer E2E tests
./gradlew :app:testDebugUnitTest

# Build debug APK
./gradlew :app:assembleDebug

# Build unsigned release APK and place at project release path
./gradlew :app:assembleRelease
mkdir -p ../release/android
cp app/build/outputs/apk/release/app-release-unsigned.apk ../release/android/JARVIS-release.apk
```

For installable signed release APKs, configure a local release signing keystore (never committed to Git).

---

## Installation on a Physical Android Phone (Nothing Phone)

```bash
adb devices
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
# Or for a signed release APK:
# adb install -r release/android/JARVIS-release.apk
```

1. Open **JARVIS → VOICE** tab.
2. Enter your backend **HTTPS URL** (e.g., Tailscale HTTPS or Cloudflare Tunnel — **do not use `localhost` on a physical phone**).
3. Paste the phone's `DEVICE_TOKENS` value (stored in Android Keystore `EncryptedSharedPreferences`).
4. Open **PERM** tab to grant Microphone, Contacts, Notifications, optional Accessibility Service, and set **Battery → Unrestricted** on Nothing OS.

See [android/E2E_VALIDATION_REPORT.md](android/E2E_VALIDATION_REPORT.md) for the physical-device testing checklist.

---

## Security Considerations

- **No secrets in clients**: `GROQ_API_KEY`, `GEMINI_API_KEY`, `SHARED_TOKEN`, and `DEVICE_TOKENS` stay strictly server-side.
- **Fail-closed production**: Missing auth tokens abort production startup (`validateConfig`).
- **HTTPS enforced on Android release builds** via `network_security_config.xml` (cleartext allowed only for `10.0.2.2`/`127.0.0.1`/`localhost` in debug).
- **Confirmation gates**: Calls, SMS, and WhatsApp sends require explicit, single-use, argument-bound user confirmation.
- **Prompt-injection & output redaction**: Screened and redacted inside `AgentHarness` and `SafeLogger`.
- **Safe logging**: Tokens, API keys, passwords, and phone numbers are redacted before logging.
