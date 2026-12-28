import argparse
import json
import random
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import TextIO, Union

import chess
import chess.pgn
import numpy as np
import torch

from chess_engine import ChessNet, extract_features, move_to_index


DEFAULT_MODELS = [
    Path("models/gm_model_v1.pth"),
    Path("models/gm_model_v2.pth"),
    Path("models/gm_model_v3.pth"),
]
RESULT_SCORES = {"1-0": 1.0, "0-1": -1.0, "1/2-1/2": 0.0}


@dataclass(frozen=True)
class EvaluationPosition:
    fen: str
    policy_target: int
    value_target: float


def sample_pgn_positions(
    pgn_file: TextIO, max_positions: int, seed: int
) -> tuple[list[EvaluationPosition], int, int]:
    if max_positions < 1:
        raise ValueError("max_positions must be greater than zero")

    rng = random.Random(seed)
    samples: list[EvaluationPosition] = []
    games_with_results = 0
    positions_seen = 0

    while (game := chess.pgn.read_game(pgn_file)) is not None:
        if game.errors:
            raise ValueError(f"PGN contains parse errors: {game.errors[0]}")

        result = game.headers.get("Result")
        if result not in RESULT_SCORES:
            continue

        games_with_results += 1
        white_score = RESULT_SCORES[result]
        board = game.board()

        for move in game.mainline_moves():
            value_target = white_score if board.turn == chess.WHITE else -white_score
            sample = EvaluationPosition(
                fen=board.fen(),
                policy_target=move_to_index(move),
                value_target=value_target,
            )

            positions_seen += 1
            if len(samples) < max_positions:
                samples.append(sample)
            else:
                replacement_index = rng.randrange(positions_seen)
                if replacement_index < max_positions:
                    samples[replacement_index] = sample

            board.push(move)

    if not samples:
        raise ValueError("The PGN contains no positions from games with a result")

    return samples, games_with_results, positions_seen


def score_batch(
    policy_logits: torch.Tensor,
    value_predictions: torch.Tensor,
    policy_targets: torch.Tensor,
    value_targets: torch.Tensor,
) -> dict[str, Union[float, int]]:
    top_moves = policy_logits.topk(min(5, policy_logits.shape[1]), dim=1).indices
    policy_targets = policy_targets.reshape(-1, 1)
    value_errors = value_predictions.reshape(-1) - value_targets.reshape(-1)

    return {
        "positions": int(policy_targets.shape[0]),
        "top1_correct": int((top_moves[:, :1] == policy_targets).any(dim=1).sum().item()),
        "top5_correct": int((top_moves == policy_targets).any(dim=1).sum().item()),
        "absolute_error_sum": float(value_errors.abs().sum().item()),
        "squared_error_sum": float(value_errors.square().sum().item()),
    }


def choose_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda")
    if hasattr(torch.backends, "mps") and torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def synchronize_device(device: torch.device) -> None:
    if device.type == "cuda":
        torch.cuda.synchronize(device)
    elif device.type == "mps":
        torch.mps.synchronize()


def create_feature_batch(
    positions: list[EvaluationPosition], device: torch.device
) -> torch.Tensor:
    features = np.stack(
        [extract_features(chess.Board(sample.fen)) for sample in positions]
    )
    return torch.from_numpy(features).to(device)


def load_and_warm_model(
    model_path: Path,
    positions: list[EvaluationPosition],
    device: torch.device,
    batch_size: int,
) -> torch.nn.Module:
    model = ChessNet().to(device)
    model.load_state_dict(torch.load(model_path, map_location=device, weights_only=True))
    model.eval()

    warmup_inputs = create_feature_batch(positions[:batch_size], device)
    with torch.inference_mode():
        for _ in range(3):
            model(warmup_inputs)
            synchronize_device(device)

    return model


def evaluate_model(
    model_path: Path,
    model: torch.nn.Module,
    positions: list[EvaluationPosition],
    device: torch.device,
    batch_size: int,
) -> dict[str, Union[float, int, str]]:
    totals: dict[str, float] = {
        "positions": 0,
        "top1_correct": 0,
        "top5_correct": 0,
        "absolute_error_sum": 0.0,
        "squared_error_sum": 0.0,
    }

    started_at = time.perf_counter()
    synchronize_device(device)
    with torch.inference_mode():
        for offset in range(0, len(positions), batch_size):
            batch = positions[offset : offset + batch_size]
            inputs = create_feature_batch(batch, device)
            policy_logits, value_predictions = model(inputs)
            policy_targets = torch.tensor(
                [sample.policy_target for sample in batch],
                dtype=torch.long,
                device=device,
            )
            value_targets = torch.tensor(
                [sample.value_target for sample in batch],
                dtype=torch.float32,
                device=device,
            )

            batch_scores = score_batch(
                policy_logits,
                value_predictions,
                policy_targets,
                value_targets,
            )
            for key, value in batch_scores.items():
                totals[key] += value

    synchronize_device(device)
    elapsed_seconds = time.perf_counter() - started_at
    count = int(totals["positions"])
    value_mae = totals["absolute_error_sum"] / count
    value_mse = totals["squared_error_sum"] / count

    return {
        "model": model_path.name,
        "policy_top1_accuracy": totals["top1_correct"] / count,
        "policy_top5_accuracy": totals["top5_correct"] / count,
        "value_mae": value_mae,
        "value_rmse": value_mse**0.5,
        "positions_per_second": count / elapsed_seconds if elapsed_seconds else 0.0,
    }


def format_markdown_report(report: dict) -> str:
    lines = [
        "# Chess model evaluation",
        "",
        f"- **Dataset:** `{report['dataset']}`",
        f"- **Games with results:** {report['games_with_results']:,}",
        f"- **Eligible positions scanned:** {report['eligible_positions_seen']:,}",
        f"- **Positions sampled:** {report['positions_sampled']:,}",
        f"- **Sampling:** {report['sampling']}, seed {report['seed']}",
        f"- **Device / batch size:** {report['device']} / {report['batch_size']}",
        "",
        "| Model | Policy top-1 | Policy top-5 | Value MAE | Value RMSE | Positions/s |",
        "|---|---:|---:|---:|---:|---:|",
    ]

    for result in report["models"]:
        lines.append(
            f"| {result['model']} "
            f"| {result['policy_top1_accuracy']:.1%} "
            f"| {result['policy_top5_accuracy']:.1%} "
            f"| {result['value_mae']:.4f} "
            f"| {result['value_rmse']:.4f} "
            f"| {result['positions_per_second']:.2f} |"
        )

    lines.extend(
        [
            "",
            "## Interpretation",
            "",
            "Policy accuracy measures how often the human move recorded in the PGN "
            "matches the model's highest-ranked move or appears in its top five. "
            "Value MAE/RMSE measure error when predicting the eventual game result "
            "from the side-to-move perspective (`-1` loss, `0` draw, `+1` win); "
            "lower is better. Positions/second is hardware-dependent throughput.",
            "",
            "This is a held-out move-prediction and outcome-estimation test, not an "
            "engine Elo rating. Results are exploratory: the dataset is from 2013 "
            "and contains a broad rating range, while the training data may have a "
            "different distribution. Do not compare these numbers as playing "
            "strength or claim statistical significance from one sample.",
            "",
        ]
    )
    return "\n".join(lines)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Compare chess model checkpoints on a held-out PGN."
    )
    parser.add_argument("pgn", type=Path, help="PGN file not used for training")
    parser.add_argument(
        "--models",
        nargs="+",
        type=Path,
        default=DEFAULT_MODELS,
        help="Checkpoint paths (defaults to all three models in models/)",
    )
    parser.add_argument(
        "--max-positions",
        type=int,
        default=1000,
        help="Maximum uniformly sampled mainline positions (default: 1000)",
    )
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument(
        "--output",
        type=Path,
        help="Optional report path; use .md for Markdown or .json for JSON",
    )
    args = parser.parse_args()

    if not args.pgn.is_file():
        parser.error(f"PGN file not found: {args.pgn}")
    if args.max_positions < 1:
        parser.error("--max-positions must be greater than zero")
    if args.batch_size < 1:
        parser.error("--batch-size must be greater than zero")
    for model_path in args.models:
        if not model_path.is_file():
            parser.error(f"Model checkpoint not found: {model_path}")

    return args


def main() -> None:
    args = parse_args()
    with args.pgn.open(encoding="utf-8", errors="replace") as pgn_file:
        positions, games_with_results, positions_seen = sample_pgn_positions(
            pgn_file,
            max_positions=args.max_positions,
            seed=args.seed,
        )

    device = choose_device()
    prepared_models = [
        (
            model_path,
            load_and_warm_model(model_path, positions, device, args.batch_size),
        )
        for model_path in args.models
    ]
    model_results = [
        evaluate_model(model_path, model, positions, device, args.batch_size)
        for model_path, model in prepared_models
    ]

    report = {
        "dataset": args.pgn.name,
        "sampling": "uniform reservoir sample of mainline positions",
        "seed": args.seed,
        "games_with_results": games_with_results,
        "eligible_positions_seen": positions_seen,
        "positions_sampled": len(positions),
        "batch_size": args.batch_size,
        "device": str(device),
        "models": model_results,
    }

    print(f"Evaluated {len(positions)} positions from {games_with_results} PGN games.")
    print(f"Device: {device}; seed: {args.seed}")
    print(
        f"{'Model':<18} {'Top-1':>8} {'Top-5':>8} "
        f"{'Value MAE':>11} {'Value RMSE':>12} {'Positions/s':>13}"
    )
    for result in model_results:
        print(
            f"{result['model']:<18} "
            f"{result['policy_top1_accuracy']:>7.1%} "
            f"{result['policy_top5_accuracy']:>7.1%} "
            f"{result['value_mae']:>11.4f} "
            f"{result['value_rmse']:>12.4f} "
            f"{result['positions_per_second']:>13.2f}"
        )

    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        if args.output.suffix.lower() == ".md":
            report_text = format_markdown_report(report)
            report_format = "Markdown"
        else:
            report_text = json.dumps(report, indent=2) + "\n"
            report_format = "JSON"
        args.output.write_text(report_text, encoding="utf-8")
        print(f"{report_format} report saved to {args.output}")


if __name__ == "__main__":
    main()
