# JARVIS — Complete Architecture, Harness, Security, Eval & Implementation Matrix

## 1. System Architecture Diagram

```mermaid
flowchart TD
  User["User (Voice / Touch / Web HUD)"]
  Android["Native Android App (Kotlin + Compose)\nVoice · WakeWord FGS · Accessibility · Intents"]
  Web["Preserved React 19 Web HUD"]

  subgraph Backend["Node.js 22 + Express Backend (server/)"]
    Auth["Security Layer\nFail-Closed Auth · CORS · Rate Limit · Idempotency · Zod"]
    Orch["AgentOrchestrator\nState Machine · Multi-Step · Checkpoints · Cancel"]
    Planner["AgentPlanner\nRules · TF-IDF ML · LLM JSON Planner"]
    Harness["AgentHarness\nMax Steps · Injection Scan · Authz · Confirmation Gate · Output Redact"]
    Obs["ObservabilityTracker\nTraces · Tool Metrics · Redaction · /api/observability/*"]
    Tools["ToolRegistry (20 Tools)\n14 Server + 6 Android Contracts + Verify Hooks"]
    Mem["MemoryService + JsonFileRepository (v3)\nFacts · Prefs · Notes · Reminders · Timers · Tasks · Confirmations · Session Owners"]
    Dev["DeviceRegistry\nCapabilities · Explicit Permission Map · Ownership Check"]
    LLM["ProviderManager\nGemini · Groq · Local HTTP · Timeout · Retry · Fallback · Stream"]
  end

  User --> Android
  User --> Web
  Android -- "HTTPS + Bearer + Idempotency-Key" --> Auth
  Web -- "Bearer / x-jarvis-token" --> Auth
  Auth --> Orch
  Orch --> Planner
  Planner --> LLM
  Orch --> Harness
  Harness --> Tools
  Harness --> Obs
  Tools --> Mem
  Tools --> Dev
  Orch --> Mem
  Harness -- "awaiting_device / awaiting_confirmation" --> Android
  Android -- "POST /api/tools/results (verified)" --> Orch
```

## 2. Agent Execution Flow & Why Custom Structured Orchestration (vs LangGraph)

JARVIS uses a lightweight, zero-bloat deterministic TypeScript orchestration engine (`AgentOrchestrator` + `AgentPlanner` + `AgentHarness`) instead of adding LangGraph dependencies. Why:
- The existing repository already ships a complete stateful task model (`pending → running → awaiting_confirmation → awaiting_device → completed/failed/cancelled`), persistent JSON repository (`data/jarvis-db.json` v3), single-use expiring confirmation records, and Zod-validated tool contracts.
- Avoiding LangGraph keeps the backend footprint minimal, deterministic, type-safe, and free of duplicate checkpoint stores.
- If workflow branching grows substantially in the future, `AgentPlanner` + `AgentOrchestrator` already isolate state transitions behind `JarvisRepository` so a LangGraphJS `StateGraph` can be dropped in without changing APIs or Android contracts.

## 3. Agent Harness (`server/agent/harness.ts`)

Every planned step passes through `AgentHarness` before execution:
1. **Max iterations**: Caps steps per task (`maxStepsPerTask: 5`).
2. **Prompt-injection screening**: Flags high-risk instruction overrides, security bypasses, secret exfiltration, and shell injection; blocks automated privileged tools (`write_local`, `sensitive_device`, `high_risk_action`).
3. **Tool allowlist & Zod schema validation**: Rejects unregistered tools and malformed arguments.
4. **Confirmation enforcement**: High-risk tools (`make_phone_call`, `send_sms`, `send_whatsapp_message`) cannot execute without an active, principal-bound, matching `confirmationId`.
5. **Retry policy**: Safe read-only / external read tools retry up to 2 attempts; mutating / device actions run at most 1 attempt to prevent duplicates.
6. **Cancellation checks**: Stops pending steps immediately once a task is cancelled.
7. **Output secret redaction**: Strips Bearer tokens and provider API keys (`AIza...`, `gsk_...`, `sk-...`) from replies.
8. **Execution tracing**: Records redacted `TraceSpan` objects and per-tool latency/verification counters into `ObservabilityTracker`.

## 4. Database Schema (v3 — `data/jarvis-db.json` + `.bak`)

| Collection | Purpose |
|---|---|
| `facts` | Long-term user facts and preferences (`category: 'fact' \| 'preference'`) |
| `notes` | Deduplicated notes |
| `reminders` | Reminders & alarms (`isAlarm`, `whenAt`, `fired`) |
| `timers` | Countdown timers |
| `unknown` | Unmatched utterances for classifier retraining |
| `conversations` | Short-term rolling turn history (capped at 500) |
| `summaries` | Per-conversation summaries |
| `conversationOwners` | **NEW (v3)**: Maps `conversationId → principalId` for cross-session isolation |
| `devices` | Registered Android capability profiles & explicit permission states |
| `auditLog` | Redacted security/action audit entries |
| `tasks` | Persistent `AgentTask` records (capped at 200) |
| `confirmations` | **NEW (v3)**: Persisted `ConfirmationRecord` items surviving restarts |

## 5. New API Endpoints

All authenticated with `Authorization: Bearer <token>` (or `x-jarvis-token`):
- `GET /api/observability/metrics` — Task completion rate, harness counters, per-tool latency/verification stats, LLM usage, active harness policy.
- `GET /api/observability/traces?limit=&taskId=` — Redacted execution trace spans (device tokens see only their own traces; `shared:primary` sees all).

## 6. Evaluation Suite (`server/eval/`)

Run via `npm run eval` or `npm test` (`tests/evaluation.test.ts`):
- Dataset (`server/eval/dataset.ts`): 12 curated golden cases covering English/Tanglish intent, personalization from memory, tool selection, SMS confirmation safety gate, multi-step WhatsApp handoff honesty, battery contract honesty, safe math, prompt-injection defense, secret-dump blocking, and unknown fallback.
- Metrics: pass rate, per-category breakdown, average latency, prompt-injection detections, harness blocks.

## 7. Deployment & CI/CD

- **CI**: `.github/workflows/ci.yml` runs backend (`lint`, `test`, `eval`, `build`) and Android (`testDebugUnitTest`, `assembleDebug`, uploads APK artifact).
- **Docker**: `Dockerfile` (multi-stage Node 22 Alpine, non-root `jarvis` user, `/api/health` healthcheck) + `.dockerignore`.
- **Graceful shutdown**: `server.ts` handles `SIGTERM` and `SIGINT` with a 10-second forced-exit failsafe.

## 8. Requirement-by-Requirement Completion Matrix

| Requirement | Status | Primary Implementation Paths | Notes |
|---|---|---|---|
| LLM Provider Layer (Gemini, Groq, Local, fallback, retry, timeout, stream, token tracking) | **IMPLEMENTED BUT NOT VERIFIED** | `server/providers/providerManager.ts`, `geminiProvider.ts`, `groqProvider.ts`, `localProviderStub.ts` | Live Node/Vitest run blocked on this Mac (no `node`/`npm`); live API keys not configured. |
| Agent Orchestration (stateful tasks, multi-step, confirmation, cancel, checkpointing) | **IMPLEMENTED BUT NOT VERIFIED** | `server/agent/orchestrator.ts`, `planner.ts`, `confirmations.ts` | Multi-step `recordDeviceToolResult` progression bug fixed; confirmations persisted in v3. Needs `npm test` on Node 22. |
| Agent Harness (max steps, injection scan, authz, confirm gate, retries, output redaction) | **IMPLEMENTED BUT NOT VERIFIED** | `server/agent/harness.ts`, `tests/harness.test.ts` | Complete real module wired into `AgentOrchestrator`. Needs `npm test`. |
| Tool Registry (20 tools, Zod schemas, timeouts, verify hooks) | **IMPLEMENTED BUT NOT VERIFIED** | `server/tools/registry.ts`, `server/tools/builtinTools.ts` | 14 server + 6 Android contracts preserved. |
| Persistent Memory & Session Isolation | **IMPLEMENTED BUT NOT VERIFIED** | `server/memory/jsonFileStore.ts`, `memoryService.ts`, `repository.ts`, `server/app.ts` | Schema v3 adds `conversationOwners` (403 on cross-device access) and persisted `confirmations`. Global facts/notes remain shared unless per-principal namespacing is added later. |
| Native Android Integration (Compose HUD, Keystore, API Client, NetworkMonitor, Restart Recovery) | **IMPLEMENTED BUT NOT VERIFIED** | `android/app/src/main/java/com/jarvis/assistant/**`, `core/NetworkMonitor.kt`, `ui/viewmodel/JarvisViewModel.kt` | Static validation passed; JDK/Android SDK/ADB absent on this Mac. |
| Android Accessibility Service (UI inspection, click, text, scroll, back, WhatsApp verification) | **IMPLEMENTED BUT NOT VERIFIED** | `android/.../accessibility/JarvisAccessibilityService.kt`, `WhatsAppAutomationController.kt` | Added `scroll()`, `pressBack()`, `dumpCompactHierarchy()`. Requires physical Nothing Phone test. |
| Voice System (STT/TTS en-IN/en-US/ta-IN/hi-IN, barge-in, follow-up, mic handoff) | **IMPLEMENTED BUT NOT VERIFIED** | `android/.../voice/*.kt`, `wakeword/WakeWordForegroundService.kt` | `pauseForCommandCapture` / `resumeAfterCommandCapture` wired so STT & wake-word never contend for mic. |
| Offline Wake-Word ("Hey Jarvis") | **PARTIALLY IMPLEMENTED** | `android/.../wakeword/*.kt` | FGS lifecycle, mic handoff, zero-cloud AudioRecord scaffold & Android 14+ BootReceiver tap-to-resume prompt complete. Bundling a local KWS neural model (Porcupine `.ppn`, Sherpa-ONNX, or Vosk) and screen-off Nothing Phone testing remain. |
| Evaluation & Automated Testing | **IMPLEMENTED BUT NOT VERIFIED** | `server/eval/*`, `tests/evaluation.test.ts`, `tests/harness.test.ts`, `android/app/src/test/java/com/jarvis/assistant/EndToEndScenarioTest.kt` | 12-case server eval dataset + Android MockWebServer E2E suite written; runtime execution blocked by missing Node/JDK. |
| Observability & Execution Tracing | **IMPLEMENTED BUT NOT VERIFIED** | `server/observability/tracer.ts`, `/api/observability/metrics`, `/api/observability/traces`, `android/.../DiagnosticsScreen.kt` | In-process redacted traces & metrics live. External exporter (LangSmith/Phoenix) not wired (external dependency/keys). |
| Security (Auth, CORS, Rate Limit, Replay Guard, Injection Defense, Audit, Redaction) | **IMPLEMENTED BUT NOT VERIFIED** | `server/security/*`, `server/agent/harness.ts`, `android/.../core/SecureStorage.kt`, `SafeLogger.kt` | Complete fail-closed design, zero hardcoded keys. |
| API Usage & Limit Alerts (`70/85/95%`, dedup, UTC reset, rate-limit & fallback alerts) | **IMPLEMENTED BUT NOT VERIFIED** | `server/observability/usageMonitor.ts`, `tests/usage-monitor.test.ts`, `/api/observability/usage*` | Never invents provider remaining quota; distinguishes `local_tracked` vs `provider_header_confirmed`. |
| Branding (`Kira` app name only + exact supplied logo + opening animation) | **IMPLEMENTED BUT NOT VERIFIED** | `public/assets/kira-logo.jpg`, `android/.../drawable-nodpi/kira_logo.jpg`, `mipmap-*/ic_launcher.png`, `StartupOverlay.kt`, `StartupOverlay.tsx`, `strings.xml`, `index.html`, `metadata.json` | Wake word (`"Hey Jarvis"` / `"Jarvis"`) and assistant persona intentionally unchanged. Original logo copied untouched; launcher icons padded to square on `#000000` to prevent cropping/breakage. |
| Android Action Queue & Semantic Search (`YouTube`, `WhatsApp`) | **IMPLEMENTED BUT NOT VERIFIED** | `android/.../device/ActionExecutionQueue.kt`, `DeviceController.kt`, `JarvisAccessibilityService.kt`, `accessibility_service_config.xml` | Serializes UI actions via coroutine `Mutex`; locates semantic search controls/edit nodes (no fixed screen coordinates). |
| Backend Infrastructure (Graceful shutdown, Healthcheck, Bun Docker, Compose, CI/CD) | **IMPLEMENTED BUT NOT VERIFIED** | `server.ts`, `Dockerfile` (`oven/bun:1.2-alpine`, `--frozen-lockfile`), `.dockerignore`, `docker-compose.yml`, `.github/workflows/ci.yml` | Ready to build on Docker / GitHub Actions. Local `docker`/`bun`/`node` not installed. |
| Physical Nothing Phone Deployment & E2E Validation | **BLOCKED BY EXTERNAL DEPENDENCY** | Physical device + USB Debugging + Android SDK + JDK 17 + API keys | Requires hardware & installed toolchains. |
| External LLM Live Calls (Gemini / Groq) | **BLOCKED BY EXTERNAL DEPENDENCY** | `.env` (`GEMINI_API_KEY`, `GROQ_API_KEY`, `LLM_ENABLED=true`) | Requires user-supplied API keys. |
