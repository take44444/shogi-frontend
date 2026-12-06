// Placement = { id: manifest piece ID, side: 'sente' | 'gote', row: 0..8, col: 0..8 }.
export const CELL_DEPTH = (9.6 * 36 / 33 - 0.6) / 9;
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
