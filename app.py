from flask import Flask, request, jsonify
from flask_cors import CORS
import torch
import torch.nn as nn
import torch.nn.functional as F
import chess
import numpy as np
import math
from typing import Union

app = Flask(__name__)
CORS(app,resources={r"/*": {"origins": "http://localhost:5173"}}) # Allows your JS frontend to talk to this backend

# --- 1. REBUILD THE BRAIN ARCHITECTURE ---
class ResidualBlock(nn.Module):
    def __init__(self, channels):
        super().__init__()
        self.conv1 = nn.Conv2d(channels, channels, kernel_size=3, padding=1, bias=False)
        self.bn1 = nn.BatchNorm2d(channels)
        self.conv2 = nn.Conv2d(channels, channels, kernel_size=3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(channels)
    def forward(self, x):
        return F.relu(self.bn2(self.conv2(F.relu(self.bn1(self.conv1(x))))) + x)

class ChessNet(nn.Module):
    def __init__(self, num_blocks=10, channels=128):
        super().__init__()
        self.initial_conv = nn.Sequential(
            nn.Conv2d(18, channels, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(channels), nn.ReLU()
        )
        self.res_blocks = nn.ModuleList([ResidualBlock(channels) for _ in range(num_blocks)])
        self.policy_head = nn.Sequential(
            nn.Conv2d(channels, 2, kernel_size=1, bias=False),
            nn.BatchNorm2d(2), nn.ReLU(), nn.Flatten(), nn.Linear(2 * 8 * 8, 4096)
        )
        self.value_head = nn.Sequential(
            nn.Conv2d(channels, 1, kernel_size=1, bias=False),
            nn.BatchNorm2d(1), nn.ReLU(), nn.Flatten(),
            nn.Linear(1 * 8 * 8, 256), nn.ReLU(), nn.Linear(256, 1), nn.Tanh()
        )
    def forward(self, x):
        x = self.initial_conv(x)
        for block in self.res_blocks: x = block(x)
        return self.policy_head(x), self.value_head(x)

# Load the model globally so it's ready when requests come in
device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
model = ChessNet().to(device)
try:
    model.load_state_dict(torch.load("gm_model_v1.pth", map_location=device))
    model.eval()
    print("✅ Brain loaded and server is ready!")
except Exception as e:
    print(f"⚠️ Could not load model file: {e}")

# --- 2. TRANSLATION HELPERS ---

def move_to_index(move: chess.Move) -> int:
    return move.from_square * 64 + move.to_square


def extract_features(board: chess.Board):
    planes = np.zeros((18, 8, 8), dtype=np.float32)
    us = board.turn
    for square in chess.SQUARES:
        piece = board.piece_at(square)
        if piece is None: continue
        rank = chess.square_rank(square) if us == chess.WHITE else 7 - chess.square_rank(square)
        file = chess.square_file(square) if us == chess.WHITE else 7 - chess.square_file(square)
        is_ours = (piece.color == us)
        plane_idx = (piece.piece_type - 1) + (0 if is_ours else 6)
        planes[plane_idx, rank, file] = 1.0
    if us == chess.WHITE:
        planes[12, :, :] = 1.0
        if board.has_kingside_castling_rights(chess.WHITE):   planes[13, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.WHITE):  planes[14, :, :] = 1.0
        if board.has_kingside_castling_rights(chess.BLACK):   planes[15, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.BLACK):  planes[16, :, :] = 1.0
    else:
        planes[12, :, :] = 0.0
        if board.has_kingside_castling_rights(chess.BLACK):   planes[13, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.BLACK):  planes[14, :, :] = 1.0
        if board.has_kingside_castling_rights(chess.WHITE):   planes[15, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.WHITE):  planes[16, :, :] = 1.0
    if board.has_legal_en_passant():
        ep_sq = board.ep_square
        r = chess.square_rank(ep_sq) if us == chess.WHITE else 7 - chess.square_rank(ep_sq)
        f = chess.square_file(ep_sq) if us == chess.WHITE else 7 - chess.square_file(ep_sq)
        planes[17, r, f] = 1.0
    return planes

def square_to_js(square):
    """Translates python-chess square back to JS 'x_y' format"""
    x = chess.square_file(square) + 1
    y = chess.square_rank(square) + 1
    return f"{x}_{y}"

# --- 3. MCTS IMPLEMENTATION ---
class MCTSNode:
    def __init__(self, board, parent=None, prior=0.0, move=None):
        self.board = board
        self.parent = parent
        self.move = move
        self.prior = prior
        self.children = {}
        self.visit_count = 0
        self.value_sum = 0.0
        self.is_expanded = False

    def value(self):
        if self.visit_count == 0:
            return 0.0
        return self.value_sum / self.visit_count


def expand_node(node, move_priors):
    for move, prior in move_priors.items():
        new_board = node.board.copy()
        new_board.push(move)
        node.children[move] = MCTSNode(new_board, parent=node, prior=prior, move=move)
    node.is_expanded = True


def select_child(node, c_puct=1.5, fpu_reduction=0.1):
    best_score, best_move, best_child = -float('inf'), None, None
    sqrt_total = math.sqrt(node.visit_count)
    parent_q = node.value() if node.visit_count > 0 else 0.0

    for move, child in node.children.items():
        if child.visit_count > 0:
            q = -child.value()
            if q == 1.0:
                return move, child
        else:
            q = parent_q - fpu_reduction
        u = c_puct * child.prior * sqrt_total / (1 + child.visit_count)
        score = q + u
        if score > best_score:
            best_score, best_move, best_child = score, move, child

    return best_move, best_child

def backup(node, value):
    while node is not None:
        node.visit_count += 1
        node.value_sum += value
        value = -value
        node = node.parent


def evaluate_board(model, board, device: Union[torch.device, str]):
    features = extract_features(board)
    tensor = torch.from_numpy(features).unsqueeze(0).to(device)

    with torch.no_grad():
        policy_logits, value = model(tensor)

    legal_moves = list(board.legal_moves)
    if not legal_moves:
        return {}, value.item()
    
    logits = np.array([policy_logits[0, move_to_index(move)].item() for move in legal_moves])
    exps = np.exp(logits - np.max(logits))
    probs = exps / exps.sum()

    move_priors = {move: float(p) for move, p in zip(legal_moves, probs)}
    return move_priors, value.item()


def mcts_search(model, root_board, num_simulations=600, c_puct=1.5, add_noise=True, device='cpu'):
    root = MCTSNode(root_board.copy())
    move_priors, _ = evaluate_board(model, root.board, device)

    if add_noise and move_priors:
        alpha = 0.3  # Standard for Chess
        epsilon = 0.25
        noise = np.random.dirichlet([alpha] * len(move_priors))
        for (move, p), n in zip(move_priors.items(), noise):
            move_priors[move] = (1 - epsilon) * p + epsilon * n

    expand_node(root, move_priors)

    for _ in range(num_simulations):
        node = root

        # Selection
        while node.is_expanded and node.children:
            _, node = select_child(node, c_puct)

        # Terminal node?
        if node.board.is_game_over():
            if node.board.is_checkmate():
                value = -1.0
            else:
                value = 0.0
        else:
            move_priors, value = evaluate_board(model, node.board, device)
            expand_node(node, move_priors)

        # Backpropagation
        backup(node, value)

    return root


def select_move(root, temperature=0.0):
    moves = list(root.children.keys())
    visits = np.array([root.children[m].visit_count for m in moves], dtype=np.float64)

    if temperature == 0:
        return moves[int(np.argmax(visits))]     # play the strongest move
    else:
        visits = visits ** (1.0 / temperature)     # >0: adds randomness, useful for self-play
        probs = visits / visits.sum()
        return np.random.choice(moves, p=probs)


def play_with_mcts(model, board, num_simulations=600, device='cpu'):
    root = mcts_search(model, board, num_simulations=num_simulations, device=device)
    best_move = select_move(root, temperature=0.0)

    print("NN+MCTS TOP 5 BEST MOVES")
    ranked = sorted(root.children.items(), key=lambda kv: kv[1].visit_count, reverse=True)
    for move, child in ranked[:5]:
        print(f"  {move}: visits={child.visit_count}, Q={-child.value():+.3f}, prior={child.prior:.3f}")

    return best_move

model_path = "/content/drive/MyDrive/ChessEngineProject/gm_model_v2.pth"
def load_model():
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    model = ChessNet().to(device)
    model.load_state_dict(torch.load(model_path, map_location=device))
    model.eval()

    return model, device

# --- 4. THE API ENDPOINT ---
@app.route('/api/brain', methods=['POST'])
def ai_move():
    print("Request received")
    data = request.json
    if not data or 'fen' not in data:
        return jsonify({"error": "Invalid payload, FEN required"}), 400

    try:
        board = chess.Board(data['fen'])
        print(f"Received FEN: {data['fen']} (turn: {'white' if board.turn == chess.WHITE else 'black'})")
    except ValueError:
        return jsonify({"error": "Invalid FEN string provided"}), 400
    
    if board.is_checkmate():
        winner = "black" if board.turn == chess.WHITE else "white"
        return jsonify({"winner": winner})

    if (board.is_stalemate()
            or board.is_insufficient_material()
            or board.is_seventyfive_moves()
            or board.is_fivefold_repetition()):
        return jsonify({"winner": "draw"})

    legal_moves = list(board.legal_moves)
    if not legal_moves:
        return jsonify({"error": "No legal moves available"}), 400

    num_simulations = int(data.get("num_simulations", 600))
    best_move = play_with_mcts(model, board, num_simulations=num_simulations, device=device)

    # Translate python-chess move back to JS coordinates for frontend animation
    from_js = square_to_js(best_move.from_square)
    to_js = square_to_js(best_move.to_square)
    print(f" AI chose: {best_move} (Translating to JS: {from_js} -> {to_js})")

    return jsonify({
        "from": from_js,
        "to": to_js
    })

if __name__ == '__main__':
    app.run(port=8000, debug=True)