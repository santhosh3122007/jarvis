# Known limitations

- This checkout is a backend and classifier project; Flutter, Android, APK, wake word, and device-control sources are absent.
- Weather, briefing, alarm execution, app launch, call execution, and music control are not complete device tools; some commands receive informational or stub responses.
- The rules use exact patterns and the ML model is a small local dataset; speech recognition noise can reduce accuracy.
- Slot extraction uses regex and is not a full parser. Names and app/contact boundaries may be ambiguous.
- The LLM fallback is optional and no provider guarantee is made for availability or privacy.
- SQLite does not provide multi-user isolation or a production authentication system.
- CORS is permissive unless restricted by environment configuration.
- The backend HTTP endpoint is not HTTPS on its own; use a trusted local network or a production reverse proxy.
- Unknown-message logging stores content locally and should be reviewed for personal data before sharing or retraining.
- The classifier evaluation is a small held-out split and must not be treated as a real-world field benchmark.
- The Android battery, notification, foreground-service, and risky-action behavior was not executable in this checkout and is untested.
