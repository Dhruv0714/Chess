const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
const API_URL = "https://767f-2405-201-100f-310a-c1d7-2cd1-e2d7-9a0e.ngrok-free.app/api/brain";
// --- HELPER FUNCTIONS ---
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

// FIX (#5/#6): now accepts an en-passant target square, and castling rights
// also check that the relevant rook hasn't been captured.
function generateFen(pieces, turn, enPassantTarget) {
    let fen = "";
    const pieceMap = {
        "w_pawn": "P", "w_knight": "N", "w_bishop": "B", "w_rook": "R", "w_queen": "Q", "w_king": "K",
        "b_pawn": "p", "b_knight": "n", "b_bishop": "b", "b_rook": "r", "b_queen": "q", "b_king": "k"
    };

    for (let y = 8; y >= 1; y--) {
        let emptyCount = 0;
        for (let x = 1; x <= 8; x++) {
            let pos = x + "_" + y;
            let found = Object.values(pieces).find(p => p.position === pos && !p.captured);

            if (found) {
                if (emptyCount > 0) { fen += emptyCount; emptyCount = 0; }
                fen += pieceMap[found.type];
            } else {
                emptyCount++;
            }
        }
        if (emptyCount > 0) fen += emptyCount;
        if (y > 1) fen += "/";
    }

    let activeColor = turn === "w" ? "w" : "b";
    let castling = "";
    if (!pieces["w_king"].moved) {
        if (!pieces["w_rook2"].moved && !pieces["w_rook2"].captured) castling += "K";
        if (!pieces["w_rook1"].moved && !pieces["w_rook1"].captured) castling += "Q";
    }
    if (!pieces["b_king"].moved) {
        if (!pieces["b_rook2"].moved && !pieces["b_rook2"].captured) castling += "k";
        if (!pieces["b_rook1"].moved && !pieces["b_rook1"].captured) castling += "q";
    }
    if (castling === "") castling = "-";

    let ep = enPassantTarget || "-";

    return `${fen} ${activeColor} ${castling} ${ep} 0 1`;
}

// --- MAIN GAME ENGINE ---
let main = {
    variables: {
        turn: "w",
        selectedpiece: "",
        highlighted: [],
        ai_active: false,
        lastPawnDoubleMove: null, // FIX (#5): coords of a pawn that just moved two squares, for en passant
        legalMovesMap: {},        // FIX (#4/#5): destination coords -> chess.js verbose move (flags, promotion, etc.)
        pieces: {
            w_king: { position: "5_1", img: "&#9812;", captured: false, moved: false, type: "w_king" },
            w_queen: { position: "4_1", img: "&#9813;", captured: false, moved: false, type: "w_queen" },
            w_bishop1: { position: "3_1", img: "&#9815;", captured: false, moved: false, type: "w_bishop" },
            w_bishop2: { position: "6_1", img: "&#9815;", captured: false, moved: false, type: "w_bishop" },
            w_knight1: { position: "2_1", img: "&#9816;", captured: false, moved: false, type: "w_knight" },
            w_knight2: { position: "7_1", img: "&#9816;", captured: false, moved: false, type: "w_knight" },
            w_rook1: { position: "1_1", img: "&#9814;", captured: false, moved: false, type: "w_rook" },
            w_rook2: { position: "8_1", img: "&#9814;", captured: false, moved: false, type: "w_rook" },
            w_pawn1: { position: "1_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn2: { position: "2_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn3: { position: "3_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn4: { position: "4_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn5: { position: "5_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn6: { position: "6_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn7: { position: "7_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },
            w_pawn8: { position: "8_2", img: "&#9817;", captured: false, type: "w_pawn", moved: false },

            b_king: { position: "5_8", img: "&#9818;", captured: false, moved: false, type: "b_king" },
            b_queen: { position: "4_8", img: "&#9819;", captured: false, moved: false, type: "b_queen" },
            b_bishop1: { position: "3_8", img: "&#9821;", captured: false, moved: false, type: "b_bishop" },
            b_bishop2: { position: "6_8", img: "&#9821;", captured: false, moved: false, type: "b_bishop" },
            b_knight1: { position: "2_8", img: "&#9822;", captured: false, moved: false, type: "b_knight" },
            b_knight2: { position: "7_8", img: "&#9822;", captured: false, moved: false, type: "b_knight" },
            b_rook1: { position: "1_8", img: "&#9820;", captured: false, moved: false, type: "b_rook" },
            b_rook2: { position: "8_8", img: "&#9820;", captured: false, moved: false, type: "b_rook" },
            b_pawn1: { position: "1_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn2: { position: "2_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn3: { position: "3_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn4: { position: "4_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn5: { position: "5_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn6: { position: "6_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn7: { position: "7_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
            b_pawn8: { position: "8_7", img: "&#9823;", captured: false, type: "b_pawn", moved: false },
        },
    },

    methods: {
        gamesetup: function () {
            $(".gamecell").attr("chess", "null");
            for (let gamepiece in main.variables.pieces) {
                $("#" + main.variables.pieces[gamepiece].position).html(
                    `<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces[gamepiece].img}</span>`
                );
                $("#" + main.variables.pieces[gamepiece].position).attr("chess", gamepiece);
            }
        },

        // FIX (#5): converts the coords of a pawn that just double-moved into
        // the algebraic en-passant target square (the square it "jumped over").
        enPassantSquare: function (coords) {
            let parts = coords.split("_");
            let file = parseInt(parts[0]);
            let rank = parseInt(parts[1]);
            let targetRank = rank === 4 ? 3 : 6; // white lands on rank4 -> target rank3, black lands on rank5 -> target rank6
            return String.fromCharCode(96 + file) + targetRank;
        },

        // FIX (#4): promotes a pawn to a queen (auto-queen). Swap this out for
        // a piece-choice prompt later if you want under/side promotions.
        promotePawn: function (pieceKey) {
            let piece = main.variables.pieces[pieceKey];
            let color = piece.type.slice(0, 1); // "w" or "b"
            piece.type = color + "_queen";
            piece.img = color === "w" ? "&#9813;" : "&#9819;";
        },

        moveoptions: function (selectedpiece) {
            // Clear old highlights
            if (main.variables.highlighted.length != 0) {
                main.methods.togglehighlight(main.variables.highlighted);
            }

            let startCoords = main.variables.pieces[selectedpiece].position;
            let startAlg = coordsToAlg(startCoords);

            // FIX (#5): feed the en-passant target square into the FEN so
            // chess.js can actually offer en passant as a legal move.
            let enPassantAlg = main.variables.lastPawnDoubleMove
                ? main.methods.enPassantSquare(main.variables.lastPawnDoubleMove)
                : null;
            let currentFen = generateFen(main.variables.pieces, main.variables.turn, enPassantAlg);

            // LET CHESS.JS DO ALL THE HARD WORK (Pins, Checks, Castling, En Passant!)
            let game = new Chess(currentFen);
            let moves = game.moves({ square: startAlg, verbose: true });

            // Convert standard chess squares back to your HTML grid IDs, and
            // keep the verbose move info (flags/promotion) so execute_action
            // knows when it's handling something special.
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

        animate_move: function (startId, endId, pieceImg, callback) {
            let $start = $("#" + startId);
            let $end = $("#" + endId);
            let startPos = $start.offset();
            let endPos = $end.offset();

            let $ghost = $('<div class="moving-piece">' + pieceImg + "</div>");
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

        // FIX (#4): now accepts a `promote` flag and updates the piece's
        // type/img (and therefore the DOM) after landing.
        capture: function (target, promote) {
            let selectedpiece = {
                name: $("#" + main.variables.selectedpiece).attr("chess"),
                id: main.variables.selectedpiece,
            };

            let rawImg = main.variables.pieces[selectedpiece.name].img;
            let pieceHtml = `<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${rawImg}</span>`;

            main.variables.pieces[target.name].captured = true;
            $("#" + selectedpiece.id).html("");
            $("#" + selectedpiece.id).attr("chess", "null");

            main.methods.animate_move(selectedpiece.id, target.id, pieceHtml, function () {
                main.variables.pieces[selectedpiece.name].position = target.id;
                main.variables.pieces[selectedpiece.name].moved = true;
                main.variables.pieces[target.name].captured = true;

                if (promote) {
                    main.methods.promotePawn(selectedpiece.name);
                }

                let finalImg = main.variables.pieces[selectedpiece.name].img;
                let finalHtml = `<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${finalImg}</span>`;
                $("#" + target.id).html(finalHtml);
                $("#" + target.id).attr("chess", selectedpiece.name);
            });

            // FIX (#2): win condition is now symmetric for both kings.
            if (target.name === "w_king") { alert("Black Wins!"); location.reload(); return; }
            if (target.name === "b_king") { alert("White Wins!"); location.reload(); return; }
        },

        // FIX (#4): now accepts a `promote` flag, same as capture().
        move: function (target, promote) {
            let selectedpiece = $("#" + main.variables.selectedpiece).attr("chess");
            let startId = main.variables.selectedpiece;

            let rawImg = main.variables.pieces[selectedpiece].img;
            let pieceHtml = `<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${rawImg}</span>`;

            $("#" + main.variables.selectedpiece).html("");
            $("#" + main.variables.selectedpiece).attr("chess", "null");

            main.methods.animate_move(startId, target.id, pieceHtml, function () {
                main.variables.pieces[selectedpiece].position = target.id;
                main.variables.pieces[selectedpiece].moved = true;

                if (promote) {
                    main.methods.promotePawn(selectedpiece);
                }

                let finalImg = main.variables.pieces[selectedpiece].img;
                let finalHtml = `<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${finalImg}</span>`;
                $("#" + target.id).html(finalHtml);
                $("#" + target.id).attr("chess", selectedpiece);
            });
        },

        // FIX (#3): AI moves now go through execute_action (same as human
        // moves) instead of duplicating move/capture/endturn logic, so
        // castling, en passant, and promotion all work correctly for the AI.
        call_ai: function () {
            $("#turn").html("AI is thinking...");

            let enPassantAlg = main.variables.lastPawnDoubleMove
                ? main.methods.enPassantSquare(main.variables.lastPawnDoubleMove)
                : null;
            let currentFen = generateFen(main.variables.pieces, main.variables.turn, enPassantAlg);
            let payload = {
                fen: currentFen,
                num_simulations: 200
            };

            fetch(API_URL, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            })
            .then((response) => response.json())
            .then((data) => {
                if (data.winner === "white") { alert("White Wins!"); return; }
                if (data.error) { console.log("Game Over or Error:", data.error); return; }

                let from_id = data.from;
                let to_id = data.to;
                let piece_name = $("#" + from_id).attr("chess");

                main.variables.selectedpiece = from_id;
                main.methods.moveoptions(piece_name); // populates legalMovesMap for this piece

                let selectedpiece = { name: piece_name, id: from_id };
                let target = { id: to_id, name: $("#" + to_id).attr("chess") };

                main.methods.execute_action(selectedpiece, target); // handles move/capture/castle/en passant/promotion + endturn
            })
            .catch((err) => {
                console.error("Error connecting to Brain:", err);
                $("#turn").html("Server Disconnected");
            });
        },

        // FIX (#1): was `else if ((main.variables.turn = "b"))` — an
        // assignment, not a comparison. Only "worked" by accident because
        // turn is never anything but "w"/"b".
        endturn: function () {
            if (main.variables.turn === "w") {
                main.variables.turn = "b";
                main.methods.togglehighlight(main.variables.highlighted);
                main.variables.highlighted.length = 0;
                main.variables.selectedpiece = "";
                $("#turn").html("Black to Move");

                let ai_enabled = $("#ai_toggle").is(":checked");
                main.variables.ai_active = ai_enabled;

                if (ai_enabled) {
                    setTimeout(function () { main.methods.call_ai(); }, 600);
                } else {
                    $("#turn").addClass("turnhighlight");
                    window.setTimeout(function () { $("#turn").removeClass("turnhighlight"); }, 1000);
                }
            } else if (main.variables.turn === "b") {
                main.variables.turn = "w";
                main.methods.togglehighlight(main.variables.highlighted);
                main.variables.highlighted.length = 0;
                main.variables.selectedpiece = "";
                $("#turn").html("White to Move");
                $("#turn").addClass("turnhighlight");
                window.setTimeout(function () { $("#turn").removeClass("turnhighlight"); }, 1000);
            }
        },

        togglehighlight: function (options) {
            options.forEach(function (element) {
                $("#" + element).toggleClass("green");
            });
        },

        check_move: function (target_id) {
            return main.variables.highlighted.indexOf(target_id) != -1;
        },

        execute_action: function (selectedpiece, target) {
            // FIX (#5): reset en-passant tracking by default; it only gets
            // set again below if this move is itself a pawn double-move.
            main.variables.lastPawnDoubleMove = null;

            // Because chess.js strictly validates checks and castling conditions for us,
            // if target is a castling square, we know it's legally safe to execute.
            if (selectedpiece.name == "w_king" || selectedpiece.name == "b_king") {
                let t0 = (selectedpiece.name == "w_king");
                let t1 = (selectedpiece.name == "b_king");
                let t5 = target.id == "7_8"; let t6 = target.id == "7_1";
                let t7 = target.id == "3_1"; let t8 = target.id == "3_8";

                // White Kingside Castle
                if (t0 && t6) {
                    let k_position = "5_1"; let k_target = "7_1"; let r_position = "8_1"; let r_target = "6_1";
                    main.variables.pieces["w_king"].position = "7_1"; main.variables.pieces["w_king"].moved = true;
                    $("#" + k_position).html(""); $("#" + k_position).attr("chess", "null");
                    $("#" + k_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["w_king"].img}</span>`); $("#" + k_target).attr("chess", "w_king");
                    main.variables.pieces["w_rook2"].position = "6_1"; main.variables.pieces["w_rook2"].moved = true;
                    $("#" + r_position).html(""); $("#" + r_position).attr("chess", "null");
                    $("#" + r_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["w_rook2"].img}</span>`); $("#" + r_target).attr("chess", "w_rook2");
                    main.methods.endturn();
                    return;
                }
                // Black Kingside Castle
                else if (t1 && t5) {
                    let k_position = "5_8"; let k_target = "7_8"; let r_position = "8_8"; let r_target = "6_8";
                    main.variables.pieces["b_king"].position = "7_8"; main.variables.pieces["b_king"].moved = true;
                    $("#" + k_position).html(""); $("#" + k_position).attr("chess", "null");
                    $("#" + k_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["b_king"].img}</span>`); $("#" + k_target).attr("chess", "b_king");
                    main.variables.pieces["b_rook2"].position = "6_8"; main.variables.pieces["b_rook2"].moved = true;
                    $("#" + r_position).html(""); $("#" + r_position).attr("chess", "null");
                    $("#" + r_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["b_rook2"].img}</span>`); $("#" + r_target).attr("chess", "b_rook2");
                    main.methods.endturn();
                    return;
                }
                // White Queenside Castle
                else if (t0 && t7) {
                    let k_position = "5_1"; let k_target = "3_1"; let r_position = "1_1"; let r_target = "4_1";
                    main.variables.pieces["w_king"].position = "3_1"; main.variables.pieces["w_king"].moved = true;
                    $("#" + k_position).html(""); $("#" + k_position).attr("chess", "null");
                    $("#" + k_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["w_king"].img}</span>`); $("#" + k_target).attr("chess", "w_king");
                    main.variables.pieces["w_rook1"].position = "4_1"; main.variables.pieces["w_rook1"].moved = true;
                    $("#" + r_position).html(""); $("#" + r_position).attr("chess", "null");
                    $("#" + r_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["w_rook1"].img}</span>`); $("#" + r_target).attr("chess", "w_rook1");
                    main.methods.endturn();
                    return;
                }
                // Black Queenside Castle
                else if (t1 && t8) {
                    let k_position = "5_8"; let k_target = "3_8"; let r_position = "1_8"; let r_target = "4_8";
                    main.variables.pieces["b_king"].position = "3_8"; main.variables.pieces["b_king"].moved = true;
                    $("#" + k_position).html(""); $("#" + k_position).attr("chess", "null");
                    $("#" + k_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["b_king"].img}</span>`); $("#" + k_target).attr("chess", "b_king");
                    main.variables.pieces["b_rook1"].position = "4_8"; main.variables.pieces["b_rook1"].moved = true;
                    $("#" + r_position).html(""); $("#" + r_position).attr("chess", "null");
                    $("#" + r_target).html(`<span class="piece" draggable="true" style="cursor: grab; display: block; width: 100%; height: 100%; font-size: 3rem; text-align: center;">${main.variables.pieces["b_rook1"].img}</span>`); $("#" + r_target).attr("chess", "b_rook1");
                    main.methods.endturn();
                    return;
                }
            }

            // FIX (#5): look up the chess.js verbose move for this destination
            // so we know if it's an en-passant capture and/or a promotion.
            let moveInfo = main.variables.legalMovesMap[target.id];
            let isEnPassant = !!(moveInfo && moveInfo.flags && moveInfo.flags.indexOf("e") !== -1);
            let isPromotion = !!(moveInfo && moveInfo.flags && moveInfo.flags.indexOf("p") !== -1);

            // FIX (#5): track pawn double-moves so the *next* move can see
            // an en-passant target square in the FEN.
            let movedPieceType = main.variables.pieces[selectedpiece.name].type;
            let startRank = parseInt(selectedpiece.id.split("_")[1]);
            let targetRank = parseInt(target.id.split("_")[1]);
            if (movedPieceType.endsWith("pawn") && Math.abs(targetRank - startRank) === 2) {
                main.variables.lastPawnDoubleMove = target.id;
            }

            // FIX (#5): en passant lands on an EMPTY square — the captured
            // pawn sits beside it, not on it, so it has to be removed here.
            if (isEnPassant) {
                let targetParts = target.id.split("_");
                let startParts = selectedpiece.id.split("_");
                let capturedSquareId = targetParts[0] + "_" + startParts[1];
                let capturedPieceName = $("#" + capturedSquareId).attr("chess");
                if (capturedPieceName && capturedPieceName !== "null") {
                    main.variables.pieces[capturedPieceName].captured = true;
                    $("#" + capturedSquareId).html("");
                    $("#" + capturedSquareId).attr("chess", "null");
                }
            }

            // Standard Move or Capture
            if (target.name === "null") {
                main.methods.move(target, isPromotion);
            } else {
                main.methods.capture(target, isPromotion);
            }
            main.methods.endturn();
        }
    },
};

// --- DOM EVENT LISTENERS ---
$(document).ready(function () {
    main.methods.gamesetup();

    // 1. Pick up the piece
    $(document).on("dragstart", ".piece", function (e) {
        let parentCellId = $(this).parent().attr("id");
        let pieceName = $(this).parent().attr("chess");

        if (pieceName.slice(0, 1) !== main.variables.turn) {
            e.preventDefault();
            return;
        }

        main.variables.selectedpiece = parentCellId;
        main.methods.moveoptions(pieceName);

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
        let targetName = $(this).attr("chess");
        let startId = main.variables.selectedpiece;

        if (!startId || startId === targetId) {
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = "";
            return;
        }

        if (main.methods.check_move(targetId)) {
            let selectedpiece = { name: $("#" + startId).attr("chess"), id: startId };
            let target = { name: targetName, id: targetId };
            main.methods.execute_action(selectedpiece, target);
        } else {
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = "";
        }
    });

    // Fallback for simple clicks instead of drags
    $(".gamecell").click(function (e) {
        var selectedpiece = { name: "", id: main.variables.selectedpiece };
        var target = { name: $(this).attr("chess"), id: e.currentTarget.id };

        if (main.variables.selectedpiece == "") {
            selectedpiece.name = $("#" + e.currentTarget.id).attr("chess");
        } else {
            selectedpiece.name = $("#" + main.variables.selectedpiece).attr("chess");
        }

        if (main.variables.selectedpiece == "" && target.name.slice(0, 1) == main.variables.turn) {
            main.variables.selectedpiece = e.currentTarget.id;
            main.methods.moveoptions($(this).attr("chess"));
        } else if (main.variables.selectedpiece != "" && main.methods.check_move(target.id)) {
            main.methods.execute_action(selectedpiece, target);
        } else if (main.variables.selectedpiece != "" && target.name != "null" && target.id != selectedpiece.id && selectedpiece.name.slice(0, 1) == target.name.slice(0, 1)) {
            main.methods.togglehighlight(main.variables.highlighted);
            main.variables.highlighted.length = 0;
            main.variables.selectedpiece = target.id;
            main.methods.moveoptions(target.name);
        }
    });

    $("body").contextmenu(function (e) { e.preventDefault(); });
});