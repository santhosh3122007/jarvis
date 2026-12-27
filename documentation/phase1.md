# Phase 1: FastAPI skeleton

## What
A runnable FastAPI backend with `/health`, `/chat`, CORS, environment configuration, request schemas, and basic authentication support.

## Why
This establishes a small, testable API boundary before adding rules, tools, memory, or cloud AI.

## How to run
1. Create or activate a Python virtual environment.
2. Install `backend/requirements.txt`.
3. Copy `.env.example` to `.env` and set `SHARED_TOKEN`.
4. Run `python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload`.

## How to test
Run `python -m pytest backend/tests -q`.

The `/chat` endpoint currently returns a hardcoded echo and `/health` confirms the backend is alive.
