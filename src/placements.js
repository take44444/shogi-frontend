// Placement = { id: manifest piece ID, side: 'sente' | 'gote', row: 0..8, col: 0..8 }.
export const CELL_DEPTH = (9.6 * 36 / 33 - 0.6) / 9;
export const labels = {
  King: '王将・王', Jewel: '玉将・玉', Rook: '飛車・飛', Bishop: '角行・角',
  Gold: '金将・金', Silver: '銀将・銀', Knight: '桂馬・桂', Lance: '香車・香', Pawn: '歩兵・歩',
  Dragon: '竜王・竜', Horse: '竜馬・馬', PromotedSilver: '成銀・金の略字',
  PromotedKnight: '成桂・金の略字', PromotedLance: '成香・金の略字', Tokin: 'と金・と',
};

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

export const promotionPairs = [
  ['Rook', 'Dragon'], ['Bishop', 'Horse'], ['Silver', 'PromotedSilver'],
  ['Knight', 'PromotedKnight'], ['Lance', 'PromotedLance'], ['Pawn', 'Tokin'],
];

export function reviewPlacements() {
  return ['gote', 'sente'].flatMap(side => {
    const row = side === 'gote' ? 0 : 8;
    return [
      ...promotionPairs.flatMap(([base, promoted], col) => [
        { id: base, side, row, col: col + 1 },
        { id: promoted, side, row: row + (side === 'gote' ? 1 : -1), col: col + 1 },
      ]),
      ...['King', 'Jewel', 'Gold'].map((id, index) => ({ id, side, row: side === 'gote' ? 3 : 5, col: index * 2 + 2 })),
    ];
  });
}
