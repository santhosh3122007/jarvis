# Intent classifier evaluation

## Model

- TF-IDF word and character n-grams
- Logistic Regression
- Training data: `backend/ai_engine/data/intents.csv`
- Model: `backend/ai_engine/model.joblib`

## Evaluation

- Held-out accuracy: **90.77%**
- 5-fold cross-validation: **86.15%** (+/- 5.36%)

The held-out confusion matrix from the training run is retained in the training command output. Retrain after adding new phrases with:

```powershell
python -m backend.ai_engine.train
```

## Test coverage

The API test suite includes 20 varied English and Tanglish intent phrases, plus unknown-message fallback and missing-slot follow-up checks.
