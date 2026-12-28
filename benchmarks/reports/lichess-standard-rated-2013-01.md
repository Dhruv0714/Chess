# Chess model evaluation

- **Dataset:** `lichess_db_standard_rated_2013-01.pgn.zst`
- **Games with results:** 121,332
- **Sampling population:** all eligible mainline positions in those games
- **Positions sampled:** 1,000
- **Sampling:** uniform reservoir sample of mainline positions, seed 42
- **Device / batch size:** MPS / 32

| Model | Policy top-1 | Policy top-5 | Value MAE | Value RMSE | Positions/s |
|---|---:|---:|---:|---:|---:|
| gm_model_v1.pth | 35.6% | 72.1% | 0.8526 | 0.9075 | 3626.50 |
| gm_model_v2.pth | 39.8% | 74.9% | 0.8347 | 0.8993 | 4192.31 |
| gm_model_v3.pth | 22.9% | 56.2% | 1.0135 | 1.3818 | 4506.93 |

## Interpretation

On this sample, v2 predicted the recorded human move most accurately and had the
lowest value error. This measures move prediction and game-outcome estimation,
not playing strength or Elo.

This is exploratory data: the Lichess dataset is from 2013 and includes a broad
range of ratings, while the model's training data may have a different
distribution. The throughput numbers are hardware-dependent. Do not claim
statistical significance or an engine rating from this one sample.
