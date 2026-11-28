import {
  squareSchema,
  type HandKind,
  type Position,
  type Side,
  type Square,
  type USI,
} from '../protocol/decode';

export type Selection =
  | { kind: 'square'; square: Square }
  | { kind: 'hand'; piece: HandKind }
  | null;
export const dropCodes: Record<HandKind, string> = {
  pawn: 'P',
  lance: 'L',
  knight: 'N',
  silver: 'S',
  gold: 'G',
  bishop: 'B',
  rook: 'R',
};
function selectedMoves(position: Position, selection: Selection) {
  if (!selection) return [];
  const prefix =
    selection.kind === 'square'
      ? selection.square
      : `${dropCodes[selection.piece]}*`;
  return position.legalMoves.filter((move) => move.startsWith(prefix));
}
export function availableDestinations(
  position: Position,
  selection: Selection,
): readonly Square[] {
  return [
    ...new Set(
      selectedMoves(position, selection).map((move) =>
        squareSchema.parse(move.slice(2, 4)),
      ),
    ),
  ];
}
export function movesForDestination(
  position: Position,
  selection: Selection,
  target: Square,
): readonly USI[] {
  return selectedMoves(position, selection).filter(
    (move) => move.slice(2, 4) === target,
  );
}
export type ClockDisplay = Record<Side, { mainMs: number; byoyomiMs: number }>;
export function clockAt(
  position: Position,
  sample: number,
  nowMonotonic: number,
): ClockDisplay {
  const clock = position.clock;
  const display = {
    black: {
      mainMs: clock.main_remaining_ms[0],
      byoyomiMs: position.timeControl.byoyomi_ms,
    },
    white: {
      mainMs: clock.main_remaining_ms[1],
      byoyomiMs: position.timeControl.byoyomi_ms,
    },
  };
  if (clock.state === 'stopped') {
    display.black.byoyomiMs = clock.byoyomi_remaining_ms[0];
    display.white.byoyomiMs = clock.byoyomi_remaining_ms[1];
    return display;
  }
  const elapsed = Math.max(
    0,
    position.serverNowMs +
      Math.max(0, nowMonotonic - sample) -
      clock.turn_started_at_ms,
  );
  const active = display[position.turn];
  const overtime = Math.max(0, elapsed - active.mainMs);
  active.mainMs = Math.max(0, active.mainMs - elapsed);
  active.byoyomiMs = Math.max(0, position.timeControl.byoyomi_ms - overtime);
  return display;
}
