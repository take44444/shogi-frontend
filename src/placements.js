export const CELL_DEPTH = (9.6 * 36 / 33 - 0.6) / 9;

const PIECE_IDS = {
  pawn: 'Pawn',
  lance: 'Lance',
  knight: 'Knight',
  silver: 'Silver',
  gold: 'Gold',
  bishop: 'Bishop',
  rook: 'Rook',
  king: 'King',
  promoted_pawn: 'Tokin',
  promoted_lance: 'PromotedLance',
  promoted_knight: 'PromotedKnight',
  promoted_silver: 'PromotedSilver',
  horse: 'Horse',
  dragon: 'Dragon',
};
const HAND_PIECES = {
  rook: ['R*', '飛車', 0],
  bishop: ['B*', '角行', 1],
  gold: ['G*', '金将', 2],
  silver: ['S*', '銀将', 3],
  knight: ['N*', '桂馬', 4],
  lance: ['L*', '香車', 5],
  pawn: ['P*', '歩兵', 7],
};

const RANKS = 'abcdefghi';

export function boardSquare(file, rank) {
  return `${file}${RANKS[rank - 1]}`;
}

export function displaySquare(square, side) {
  const row = RANKS.indexOf(square[1]);
  const col = 9 - Number(square[0]);
  return side === 'white' ? { row: 8 - row, col: 8 - col } : { row, col };
}

export function usiSquare(row, col, side) {
  return side === 'white' ? `${col + 1}${RANKS[8 - row]}` : `${9 - col}${RANKS[row]}`;
}

export function rankedPlacements(board, side) {
  return board.map(({ file, rank, kind, owner }) => ({
    id: kind === 'king' && owner === 'white' ? 'Jewel' : PIECE_IDS[kind],
    side: owner === 'black' ? 'sente' : 'gote',
    source: boardSquare(file, rank),
    ...displaySquare(boardSquare(file, rank), side),
  }));
}

export function handPlacements(hands, side) {
  return hands.filter(hand => hand.count > 0).map(({ player, piece, count }) => {
    const [source, name, slot] = HAND_PIECES[piece];
    return { id: PIECE_IDS[piece], side: player === 'black' ? 'sente' : 'gote', local: player === side, source, name, slot, count };
  });
}

export function moveBetween(previous, next) {
  if (!previous || previous.game_id !== next.game_id || !next.last_move
      || previous.turn === next.turn || BigInt(next.seq) !== BigInt(previous.seq) + 1n) return null;
  const gained = next.hands.find(({ player, piece, count }) => player === previous.turn
    && count > (previous.hands.find(hand => hand.player === player && hand.piece === piece)?.count ?? 0));
  return { from: next.last_move.slice(0, 2), to: next.last_move.slice(2, 4), capture: gained && PIECE_IDS[gained.piece] };
}

export function initialPlacements() {
  const back = ['Lance', 'Knight', 'Silver', 'Gold', 'King', 'Gold', 'Silver', 'Knight', 'Lance'];
  return ['gote', 'sente'].flatMap(side => {
    const gote = side === 'gote';
    return [
      ...back.map((id, col) => ({ id: gote && id === 'King' ? 'Jewel' : id, side, row: gote ? 0 : 8, col })),
      ...Array.from({ length: 9 }, (_, col) => ({ id: 'Pawn', side, row: gote ? 2 : 6, col })),
      { id: 'Rook', side, row: gote ? 1 : 7, col: gote ? 1 : 7 },
      { id: 'Bishop', side, row: gote ? 1 : 7, col: gote ? 7 : 1 },
    ];
  });
}
