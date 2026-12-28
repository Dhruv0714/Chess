# Chess Project: Detailed Explanation

This document explains how the chess application, neural network, search
algorithm, training workflow, and evaluation scripts fit together.

## Project overview

The project is a browser-based chess game with an optional neural-network
opponent. It has four main parts:

1. A JavaScript frontend displays the board and manages the user interaction.
2. `chess.js` validates moves and tracks the browser game's state.
3. A Flask backend receives a position and returns an AI move.
4. A PyTorch model and Monte Carlo Tree Search (MCTS) select that move.

The system combines learned move preferences with search. It is an experimental
project; its checkpoints do not have a validated Elo rating.

## What happens during a turn

When the human makes a move:

1. The frontend asks `chess.js` whether the move is legal.
2. The browser updates its game state.
3. If the AI is enabled and it is Black's turn, the frontend sends the current
   position to the backend as a FEN string.
4. The Flask route `/api/brain` parses the FEN using `python-chess`.
5. The backend encodes the board, evaluates it with the neural network, and
   searches candidate legal moves using MCTS.
6. The API returns the chosen start and destination squares.
7. The frontend animates the AI move and redraws the board.

The frontend and backend each use a chess library for rules. The JavaScript
does not implement the complete chess ruleset itself.

## Neural-network input

The board is converted into an `18 x 8 x 8` numeric tensor. Its planes encode:

- Six piece types belonging to the side to move.
- Six piece types belonging to the opponent.
- Which color is to move.
- The four castling rights.
- The en-passant target square when a legal en-passant capture exists.

Piece planes are oriented from the current side's perspective, so the active
side's pieces use a consistent orientation whether White or Black is moving.

## Neural-network architecture

`chess_engine/model.py` defines `ChessNet`:

- An initial convolution maps the 18 input planes to 128 feature channels.
- Ten residual blocks refine those features. Each block contains convolution,
  batch normalization, ReLU activation, and a skip connection.
- A **policy head** produces 4,096 logits, representing every
  from-square/to-square pair. During play, the backend only uses logits for
  legal moves.
- A **value head** produces one value in `[-1, 1]` using a `tanh` output.

The value is from the perspective of the side to move: positive favors that
side, negative favors its opponent, and a value near zero is approximately
even. This is a game-outcome estimate, not a Stockfish-style centipawn score.

## MCTS and the meaning of terminal output

The search implementation is in `chess_engine/search.py`.

1. The policy head assigns prior probabilities to the legal moves.
2. PUCT selection balances high-prior moves with moves that have received
   fewer visits.
3. The value head evaluates a newly reached position.
4. MCTS backs the value up the tree, changing its sign at each turn because
   the perspective alternates.
5. After the configured simulations, the engine chooses the root move with
   the most visits.

The API uses 1,000 simulations by default. Root Dirichlet noise is enabled by
the current search defaults, so the search can vary between otherwise
identical runs.

The terminal log reports moves in a form such as:

```text
d7d6: visits=336, Q=-0.045, prior=0.342
```

- **Visits (`336`)**: MCTS selected this move's subtree 336 times.
- **Q (`-0.045`)**: the average backed-up estimate from the perspective of the
  player choosing this move. It is slightly negative and close to even; it is
  not a 4.5% loss probability.
- **Prior (`0.342`)**: before search, the policy network assigned this move
  about 34.2% of its probability among legal moves.

This is supervised learning from recorded games combined with search. It is
not a complete AlphaZero-style self-play and reinforcement-learning system.

## Training workflow and checkpoints

The notebook `notebooks/ChessNN&MCTS.ipynb` demonstrates the training
workflow:

1. Read chess games from PGN.
2. Convert positions into feature tensors.
3. Use the move played in the PGN as the policy target.
4. Use the final result of the game as the value target, from the perspective
   of the side to move at each position.
5. Train the policy and value heads with PyTorch.

The notebook has data and output paths that need to be configured for the
machine running it. The complete training dataset is not bundled with the
application.

The `models/` folder contains three checkpoints:

- `gm_model_v1.pth`
- `gm_model_v2.pth`
- `gm_model_v3.pth`

The current Flask application loads `gm_model_v1.pth` by default. The other
checkpoints can be compared using the evaluation script.

## Evaluation report

`benchmarks/evaluate_pgn.py` compares checkpoints on positions sampled from
completed games in a PGN. It includes White wins, Black wins, and draws. The
same reproducible sample is evaluated against each checkpoint.

The metrics mean:

- **Policy top-1 accuracy:** the percentage of positions where the move
  recorded in the PGN was the model's highest-ranked move.
- **Policy top-5 accuracy:** the percentage where the recorded move appeared
  among the model's five highest-ranked moves.
- **Value MAE/RMSE:** the average error between the model's value estimate and
  the eventual game result (`-1` loss, `0` draw, `+1` win) from the current
  side's perspective. Lower is better.
- **Positions/second:** approximate feature-extraction and inference
  throughput. It depends on hardware and system load and is not a chess
  strength score.

These are move-prediction and outcome-estimation metrics, not win rate or Elo.
A model can choose a reasonable move different from the human move and still
count as incorrect for top-1/top-5.

The saved report
[`benchmarks/reports/lichess-standard-rated-2013-01.md`](benchmarks/reports/lichess-standard-rated-2013-01.md)
uses a fixed-seed sample of 1,000 positions from 121,332 Lichess standard
rated games from January 2013. The games span a broad range of ratings, so
these results are exploratory and may not match the model's training
distribution.

### Run the evaluation

If the dataset is compressed as `.pgn.zst`, decompress it first:

```bash
zstd -d -k tests/lichess_db_standard_rated_2013-01.pgn.zst \
  -o /tmp/lichess-holdout-2013-01.pgn
```

Then run the benchmark:

```bash
.venv/bin/python -m benchmarks.evaluate_pgn /tmp/lichess-holdout-2013-01.pgn \
  --max-positions 1000 \
  --batch-size 32 \
  --seed 42 \
  --output benchmarks/reports/lichess-standard-rated-2013-01.md
```

Use games that were not part of model training. An `.md` output filename
creates a Markdown report; a `.json` filename creates a JSON report. The
evaluator scans the PGN before it can sample positions, so large archives may
take several minutes.

## Run locally

### Requirements

- Python with compatible PyTorch wheels.
- Node.js and npm.
- The model checkpoint files in `models/`.

### Install dependencies

From the repository root:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
npm ci
```

### Start the backend

In the first terminal:

```bash
source .venv/bin/activate
python app.py
```

The Flask development server listens on `http://127.0.0.1:8000`. It uses CUDA
when available and otherwise CPU.

### Start the frontend

In a second terminal:

```bash
npm run dev
```

Open `http://127.0.0.1:5174`. The frontend defaults to the local backend at
`http://127.0.0.1:8000/api/brain`. To use another backend, set `VITE_API_URL`
in the repository-root Vite environment.

Stop either development server with **Ctrl+C** in its terminal.

## API contract

The frontend sends a `POST` request to `/api/brain` with a FEN and an optional
simulation count:

```json
{
  "fen": "position-fen",
  "num_simulations": 1000
}
```

A normal move response uses frontend square coordinates:

```json
{
  "from": "5_7",
  "to": "5_5"
}
```

Terminal positions return a winner or draw. Invalid requests and FEN strings
return an error response.

## Tests and frontend build

Run the focused Python tests:

```bash
.venv/bin/python -m unittest discover -s tests -v
```

Build the frontend:

```bash
npm run build
```

Vite writes the frontend build to `frontend/dist`. For a Vercel static
frontend deployment, configure `frontend/dist` as the output directory. The
Flask API needs to be hosted separately; configure `VITE_API_URL` and the
backend's CORS allowlist for the deployed frontend origin. Flask's built-in
debug server is only for local development.

## Project layout

```text
app.py                         Flask API and model loading
chess_engine/model.py          Neural-network architecture
chess_engine/search.py         Board features and MCTS
chess_engine/terminal.py       Colored terminal output
frontend/                      Browser game and SVG pieces
models/                        v1, v2, and v3 checkpoints
notebooks/                     Data preparation and training notebook
benchmarks/                    PGN evaluation tool and reports
tests/                         Evaluator tests and PGN fixtures
images/Architecture.png        Architecture illustration
requirements.txt               Python dependencies
package.json                   Frontend scripts and Vite dependency
vite.config.js                 Vite settings
```

