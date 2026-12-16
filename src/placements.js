// Placement = { id: manifest piece ID, side: 'sente' | 'gote', row: 0..8, col: 0..8 }.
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
    ...displaySquare(boardSquare(file, rank), side),
  }));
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
