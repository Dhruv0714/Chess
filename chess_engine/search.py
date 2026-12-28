import math
from typing import Optional, Tuple, Union

import chess
import numpy as np
import torch

from .terminal import print_colored


def move_to_index(move: chess.Move) -> int:
    return move.from_square * 64 + move.to_square


def extract_features(board: chess.Board):
    planes = np.zeros((18, 8, 8), dtype=np.float32)
    us = board.turn
    for square in chess.SQUARES:
        piece = board.piece_at(square)
        if piece is None:
            continue
        rank = chess.square_rank(square) if us == chess.WHITE else 7 - chess.square_rank(square)
        file = chess.square_file(square) if us == chess.WHITE else 7 - chess.square_file(square)
        is_ours = piece.color == us
        plane_idx = (piece.piece_type - 1) + (0 if is_ours else 6)
        planes[plane_idx, rank, file] = 1.0
    if us == chess.WHITE:
        planes[12, :, :] = 1.0
        if board.has_kingside_castling_rights(chess.WHITE):
            planes[13, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.WHITE):
            planes[14, :, :] = 1.0
        if board.has_kingside_castling_rights(chess.BLACK):
            planes[15, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.BLACK):
            planes[16, :, :] = 1.0
    else:
        planes[12, :, :] = 0.0
        if board.has_kingside_castling_rights(chess.BLACK):
            planes[13, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.BLACK):
            planes[14, :, :] = 1.0
        if board.has_kingside_castling_rights(chess.WHITE):
            planes[15, :, :] = 1.0
        if board.has_queenside_castling_rights(chess.WHITE):
            planes[16, :, :] = 1.0
    if board.has_legal_en_passant():
        ep_sq = board.ep_square
        if ep_sq is not None:
            rank = chess.square_rank(ep_sq) if us == chess.WHITE else 7 - chess.square_rank(ep_sq)
            file = chess.square_file(ep_sq) if us == chess.WHITE else 7 - chess.square_file(ep_sq)
            planes[17, rank, file] = 1.0
    return planes


def square_to_js(square):
    """Translate a python-chess square to the frontend's 'x_y' format."""
    x = chess.square_file(square) + 1
    y = chess.square_rank(square) + 1
    return f"{x}_{y}"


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


def select_child(
    node, c_puct=3, fpu_reduction=0.1
) -> Tuple[Optional[chess.Move], Optional[MCTSNode]]:
    best_score, best_move, best_child = -float("inf"), None, None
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

    move_priors = {move: float(probability) for move, probability in zip(legal_moves, probs)}
    return move_priors, value.item()


def mcts_search(
    model,
    root_board,
    num_simulations=1000,
    c_puct=3,
    add_noise=True,
    device: Union[torch.device, str] = "cpu",
):
    root = MCTSNode(root_board.copy())
    move_priors, _ = evaluate_board(model, root.board, device)

    if add_noise and move_priors:
        alpha = 0.3
        epsilon = 0.25
        noise = np.random.dirichlet([alpha] * len(move_priors))
        for (move, prior), noise_value in zip(move_priors.items(), noise):
            move_priors[move] = (1 - epsilon) * prior + epsilon * noise_value

    expand_node(root, move_priors)

    for _ in range(num_simulations):
        node = root

        while node.is_expanded and node.children:
            _, child = select_child(node, c_puct)
            if child is None:
                raise RuntimeError("MCTS selection found no child for a non-empty node")
            node = child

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


def select_move(root, temperature=0.5):
    moves = list(root.children.keys())
    visits = np.array([root.children[move].visit_count for move in moves], dtype=np.float64)

    if temperature == 0:
        return moves[int(np.argmax(visits))]
    visits = visits ** (1.0 / temperature)
    probabilities = visits / visits.sum()
    return np.random.choice(moves, p=probabilities)


def play_with_mcts(
    model,
    board,
    num_simulations=1000,
    device: Union[torch.device, str] = "cpu",
):
    root = mcts_search(model, board, num_simulations=num_simulations, device=device)
    best_move = select_move(root, temperature=0.0)

    print_colored("NN+MCTS TOP 5 BEST MOVES", "magenta")
    ranked = sorted(root.children.items(), key=lambda item: item[1].visit_count, reverse=True)
    for rank, (move, child) in enumerate(ranked[:5]):
        color = "green" if rank == 0 else "yellow"
        print_colored(
            f"  {move}: visits={child.visit_count}, "
            f"Q={-child.value():+.3f}, prior={child.prior:.3f}",
            color,
        )

    return best_move
