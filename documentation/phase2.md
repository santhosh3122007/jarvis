# Phase 2: AI provider routing

## What
The `/chat` endpoint can now use Groq or Gemini, with automatic fallback to the echo response if providers are not configured or fail.

## Provider order
1. Groq, when `GROQ_API_KEY` and `GROQ_MODEL` are set.
2. Gemini, when `GEMINI_API_KEY` and `GEMINI_MODEL` are set.
3. Local echo response.

## Configuration
Copy `.env.example` to `.env`, set `SHARED_TOKEN`, and optionally configure one or both providers.

Example Groq model configuration:

```dotenv
GROQ_API_KEY=your-key
GROQ_MODEL=llama-3.3-70b-versatile
```

Example Gemini model configuration:

```dotenv
GEMINI_API_KEY=your-key
GEMINI_MODEL=gemini-2.5-flash
```

## Behavior
Provider requests have a 30-second timeout. The endpoint tries providers in order and falls back to `JARVIS received: <message>` if all providers fail.

## Test
Run:

```powershell
python -m pytest backend/tests -q
```
