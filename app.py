from pathlib import Path

import torch
import chess
from flask import Flask, jsonify, request
from flask_cors import CORS

from chess_engine import ChessNet, play_with_mcts, square_to_js
from chess_engine.terminal import print_colored

app = Flask(__name__)
CORS(app, resources={r"/*": {"origins": {"http://127.0.0.1:5174", "https://chess-one-sigma.vercel.app"}}})

MODEL_DIR = Path(__file__).resolve().parent / "models"

device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
model = ChessNet().to(device)
try:
    model.load_state_dict(torch.load(MODEL_DIR / "gm_model_v1.pth", map_location=device))
    model.eval()
    print_colored("✅ Brain loaded and server is ready!", "green")
except Exception as error:
    print_colored(f"⚠️ Could not load model file: {error}", "yellow")

model_path = MODEL_DIR / "gm_model_v3.pth"


def load_model():
    model_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    loaded_model = ChessNet().to(model_device)
    loaded_model.load_state_dict(torch.load(model_path, map_location=model_device))
    loaded_model.eval()
    return loaded_model, model_device


@app.route("/api/brain", methods=["POST"])
def ai_move():
    print_colored("Request received", "cyan")
    data = request.json
    if not data or "fen" not in data:
        return jsonify({"error": "Invalid payload, FEN required"}), 400

    try:
        board = chess.Board(data["fen"])
        print_colored(
            f"Received FEN: {data['fen']} "
            f"(turn: {'white' if board.turn == chess.WHITE else 'black'})",
            "dim",
        )
    except ValueError:
        return jsonify({"error": "Invalid FEN string provided"}), 400

    if board.is_checkmate():
        winner = "black" if board.turn == chess.WHITE else "white"
        return jsonify({"winner": winner})

    if (
        board.is_stalemate()
        or board.is_insufficient_material()
        or board.is_seventyfive_moves()
        or board.is_fivefold_repetition()
    ):
        return jsonify({"winner": "draw"})

    if not list(board.legal_moves):
        return jsonify({"error": "No legal moves available"}), 400

    num_simulations = int(data.get("num_simulations", 1000))
    best_move = play_with_mcts(
        model, board, num_simulations=num_simulations, device=device
    )

    from_js = square_to_js(best_move.from_square)
    to_js = square_to_js(best_move.to_square)
    print_colored(
        f"AI chose: {best_move} (Translating to JS: {from_js} -> {to_js})",
        "green",
    )

    return jsonify({"from": from_js, "to": to_js})


if __name__ == "__main__":
    app.run(port=8000, debug=True)
