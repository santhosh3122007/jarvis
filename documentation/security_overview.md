# Security overview

## Current controls

- `.env` is ignored by Git and contains local secrets.
- API keys and passwords are read from environment settings, not Python literals.
- `/chat` enforces `X-Jarvis-Token` when `SHARED_TOKEN` is configured.
- `/health` is public by design.
- Unknown chat messages are stored locally in SQLite for later training.
- Call actions in the current backend only identify the contact and request confirmation text; no phone bridge or automatic call action exists.

## Whitelisting and confirmations

No laptop/Android tool registry or risky-action whitelist exists in this checkout, so the later claims of device-action confirmation cannot be verified. For future integrations, confirmation must remain in the UI and the backend must not execute a call, message, shell command, or automation without explicit approval.

## Secret handling

Do not put real API keys in source, `.env.example`, screenshots, or commit messages. Rotate a key immediately if it is exposed. The local `.env` file and Android signing files are ignored.

## Audit status

The initial Git history contained no real API key or password. The root commit did contain a generated `model.joblib`; it is now removed from Git tracking. No keystore or `key.properties` was found.
