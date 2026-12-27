# JARVIS AI Agent Brain & Backend Architecture

## Architecture Flow

```text
Web (React/Vite) / Android (Kotlin + Compose)
                   │
                   ▼  HTTPS + Bearer / x-jarvis-token + X-Request-Id
  ┌──────────────────────────────────────────────────────────┐
  │ Express Security Layer (server/app.ts)                   │
  │  Request ID → Security Headers → CORS Allowlist → 64kb   │
  │  JSON → Fail-Closed Auth → Rate Limits → Zod Validation  │
  └───────────────────────────┬──────────────────────────────┘
                              ▼
  ┌──────────────────────────────────────────────────────────┐
  │ Agent Orchestrator (server/agent/orchestrator.ts)        │
  │  Context → Intent/Plan → Validate → Confirm Gate →       │
  │  Execute (safe retry) → Verify → Persist Task → Respond  │
  └──────┬────────────────────┬──────────────────────┬───────┘
         │                    │                      │
         ▼                    ▼                      ▼
  ┌──────────────┐   ┌─────────────────┐   ┌──────────────────┐
  │ AgentPlanner │   │ ToolRegistry    │   │ MemoryService    │
  │ - Slot loop  │   │ - 14 Server     │   │ - Facts & Prefs  │
  │ - Rules      │   │ - 6 Android     │   │ - Notes/Reminders│
  │ - TF-IDF ML  │   │   Contracts     │   │ - Timers/History │
  │ - LLM JSON   │   │ - Timeout/Verify│   │ - Tasks/Summaries│
  └──────┬───────┘   └────────┬────────┘   └────────┬─────────┘
         ▼                    ▼                     ▼
  ┌──────────────┐   ┌─────────────────┐   ┌──────────────────┐
  │ ProviderMgr  │   │ DeviceRegistry  │   │ JsonFileRepo     │
  │ - Groq       │   │ - Capabilities  │   │ - Atomic writes  │
  │ - Gemini SDK │   │ - Explicit Perm │   │ - .bak recovery  │
  │ - Local HTTP │   │   Ownership Chk │   │ - v2 Schema Mig. │
  └──────────────┘   └─────────────────┘   └──────────────────┘
```

## API Endpoints

All endpoints except `GET /api/health` (`GET /health`) require `Authorization: Bearer <token>` (or legacy `x-jarvis-token`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Sanitized health, provider status, aggregate usage stats, auth flag, tool count (`20`) |
| POST | `/api/chat` | Main chat + agent pipeline (legacy + `schemaVersion: 1`, `taskId`, `steps`) |
| POST | `/api/chat/stream` | SSE streaming LLM responses (`start`, `delta`, `done`, `error`) |
| POST | `/api/llm` | Direct LLM completion/stream (`LLM_ENABLED` enforced; no fake echo) |
| POST | `/api/agent/tasks` | Create orchestrated agent task (supports `Idempotency-Key`) |
| GET | `/api/agent/tasks` | List caller's persisted tasks |
| GET | `/api/agent/tasks/:taskId` | Fetch task state, steps, and verification results |
| POST | `/api/agent/tasks/:taskId/cancel` | Cancel pending/awaiting task & reject its open confirmations |
| GET | `/api/tools` | Tool registry catalog (`id`, `name`, JSON schemas, permission levels) |
| POST | `/api/tools/execute` | Validated tool execution (enforces confirmation + tool/arg binding + idempotency) |
| POST | `/api/tools/results` | Native Android callback reporting device execution + verification (deviceId-bound) |
| GET | `/api/confirmations` | List caller's pending confirmation requests |
| POST | `/api/confirmations/:id/respond` | Approve/reject single-use expiring confirmation |
| POST | `/api/devices/register` | Register Android device capabilities & explicit permission states |
| PATCH | `/api/devices/:deviceId/permissions` | Update Android permission statuses (ownership-checked) |
| GET | `/api/devices` | List registered devices |
| GET | `/api/memory` | Read facts, preferences, notes, reminders, timers, unknown log |
| GET | `/api/memory/search?q=&limit=` | Relevance search across facts & conversation history |
| POST/DELETE | `/api/memory/facts` / `/:key` | Upsert or delete fact/preference (key validated) |
| POST/DELETE | `/api/memory/notes` / `/:id` | Create or delete note (deduplicated) |
| POST/DELETE | `/api/memory/reminders` / `/:id` | Create or delete reminder/alarm |
| GET/POST/DELETE | `/api/memory/timers` / `/:id` | List, create, or cancel timer |
| GET/POST/DELETE | `/api/conversations/:conversationId/history` / `/summary` / `/` | Read turns + summary, save summary, or clear conversation |
| DELETE | `/api/memory/unknown` | Clear unknown utterance retraining log |
| DELETE | `/api/memory` | Clear user memory stores |
| GET | `/api/audit?limit=` | Read recent redacted audit log entries |
| GET | `/api/observability/metrics` | Task completion rate, harness counters, per-tool metrics, LLM usage & policy |
| GET | `/api/observability/traces?limit=&taskId=` | Redacted execution trace spans (principal-scoped for device tokens) |
| GET | `/api/observability/usage` | API usage, tokens, rate-limit/fallback alerts & `local_tracked` vs `provider_header_confirmed` status |
| POST | `/api/observability/usage/preferences` | Configure alert thresholds (default `70/85/95%`) and notification flags |
| POST | `/api/observability/usage/alerts/:id/ack` | Acknowledge a usage/limit alert |

See also [`documentation/implementation_matrix.md`](../documentation/implementation_matrix.md) for the Mermaid architecture diagram, Agent Harness rules, v3 database schema, evaluation suite, CI/CD, and completion matrix.

## Registered Tools (20)

**Server-executable (14):**
`get_datetime`, `weather_lookup`, `daily_briefing`, `calculate_math`, `save_memory` (verified), `retrieve_memory`, `search_conversation_history`, `create_reminder` (verified), `cancel_reminder` (verified), `create_timer`, `cancel_timer`, `create_note` (verified), `retrieve_notes`, `lookup_device_capabilities`.

**Android Contracts (6 — never faked on web):**
`open_app`, `lookup_contact` (`READ_CONTACTS`), `make_phone_call` (confirm required), `send_sms` (confirm required), `send_whatsapp_message` (confirm required), `read_device_info`.
