# Test report

## Backend

Run:

```powershell
python -m pytest backend/tests -q
```

Result: **26 passed**. Warnings: the Starlette test client deprecation warning and SQLAlchemy UTC default deprecation warning.

## Flutter

No `mobile/`, `flutter` project, or Flutter test suite exists in this checkout. Flutter tests could not be run.

## Classifier evaluation

- Model: word and character TF-IDF features + Logistic Regression
- Held-out accuracy: **90.77%**
- 5-fold cross-validation: **86.15%** (+/- 5.36%)
- Training rows: 250+ varied English and Tanglish examples
- Confidence threshold: `0.6`
- Test coverage: 20 intent phrasing parameters, missing-slot follow-up, unknown fallback, health, authentication, and provider fallback

Retrain with:

```powershell
python -m backend.ai_engine.train
```
