const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
//const API_URL = "https://b3a6-2405-201-100f-310a-f967-6dc1-b230-7045.ngrok-free.app/api/brain";
const API_URL = import.meta.env.VITE_API_URL;


// NOTE: this file assumes chess.js is loaded on the page BEFORE this script,
// and that it's the classic 0.x API (in_checkmate, in_draw, game_over, etc.
// — the version most drag-and-drop chess.js tutorials/CDNs ship). If you're
// on chess.js v1.x, the method names are camelCase instead (isCheckmate(),
// isDraw(), isGameOver(), isStalemate(), isThreefoldRepetition(),
// isInsufficientMaterial()) — swap them in main.methods.after_move.

// --- COORDINATE HELPERS ---
// Your grid uses "file_rank" (1_1 = a1 ... 8_8 = h8). chess.js speaks
// algebraic ("a1".."h8"). These two functions are the only translation
// layer needed now — everything else (legality, castling, en passant,
// promotion, checkmate/draw) is handled by chess.js itself.
function coordsToAlg(coords) {
    let parts = coords.split("_");
    let file = String.fromCharCode(96 + parseInt(parts[0])); // 1 -> 'a'
    let rank = parts[1];
    return file + rank;
}

function algToCoords(alg) {
    let file = alg.charCodeAt(0) - 96; // 'a' -> 1
    let rank = alg[1];
    return file + "_" + rank;
}

// Unicode glyphs for each color/piece-type, keyed the same way chess.js
// reports them: color is 'w'/'b', type is 'p','n','b','r','q','k'.
const PIECE_IMG = {
    w: { k: "&#9812;", q: "&#9813;", r: "&#9814;", b: "&#9815;", n: "&#9816;", p: "&#9817;" },
    b: { k: "&#9818;", q: "&#9819;", r: "&#9820;", b: "&#9821;", n: "&#9822;", p: "&#9823;" }
};

// --- MAIN GAME ENGINE ---
let main = {
    variables: {
        selectedpiece: "",       // DOM coord id of the currently selected square, or ""
        highlighted: [],         // list of DOM coord ids currently highlighted as legal targets
        legalMovesMap: {},       // coordId -> verbose chess.js move object, for the currently selected piece
        ai_active: false,
        game: new Chess(),       // <-- the single source of truth for all board state now
    },

    methods: {
        pieceHtml: function (img) {
            return `<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${img}</span>`;
        },

        // Repaints every square from chess.js's board state. Because chess.js
        // owns castling, en passant, and promotion internally, this single
        // function is enough to keep the DOM correct after ANY move type —
        // no more separate castling/en-passant/promotion branches needed.
        renderBoard: function () {
            $(".gamecell").html("").attr("chess", "null");
            let boardState = main.variables.game.board(); // 8x8, row 0 = rank 8, col 0 = file a
            for (let i = 0; i < 8; i++) {
                for (let j = 0; j < 8; j++) {
                    let sq = boardState[i][j];
                    if (!sq) continue;
                    let rank = 8 - i;
                    let file = j + 1;
                    let coordId = file + "_" + rank;
                    let img = PIECE_IMG[sq.color][sq.type];
                    $("#" + coordId).html(main.methods.pieceHtml(img));
                    // "chess" attribute now just encodes color+type, e.g. "wp", "bk".
                    // If any other code on the page reads this attribute expecting the
                    // old unique keys (e.g. "w_pawn3"), it will need updating too.
                    $("#" + coordId).attr("chess", sq.color + sq.type);
                }
            }
        },

        gamesetup: function () {
            main.variables.game = new Chess();
            main.methods.renderBoard();
            $("#turn").html("White to Move");
        },

        moveoptions: function (coordId) {
            if (main.variables.highlighted.length != 0) {
                main.methods.togglehighlight(main.variables.highlighted);
            }

            let startAlg = coordsToAlg(coordId);
            // LET CHESS.JS DO ALL THE HARD WORK (pins, checks, castling, en passant)
            let moves = main.variables.game.moves({ square: startAlg, verbose: true });

            let options = [];
            let moveMap = {};
            moves.forEach(function (m) {
                let coord = algToCoords(m.to);
                if (options.indexOf(coord) === -1) options.push(coord);
                moveMap[coord] = m;
            });

            main.variables.highlighted = options;
            main.variables.legalMovesMap = moveMap;
            main.methods.togglehighlight(options);
        },

        animate_move: function (startId, endId, pieceHtmlStr, callback) {
            let $start = $("#" + startId);
            let $end = $("#" + endId);
            let startPos = $start.offset();
            let endPos = $end.offset();

            let $ghost = $('<div class="moving-piece">' + pieceHtmlStr + "</div>");
            $ghost.css({
                position: "absolute",
                top: startPos.top,
                left: startPos.left,
                width: $start.width(),
                height: $start.height(),
                zIndex: 1000,
                pointerEvents: "none",
            });

            $("body").append($ghost);
            $ghost.animate({ top: endPos.top, left: endPos.left }, 250, function () {
                $ghost.remove();
                callback();
            });
        },

        // Replaces the old execute_action's castling/en-passant/promotion
        // branches entirely. game.move({from, to}) already:
        //  - rejects the move if illegal (pins, checks, etc.)
        //  - moves the rook automatically on castling
        //  - removes the captured pawn automatically on en passant
        //  - promotes automatically when promotion is specified
        // We just animate the moving piece, then repaint from chess.js state.
        execute_action: function (fromCoordId, toCoordId) {
            let fromAlg = coordsToAlg(fromCoordId);
            let toAlg = coordsToAlg(toCoordId);

            let pieceCode = $("#" + fromCoordId).attr("chess"); // e.g. "wp"
            let pieceImg = (pieceCode && pieceCode !== "null")
                ? PIECE_IMG[pieceCode[0]][pieceCode[1]]
                : "";

            let moveResult = main.variables.game.move({ from: fromAlg, to: toAlg, promotion: "q" });
            if (moveResult === null) {
                console.warn("Illegal move rejected by chess.js:", fromAlg, "->", toAlg);
                return;
            }

            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = "";

            main.methods.animate_move(fromCoordId, toCoordId, main.methods.pieceHtml(pieceImg), function () {
                main.methods.renderBoard();
                main.methods.after_move();
            });
        },

        // Centralized post-move logic: update turn label, check for game
        // over (checkmate/stalemate/draw — all handled by chess.js), and
        // hand off to the AI when it's Black's turn.
        after_move: function () {
            let game = main.variables.game;

            if (game.game_over()) {
                if (game.in_checkmate()) {
                    let winner = game.turn() === "w" ? "Black" : "White";
                    alert(winner + " Wins by Checkmate!");
                } else if (game.in_stalemate()) {
                    alert("Draw by Stalemate!");
                } else if (game.in_threefold_repetition()) {
                    alert("Draw by Threefold Repetition!");
                } else if (game.insufficient_material()) {
                    alert("Draw by Insufficient Material!");
                } else {
                    alert("Draw!");
                }
                return;
            }

            $("#turn").html(game.turn() === "w" ? "White to Move" : "Black to Move");

            if (game.turn() === "b") {
                let ai_enabled = $("#ai_toggle").is(":checked");
                main.variables.ai_active = ai_enabled;
                if (ai_enabled) {
                    setTimeout(function () { main.methods.call_ai(); }, 600);
                    return;
                }
            }

            $("#turn").addClass("turnhighlight");
            window.setTimeout(function () { $("#turn").removeClass("turnhighlight"); }, 1000);
        },

        call_ai: function () {
            $("#turn").html("AI is thinking...");

            let payload = {
                fen: main.variables.game.fen(), // chess.js already tracks castling rights / en passant / move counters
                num_simulations: 600
            };

            fetch(API_URL, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            })
            .then((response) => response.json())
            .then((data) => {
                if (data.winner) {
                    let label = data.winner === "draw" ? "Draw!" : (data.winner === "white" ? "White Wins!" : "Black Wins!");
                    alert(label);
                    return;
                }
                if (data.error) { console.log("Game Over or Error:", data.error); return; }

                // Backend returns squares in the same "x_y" DOM format the
                // rest of the frontend uses, so this goes straight through
                // the same execute_action path human moves use — meaning
                // castling/en passant/promotion for the AI's moves are
                // handled identically and correctly, with no separate code path.
                main.methods.execute_action(data.from, data.to);
            })
            .catch((err) => {
                console.error("Error connecting to Brain:", err);
                $("#turn").html("Server Disconnected");
            });
        },

        togglehighlight: function (options) {
            options.forEach(function (element) {
                $("#" + element).toggleClass("green");
            });
        },

        check_move: function (target_id) {
            return main.variables.highlighted.indexOf(target_id) != -1;
        },
    },
};

// --- DOM EVENT LISTENERS ---
$(document).ready(function () {
    main.methods.gamesetup();

    // 1. Pick up the piece
    $(document).on("dragstart", ".piece", function (e) {
        let parentCellId = $(this).parent().attr("id");
        let pieceCode = $(this).parent().attr("chess"); // e.g. "wp"

        if (!pieceCode || pieceCode === "null" || pieceCode[0] !== main.variables.game.turn()) {
            e.preventDefault();
            return;
        }

        main.variables.selectedpiece = parentCellId;
        main.methods.moveoptions(parentCellId);

        e.originalEvent.dataTransfer.setData("text/plain", parentCellId);
        e.originalEvent.dataTransfer.effectAllowed = "move";
    });

    // 2. Allow dropping
    $(document).on("dragover", ".gamecell", function (e) {
        e.preventDefault();
        e.originalEvent.dataTransfer.dropEffect = "move";
    });

    // 3. Drop the piece
    $(document).on("drop", ".gamecell", function (e) {
        e.preventDefault();

        let targetId = $(this).attr("id");
        let startId = main.variables.selectedpiece;

        if (!startId || startId === targetId) {
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = "";
            return;
        }

        if (main.methods.check_move(targetId)) {
            main.methods.execute_action(startId, targetId);
        } else {
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = "";
        }
    });

    // Fallback for simple clicks instead of drags
    $(".gamecell").click(function (e) {
        let clickedId = e.currentTarget.id;
        let clickedPiece = $(this).attr("chess"); // e.g. "wp" or "null"
        let turn = main.variables.game.turn();

        if (main.variables.selectedpiece === "") {
            // Nothing selected yet — select this square only if it holds
            // a piece belonging to the side to move.
            if (clickedPiece && clickedPiece !== "null" && clickedPiece[0] === turn) {
                main.variables.selectedpiece = clickedId;
                main.methods.moveoptions(clickedId);
            }
        } else if (main.methods.check_move(clickedId)) {
            main.methods.execute_action(main.variables.selectedpiece, clickedId);
        } else if (clickedPiece && clickedPiece !== "null" && clickedPiece[0] === turn) {
            // Clicked a different one of your own pieces — reselect.
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = clickedId;
            main.methods.moveoptions(clickedId);
        } else {
            // Clicked an illegal / empty / enemy square — deselect.
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = "";
        }
    });

    $("body").contextmenu(function (e) { e.preventDefault(); });
});