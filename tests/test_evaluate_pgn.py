import io
import unittest

import chess
import torch

from benchmarks.evaluate_pgn import (
    format_markdown_report,
    sample_pgn_positions,
    score_batch,
)
from chess_engine import move_to_index


SAMPLE_PGN = """\
[Event "Small evaluation test"]
[Site "?"]
[Date "2026.01.01"]
[Round "1"]
[White "A"]
[Black "B"]
[Result "1-0"]

1. e4 e5 2. Nf3 1-0
"""


class EvaluatePgnTests(unittest.TestCase):
    def test_pgn_positions_use_side_to_move_outcomes(self):
        samples, games_with_results, positions_seen = sample_pgn_positions(
            io.StringIO(SAMPLE_PGN),
            max_positions=10,
            seed=42,
        )

        self.assertEqual(games_with_results, 1)
        self.assertEqual(positions_seen, 3)
        self.assertEqual(len(samples), 3)
        self.assertEqual(
            [sample.policy_target for sample in samples],
            [
                move_to_index(chess.Move.from_uci("e2e4")),
                move_to_index(chess.Move.from_uci("e7e5")),
                move_to_index(chess.Move.from_uci("g1f3")),
            ],
        )
        self.assertEqual([sample.value_target for sample in samples], [1.0, -1.0, 1.0])

    def test_batch_scores_top_k_policy_and_value_errors(self):
        logits = torch.full((2, 4096), -10.0)
        logits[0, 12] = 10.0
        logits[1, 5] = 10.0
        logits[1, 6] = 9.0
        scores = score_batch(
            logits,
            torch.tensor([[0.5], [-0.5]]),
            torch.tensor([12, 6]),
            torch.tensor([1.0, 0.0]),
        )

        self.assertEqual(scores["positions"], 2)
        self.assertEqual(scores["top1_correct"], 1)
        self.assertEqual(scores["top5_correct"], 2)
        self.assertAlmostEqual(scores["absolute_error_sum"], 1.0)
        self.assertAlmostEqual(scores["squared_error_sum"], 0.5)

    def test_markdown_report_includes_metrics_and_test_caveat(self):
        markdown = format_markdown_report(
            {
                "dataset": "holdout.pgn",
                "games_with_results": 10,
                "eligible_positions_seen": 100,
                "positions_sampled": 20,
                "sampling": "uniform reservoir sample of mainline positions",
                "seed": 42,
                "device": "cpu",
                "batch_size": 8,
                "models": [
                    {
                        "model": "model.pth",
                        "policy_top1_accuracy": 0.4,
                        "policy_top5_accuracy": 0.75,
                        "value_mae": 0.8,
                        "value_rmse": 0.9,
                        "positions_per_second": 100.0,
                    }
                ],
            }
        )

        self.assertIn("| model.pth | 40.0% | 75.0% | 0.8000 | 0.9000 | 100.00 |", markdown)
        self.assertIn("not an engine Elo rating", markdown)


if __name__ == "__main__":
    unittest.main()
