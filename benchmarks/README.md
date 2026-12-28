# Model evaluation

Compare checkpoints on a PGN made from games or positions that were **not** used
to train the models:

```bash
.venv/bin/python -m benchmarks.evaluate_pgn /path/to/held-out-games.pgn \
  --max-positions 1000 \
  --output benchmarks/reports/evaluation-results.md
```

By default, the script evaluates `gm_model_v1.pth`, `gm_model_v2.pth`, and
`gm_model_v3.pth` on the same reproducibly sampled positions. Use `--models`
to select checkpoints and `--seed` to change the sample. The output extension
selects the format: `.md` creates a Markdown report and `.json` creates JSON.

The report includes:

- **Policy top-1/top-5 accuracy**: whether the played PGN move ranks among the
  model's highest-logit moves.
- **Value MAE/RMSE**: error between the model's side-to-move outcome estimate
  and the game's final result (`-1` loss, `0` draw, `+1` win).
- **Positions/second**: feature extraction and batched inference throughput
  (checkpoint loading is excluded).

These are held-out move-prediction and outcome-estimation metrics, **not an
engine Elo rating**. Keep the PGN separate from training data and report its
source, size, and test setup alongside any resume claims. For a playing-strength
rating, run controlled matches against a fixed opponent with a documented
time/simulation budget and enough games for a meaningful estimate.

Run the focused tests with:

```bash
.venv/bin/python -m unittest discover -s tests
```
