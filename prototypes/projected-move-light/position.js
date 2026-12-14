const board = 'lns1kgsnl/1r4gb1/pp1p1pppp/2pP5/4p4/4SPP2/PPP4PP/1B5R1/LN1GKGSNL';
const rsshogiLegalMoves = `
  1g1f 2g2f 3f3e 4f4e 6d6c+ 6d6c 7g7f 8g8f 9g9f 1i1h 9i9h 2i3g
  3i3h 3i4h 5f4e 5f4g 5f5e 5f6e 5f6g 8h7i 2h1h 2h3h 2h4h 2h5h
  2h6h 2h7h 4i3h 4i4h 4i5h 6i5h 6i6h 6i7h 6i7i 5i4h 5i5h 5i6h
`.trim().split(/\s+/);
const ids = { L: 'Lance', N: 'Knight', S: 'Silver', G: 'Gold', K: 'King', R: 'Rook', B: 'Bishop', P: 'Pawn' };
const labels = { L: '香', N: '桂', S: '銀', G: '金', K: '王', R: '飛', B: '角', P: '歩' };
const ranks = 'abcdefghi';

export const pieces = board.split('/').flatMap((rank, row) => {
  let col = 0;
  return [...rank].flatMap(symbol => {
    if (/\d/.test(symbol)) {
      col += Number(symbol);
      return [];
    }
    const kind = symbol.toUpperCase();
    const side = kind === symbol ? 'sente' : 'gote';
    const square = `${9 - col}${ranks[row]}`;
    const id = symbol === 'k' ? 'Jewel' : ids[kind];
    return [{ id, label: labels[kind], side, square, row, col: col++ }];
  });
});

export const initialSelection = '5f';
export const targetsByPiece = new Map(pieces.filter(piece => piece.side === 'sente').map(piece => {
  const targets = new Set(rsshogiLegalMoves.filter(move => move.startsWith(piece.square)).map(move => move.slice(2, 4)));
  return [piece.square, [...targets].map(square => ({
    row: ranks.indexOf(square[1]),
    col: 9 - Number(square[0]),
    capture: pieces.some(piece => piece.square === square),
  }))];
}));
