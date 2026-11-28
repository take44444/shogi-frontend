import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import snapshot from './fixtures/snapshot.json';
import {
  decodeGameMessage,
  positionFrom,
  type Side,
} from '../src/protocol/decode';
import { GameBoard } from '../src/ui/GameBoard';

const decoded = decodeGameMessage(
  JSON.stringify({
    ...snapshot,
    hands: [
      { player: 'black', piece: 'pawn', count: 2 },
      { player: 'white', piece: 'rook', count: 1 },
    ],
  }),
);
if (decoded.type !== 'snapshot') throw new Error('Expected snapshot fixture');
const position = positionFrom(decoded);
const sides: Side[] = ['black', 'white'];

it.each(
  sides.flatMap((viewer) =>
    sides.flatMap((orientation) =>
      [true, false].map((enabled) => ({ viewer, orientation, enabled })),
    ),
  ),
)(
  'shows both hands in $orientation view for $viewer with enabled=$enabled',
  ({ viewer, orientation, enabled }) => {
    const markup = renderToStaticMarkup(
      <GameBoard
        position={position}
        viewer={viewer}
        orientation={orientation}
        enabled={enabled}
        onMove={() => {}}
      />,
    );
    const hands = [
      ...markup.matchAll(/class="hand" aria-label="([^"]+)"/g),
    ].map((match) => match[1]);
    expect(hands).toEqual(
      orientation === 'black'
        ? ['後手の持駒', '先手の持駒']
        : ['先手の持駒', '後手の持駒'],
    );
    const buttons = [
      ...markup.matchAll(
        /<button\b[^>]*aria-label="(先手|後手) ([^ ]+) (\d+)枚を打つ"[^>]*>/g,
      ),
    ];
    expect(buttons).toHaveLength(14);
    for (const [tag, owner, glyph, count] of buttons) {
      const ownHand = owner === (viewer === 'black' ? '先手' : '後手');
      const expectedCount =
        owner === '先手' && glyph === '歩'
          ? 2
          : owner === '後手' && glyph === '飛'
            ? 1
            : 0;
      expect(Number(count)).toBe(expectedCount);
      expect(tag.includes('disabled=""'), `${owner} ${glyph}`).toBe(
        !enabled || !ownHand || expectedCount === 0,
      );
    }
  },
);
