import {
  decodeGameMessage,
  positionFrom,
  seqSchema,
  type Position,
} from '../protocol/decode';
import initial from '../../tests/fixtures/snapshot.json';

const decoded = decodeGameMessage(JSON.stringify(initial));
if (decoded.type !== 'snapshot') throw new Error('Invalid offline fixture');
const first: Position = {
  ...positionFrom(decoded),
  legalMoves: [],
  clock: {
    state: 'stopped',
    main_remaining_ms: [600000, 600000],
    byoyomi_remaining_ms: [30000, 30000],
    stopped_at_ms: initial.server_now_ms,
  },
};
export const demoPositions: readonly Position[] = [
  first,
  {
    ...first,
    seq: seqSchema.parse('1'),
    board: new Map(
      [...first.board].map(([square, piece]) =>
        square === '7g' ? ['7f', piece] : [square, piece],
      ),
    ),
    turn: 'white',
  },
];
