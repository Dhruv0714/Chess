const PIECE_NAMES = {
    k: "king",
    q: "queen",
    r: "rook",
    b: "bishop",
    n: "knight",
    p: "pawn",
};

const PIECE_SHAPES = {
    k: `
        <path d="M47 5h6v8h8v6h-8v8h-6v-8h-8v-6h8z"/>
        <path d="M50 25c-10 0-16 7-16 16 0 7 4 12 10 16v5c-7 2-13 6-17 12l-4 7h54l-4-7c-4-6-10-10-17-12v-5c6-4 10-9 10-16 0-9-6-16-16-16z"/>
        <path d="M29 70h42c4 0 7 3 8 7H21c1-4 4-7 8-7zM22 79h56l4 7H18zM17 87h66v7H17z"/>
        <path class="piece-detail" d="M29 75h42M24 83h52M22 91h56"/>
    `,
    q: `
        <path d="M24 30l10 23 7-22 9 22 9-22 7 22 10-23 5 30-7 11H26l-7-11z"/>
        <circle cx="23" cy="25" r="4.2"/><circle cx="40" cy="23" r="4.2"/>
        <circle cx="50" cy="16" r="4.2"/><circle cx="60" cy="23" r="4.2"/>
        <circle cx="77" cy="25" r="4.2"/>
        <path d="M30 68h40c5 0 8 3 8 7v2H22v-2c0-4 3-7 8-7zM22 79h56l4 7H18zM17 87h66v7H17z"/>
        <path class="piece-detail" d="M28 74h44M24 83h52M22 91h56"/>
    `,
    r: `
        <path d="M21 13h14v11h8V13h14v11h8V13h14v27l-8 7v20H29V47l-8-7z"/>
        <path d="M31 67h38c5 0 8 3 8 7H23c0-4 3-7 8-7zM22 77h56l4 8H18zM17 86h66v8H17z"/>
        <path class="piece-detail" d="M29 43h42M28 72h44M23 81h54M21 90h58"/>
    `,
    b: `
        <path d="M50 8c-10 0-17 8-17 18 0 8 4 14 11 19-8 5-14 12-17 21h46c-3-9-9-16-17-21 7-5 11-11 11-19 0-10-7-18-17-18z"/>
        <path d="M30 65h40c5 0 8 3 8 7H22c0-4 3-7 8-7zM22 76h56l4 9H18zM17 86h66v8H17z"/>
        <path class="piece-detail" d="M45 14l10 13-9 12M28 70h44M24 81h52M21 90h58"/>
    `,
    n: `
        <path d="M20 37c5-3 10-2 15-5 4-3 5-9 4-21l11 10 5-5 5 9c9-2 18 2 23 10 6 9 4 19-5 26l-8 6c0 6 4 11 10 15 5 3 8 7 9 12H20c1-8 5-14 12-18 6-4 14-7 21-10-8-2-15-7-20-13-4-4-8-5-13-6-3-1-3-4 0-6z"/>
        <path class="piece-detail" d="M25 38c4 2 8 2 12 0M37 47c4 4 9 6 15 7M43 62c8 2 16 0 23-4M29 77c13 3 27 3 42-1M27 85h48"/>
        <path class="piece-mane" d="M49 24c-2 4-1 7 4 9-4 4-3 7 3 10-3 4-1 7 5 9M62 27c6 4 9 9 10 15M62 56c4 1 7 4 9 8"/>
        <circle class="piece-eye" cx="40" cy="32" r="2.2"/>
        <circle class="piece-eye" cx="25.5" cy="38" r="1.3"/>
    `,
    p: `
        <circle cx="50" cy="20" r="11"/>
        <path d="M43 31c-5 2-8 6-8 12 0 5 3 9 8 12-6 4-10 9-13 15l-4 7h48l-4-7c-3-6-7-11-13-15 5-3 8-7 8-12 0-6-3-10-8-12-2 2-4 3-7 3s-5-1-7-3z"/>
        <path d="M30 68h40c5 0 8 3 8 7H22c0-4 3-7 8-7zM22 78h56l4 8H18zM17 87h66v7H17z"/>
        <path class="piece-detail" d="M28 73h44M24 82h52M21 91h58"/>
    `,
};

let gradientSequence = 0;

export function createPieceMarkup(color, type) {
    const side = color === "w" ? "white" : "black";
    const sideName = color === "w" ? "White" : "Black";
    const name = PIECE_NAMES[type];
    const gradientId = `piece-fill-${gradientSequence++}`;
    const shapeId = `piece-shape-${gradientSequence}`;
    const lightStops = color === "w"
        ? `
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.42"/>
            <stop offset="48%" stop-color="#ffffff" stop-opacity="0.04"/>
            <stop offset="100%" stop-color="#34312c" stop-opacity="0.14"/>
        `
        : `
            <stop offset="0%" stop-color="#ffffff" stop-opacity="0.32"/>
            <stop offset="46%" stop-color="#ffffff" stop-opacity="0.02"/>
            <stop offset="100%" stop-color="#000000" stop-opacity="0.3"/>
        `;
    const gradientStops = color === "w"
        ? `
            <stop offset="0%" stop-color="#ffffff"/>
            <stop offset="38%" stop-color="#eeeeee"/>
            <stop offset="74%" stop-color="#c8c8c8"/>
            <stop offset="100%" stop-color="#999999"/>
        `
        : `
            <stop offset="0%" stop-color="#a7a7a7"/>
            <stop offset="38%" stop-color="#686868"/>
            <stop offset="76%" stop-color="#343434"/>
            <stop offset="100%" stop-color="#1c1c1c"/>
        `;

    return `<span class="piece ${side}" draggable="true" role="img" aria-label="${sideName} ${name}">
        <svg class="piece-shape" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
            <defs>
                <linearGradient id="${gradientId}" x1="0%" y1="0%" x2="100%" y2="0%">
                    ${gradientStops}
                </linearGradient>
                <linearGradient id="${gradientId}-light" x1="0%" y1="0%" x2="0%" y2="100%">
                    ${lightStops}
                </linearGradient>
            </defs>
            <g id="${shapeId}" fill="url(#${gradientId})" stroke="var(--piece-outline)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
                ${PIECE_SHAPES[type]}
            </g>
            <use href="#${shapeId}" fill="url(#${gradientId}-light)" stroke="none"/>
        </svg>
    </span>`;
}
