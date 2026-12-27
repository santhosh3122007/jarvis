# Viva questions

1. **What is JARVIS?** A FastAPI assistant that understands commands through rules, a local ML classifier, and optional LLM fallback.
2. **Why use FastAPI?** It provides typed request models, OpenAPI documentation, async support, and lightweight HTTP routing.
3. **What is the message-processing order?** Rules, then the ML classifier, then optional LLM fallback.
4. **Why place rules first?** Rules handle exact high-confidence commands quickly without model or network cost.
5. **What is TF-IDF?** It represents text by weighted word or character features while reducing the influence of very common terms.
6. **Why Logistic Regression?** It is fast, interpretable for a small dataset, supports probability estimates, and works well as a baseline classifier.
7. **Why include character n-grams?** They improve robustness to spelling variations and simple Tanglish phrases.
8. **How is confidence handled?** The classifier compares the highest probability with `INTENT_CONFIDENCE`, defaulting to 0.6.
9. **What does unknown mean?** No intent crossed the threshold, so JARVIS does not execute that intent.
10. **How are slots extracted?** Regular expressions extract time, app, contact, name, and note text.
11. **How are missing slots handled?** The intent response returns a short follow-up requesting the required value.
12. **How does the LLM fallback work?** It is gated by `LLM_ENABLED`; Groq is attempted first and Gemini second.
13. **Why is LLM disabled by default?** To keep the app functional locally without API keys or network dependency.
14. **How are provider failures handled?** HTTP and response errors are caught and fallback continues to the next provider or local echo/unknown behavior.
15. **What database is used?** SQLite through SQLAlchemy for local memory and unknown messages.
16. **How does authentication work?** The shared secret is compared against `X-Jarvis-Token` when `SHARED_TOKEN` is configured.
17. **Is `/health` authenticated?** No. It is intentionally public for liveness checks.
18. **Why store unknown messages?** They become candidates for retraining the classifier.
19. **How is the model retrained?** Add labeled rows to the CSV and run `python -m backend.ai_engine.train`.
20. **What are the main limitations?** Regex slot parsing, a small training set, no HTTPS in the standalone server, absent mobile sources in this checkout, and unverified device integrations.
