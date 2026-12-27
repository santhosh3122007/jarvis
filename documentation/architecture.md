# JARVIS architecture overview

## Runtime flow

A client sends a message and the shared-token header to FastAPI. The chat route first checks deterministic rules, then the saved scikit-learn intent model, extracts regex slots, and optionally calls a configured Groq or Gemini provider.

```mermaid
flowchart TD
    A[Chat request] --> B[Shared-token dependency]
    B --> C[Rules]
    C -->|Match| R[Direct response]
    C -->|No match| D[Intent classifier]
    D -->|Confidence >= threshold| E[Slot extraction]
    E -->|Missing slot| F[Short follow-up]
    E -->|Complete| G[Local intent response]
    D -->|Below threshold / unknown| H{LLM enabled?}
    H -->|Yes| I[Groq, then Gemini]
    H -->|No| J[Unknown response]
    I -->|Failure| J
    J --> K[SQLite unknown_messages]
```

## Components

- `backend/main.py`: FastAPI application and CORS setup.
- `backend/api/routes.py`: health and chat endpoints plus token enforcement.
- `backend/ai_engine/rules.py`: exact deterministic replies.
- `backend/ai_engine/train.py`: TF-IDF/Logistic Regression training and evaluation.
- `backend/ai_engine/classifier.py`: model loading and intent prediction.
- `backend/ai_engine/slots.py`: regex slot extraction and follow-ups.
- `backend/ai/provider.py`: existing Groq/Gemini HTTP adapters.
- `backend/database.py`: SQLite memory and unknown-message logging.

## External boundaries

Groq and Gemini are optional. The default path is fully local for rules and ML. No Flutter, Android bridge, or APK files exist in the current checkout.
