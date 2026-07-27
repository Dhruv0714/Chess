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
CORS(app) # Allows your JS frontend to talk to this backend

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
    model.load_state_dict(torch.load("gm_model_v2.pth", map_location=device))
    model.eval()
    print("✅ Brain loaded and server is ready!")
except Exception as e:
    print(f"⚠️ Could not load model file: {e}")

# --- 2. TRANSLATION HELPERS ---

def move_to_index(move: chess.Move, turn: chess.Color) -> int:
    f, t = move.from_square, move.to_square
    if turn == chess.BLACK:
        f = 63 - f
        t = 63 - t
    return f * 64 + t

def extract_features(board: chess.Board):
    planes = np.zeros((18, 8, 8), dtype=np.float32)
    us = board.turn 
    for square in chess.SQUARES:
        piece = board.piece_at(square)
        if not piece: continue
        rank = chess.square_rank(square) if us == chess.WHITE else 7 - chess.square_rank(square)
        file = chess.square_file(square) if us == chess.WHITE else 7 - chess.square_file(square)
        is_ours = (piece.color == us)
        plane_idx = (piece.piece_type - 1) + (0 if is_ours else 6)
        planes[plane_idx, rank, file] = 1.0
    if us == chess.WHITE: planes[12, :, :] = 1.0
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


def select_child(node, c_puct=1.5):
    best_score = -float("inf")
    best_move = None
    best_child = None
    sqrt_total = math.sqrt(node.visit_count)

    for move, child in node.children.items():
        q = -child.value()
        u = c_puct * child.prior * sqrt_total / (1 + child.visit_count)
        score = q + u
        if score > best_score:
            best_score = score
            best_move = move
            best_child = child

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
    logits = np.array([policy_logits[0, move_to_index(move, board.turn)].item() for move in legal_moves])
    exps = np.exp(logits - np.max(logits))
    probs = exps / exps.sum()

    move_priors = {move: float(prob) for move, prob in zip(legal_moves, probs)}
    return move_priors, value.item()


def mcts_search(model, root_board, num_simulations=200, c_puct=1.5, device: Union[torch.device, str] = 'cpu'):
    root = MCTSNode(root_board.copy())
    move_priors, _ = evaluate_board(model, root.board, device)
    expand_node(root, move_priors)

    for _ in range(num_simulations):
        node = root

        while node.is_expanded and node.children:
            _, next_node = select_child(node, c_puct)
            if next_node is None:
                break
            node = next_node

        if node.board.is_game_over():
            if node.board.is_checkmate():
                value = -1.0
            else:
                value = 0.0
        else:
            move_priors, value = evaluate_board(model, node.board, device)
            expand_node(node, move_priors)

        backup(node, value)

    return root


def select_move(root, temperature=0.0):
    moves = list(root.children.keys())
    visits = np.array([root.children[move].visit_count for move in moves], dtype=np.float64)

    if temperature == 0:
        return moves[int(np.argmax(visits))]

    visits = visits ** (1.0 / temperature)
    probs = visits / visits.sum()
    return np.random.choice(moves, p=probs)


def play_with_mcts(model, board, num_simulations=200, device: Union[torch.device, str] = device):
    root = mcts_search(model, board, num_simulations=num_simulations, device=device)
    best_move = select_move(root, temperature=0.0)

    ranked = sorted(root.children.items(), key=lambda item: item[1].visit_count, reverse=True)
    for move, child in ranked[:5]:
        print(f"  {move}: visits={child.visit_count}, Q={child.value():+.3f}, prior={child.prior:.3f}")

    return best_move

# --- 4. THE API ENDPOINT ---
@app.route('/api/brain', methods=['POST'])
def ai_move():
    data = request.json
    if not data or 'fen' not in data:
        return jsonify({"error": "Invalid payload, FEN required"}), 400
        
    # python-chess parses FEN natively, no manual translation needed!
    try:
        board = chess.Board(data['fen'])
    except ValueError:
        return jsonify({"error": "Invalid FEN string provided"}), 400
    
    # Check if game is already over
    if board.is_checkmate():
        return jsonify({"winner": "white"}) # If it's Black's turn and checkmate, White won
    if board.is_stalemate() or board.is_insufficient_material() or board.is_seventyfive_moves():
        return jsonify({"winner": "draw"})

    legal_moves = list(board.legal_moves)
    if not legal_moves:
        return jsonify({"error": "No legal moves available"}), 400

    num_simulations = int(data.get("num_simulations", 200))
    best_move = play_with_mcts(model, board, num_simulations=num_simulations, device=device)
    
    # Translate python-chess move back to JS coordinates for frontend animation
    from_js = square_to_js(best_move.from_square)
    to_js = square_to_js(best_move.to_square)
    
    print(f"🤖 AI chose: {best_move} (Translating to JS: {from_js} -> {to_js})")
    
    return jsonify({
        "from": from_js,
        "to": to_js
    })

if __name__ == '__main__':
    # Runs the server on localhost:5000
    app.run(port=5000, debug=True)