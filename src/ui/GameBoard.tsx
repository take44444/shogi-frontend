import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  availableDestinations,
  movesForDestination,
  type Selection,
} from '../game/selectors';
import {
  handKinds,
  squareSchema,
  type PieceKind,
  type Position,
  type Side,
  type Square,
  type USI,
} from '../protocol/decode';
import { ChoiceDialog } from './ChoiceDialog';

export const glyphs: Record<PieceKind, string> = {
  pawn: '歩',
  lance: '香',
  knight: '桂',
  silver: '銀',
  gold: '金',
  bishop: '角',
  rook: '飛',
  king: '玉',
  promoted_pawn: 'と',
  promoted_lance: '杏',
  promoted_knight: '圭',
  promoted_silver: '全',
  horse: '馬',
  dragon: '龍',
};
const sideName = (side: Side) => (side === 'black' ? '先手' : '後手');
export function GameBoard({
  position,
  viewer,
  enabled,
  onMove,
  visual,
  rendered = false,
  orientation = viewer,
}: {
  position: Position;
  viewer: Side;
  enabled: boolean;
  onMove: (usi: USI) => void;
  visual?: ReactNode;
  rendered?: boolean;
  orientation?: Side;
}) {
  const [selection, setSelection] = useState<Selection>(null);
  const [choices, setChoices] = useState<readonly USI[]>([]);
  const [focus, setFocus] = useState<Square>('5e');
  const buttons = useRef(new Map<Square, HTMLButtonElement>());
  const flipped = orientation === 'white';
  const ranks = flipped
    ? ['i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']
    : ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  const files = flipped
    ? [1, 2, 3, 4, 5, 6, 7, 8, 9]
    : [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const targets = availableDestinations(position, selection);
  useEffect(() => {
    setSelection(null);
    setChoices([]);
  }, [position.gameId, position.seq, enabled]);
  function choose(square: Square) {
    if (!enabled) return;
    const moves = movesForDestination(position, selection, square);
    if (moves.length === 1 && moves[0]) {
      setSelection(null);
      onMove(moves[0]);
      return;
    }
    if (moves.length > 1) {
      setChoices(moves);
      return;
    }
    const piece = position.board.get(square);
    setSelection(
      piece?.owner === viewer &&
        position.legalMoves.some((move) => move.startsWith(square))
        ? { kind: 'square', square }
        : null,
    );
  }
  function hand(side: Side) {
    return (
      <div className="hand" aria-label={`${sideName(side)}の持駒`}>
        <span className="hand-label">{sideName(side)} 持駒</span>
        {handKinds.map((kind) => {
          const count = position.hands[side][kind];
          return (
            <button
              key={kind}
              disabled={!enabled || side !== viewer || count === 0}
              className={
                selection?.kind === 'hand' &&
                selection.piece === kind &&
                side === viewer
                  ? 'selected'
                  : ''
              }
              onClick={() => setSelection({ kind: 'hand', piece: kind })}
              aria-pressed={
                selection?.kind === 'hand' &&
                selection.piece === kind &&
                side === viewer
              }
              aria-label={`${sideName(side)} ${glyphs[kind]} ${count}枚を打つ`}
            >
              <span>{glyphs[kind]}</span>
              <small>{count}</small>
            </button>
          );
        })}
      </div>
    );
  }
  return (
    <>
      {hand(flipped ? 'black' : 'white')}
      <div
        className={`board-host ${rendered ? 'rendered' : ''}`}
        data-testid="board"
        data-seq={position.seq}
      >
        {visual}
        <div className="file-labels" aria-hidden="true">
          {files.map((file) => (
            <span key={file}>{file}</span>
          ))}
        </div>
        <div className="rank-labels" aria-hidden="true">
          {ranks.map((rank) => (
            <span key={rank}>
              {
                ['一', '二', '三', '四', '五', '六', '七', '八', '九'][
                  rank.charCodeAt(0) - 97
                ]
              }
            </span>
          ))}
        </div>
        <div
          className="board-grid"
          role="grid"
          aria-label="将棋盤。矢印キーで移動、Enterで選択、Escapeで解除"
          aria-rowcount={9}
          aria-colcount={9}
        >
          {ranks.map((rank, row) => (
            <div role="row" key={rank}>
              {files.map((file, column) => {
                const square = squareSchema.parse(`${file}${rank}`);
                const piece = position.board.get(square);
                const selected =
                  selection?.kind === 'square' && selection.square === square;
                return (
                  <button
                    key={square}
                    role="gridcell"
                    ref={(element) => {
                      if (element) buttons.current.set(square, element);
                      else buttons.current.delete(square);
                    }}
                    data-square={square}
                    tabIndex={focus === square ? 0 : -1}
                    aria-selected={selected}
                    aria-label={`${file}${['一', '二', '三', '四', '五', '六', '七', '八', '九'][rank.charCodeAt(0) - 97]} ${square} ${piece ? `${sideName(piece.owner)} ${glyphs[piece.kind]}` : '空き'}${targets.includes(square) ? ' 移動先' : ''}`}
                    aria-disabled={!enabled}
                    className={`square ${selected ? 'selected' : ''} ${targets.includes(square) ? 'target' : ''}`}
                    onFocus={() => setFocus(square)}
                    onClick={() => choose(square)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        setSelection(null);
                        return;
                      }
                      const delta: Record<string, [number, number]> = {
                        ArrowUp: [-1, 0],
                        ArrowDown: [1, 0],
                        ArrowLeft: [0, -1],
                        ArrowRight: [0, 1],
                      };
                      const step = delta[event.key];
                      if (!step) return;
                      event.preventDefault();
                      const nextRank =
                        ranks[Math.max(0, Math.min(8, row + step[0]))];
                      const nextFile =
                        files[Math.max(0, Math.min(8, column + step[1]))];
                      if (nextRank && nextFile)
                        buttons.current
                          .get(squareSchema.parse(`${nextFile}${nextRank}`))
                          ?.focus();
                    }}
                  >
                    {piece && (
                      <span
                        className={`piece ${piece.owner !== orientation ? 'opposing' : ''} ${piece.kind.startsWith('promoted_') || ['horse', 'dragon'].includes(piece.kind) ? 'promoted' : ''}`}
                        aria-hidden="true"
                      >
                        {glyphs[piece.kind]}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      {hand(orientation)}
      <p className="board-instruction" aria-live="polite">
        {selection?.kind === 'square'
          ? `${selection.square} を選択。光る升を選んで着手。`
          : selection?.kind === 'hand'
            ? `${glyphs[selection.piece]}を打つ升を選んでください。`
            : enabled
              ? '駒を選んで、次の一手を。'
              : '局面を表示しています。'}
      </p>
      {choices.length > 0 && (
        <ChoiceDialog title="成りますか" onClose={() => setChoices([])}>
          <p>同じ移動先に二つの合法手があります。</p>
          <div className="dialog-actions">
            {choices.map((move) => (
              <button
                key={move}
                className={move.endsWith('+') ? 'primary' : ''}
                onClick={() => {
                  setChoices([]);
                  setSelection(null);
                  onMove(move);
                }}
              >
                {move.endsWith('+') ? '成る' : '成らない'}
              </button>
            ))}
            <button onClick={() => setChoices([])}>戻る</button>
          </div>
        </ChoiceDialog>
      )}
    </>
  );
}
