import { z } from 'zod';
import type { components as UserAPI } from './generated/user';
import type { components as MatchAPI } from './generated/matchmaking';

export const sideSchema = z.enum(['black', 'white']);
export type Side = z.infer<typeof sideSchema>;
export const pieceKinds = [
  'pawn',
  'lance',
  'knight',
  'silver',
  'gold',
  'bishop',
  'rook',
  'king',
  'promoted_pawn',
  'promoted_lance',
  'promoted_knight',
  'promoted_silver',
  'horse',
  'dragon',
] as const;
export const handKinds = [
  'pawn',
  'lance',
  'knight',
  'silver',
  'gold',
  'bishop',
  'rook',
] as const;
export const pieceSchema = z.enum(pieceKinds);
export const handSchema = z.enum(handKinds);
export type PieceKind = z.infer<typeof pieceSchema>;
export type HandKind = z.infer<typeof handSchema>;
export const integer = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);
export const seqSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .refine(
    (value) => BigInt(value) <= 9223372036854775807n,
    'Sequence exceeds i64',
  )
  .brand<'Seq'>();
export type Seq = z.infer<typeof seqSchema>;
export const squareSchema = z.templateLiteral([
  z.enum(['1', '2', '3', '4', '5', '6', '7', '8', '9']),
  z.enum(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']),
]);
export type Square = z.infer<typeof squareSchema>;
export const usiSchema = z
  .string()
  .regex(/^([1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i])$/)
  .brand<'USI'>();
export type USI = z.infer<typeof usiSchema>;
const id = z.string().min(1).max(512);
const resultSchema = z.object({
  winner: sideSchema,
  reason: z.enum(['checkmate', 'resignation', 'timeout']),
});
export type GameResult = z.infer<typeof resultSchema>;
const pair = z.tuple([integer, integer]);
export const clockSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('running'),
      main_remaining_ms: pair,
      turn_started_at_ms: integer,
      deadline_at_ms: integer,
    })
    .refine((clock) => clock.deadline_at_ms >= clock.turn_started_at_ms),
  z.object({
    state: z.literal('stopped'),
    main_remaining_ms: pair,
    byoyomi_remaining_ms: pair,
    stopped_at_ms: integer,
  }),
]);
export type Clock = z.infer<typeof clockSchema>;
const timeControlSchema = z.object({
  initial_main_ms: integer,
  byoyomi_ms: integer,
});
export type TimeControl = z.infer<typeof timeControlSchema>;
const boardPieceSchema = z.object({
  file: z.number().int().min(1).max(9),
  rank: z.number().int().min(1).max(9),
  owner: sideSchema,
  kind: pieceSchema,
});
const handEntrySchema = z.object({
  player: sideSchema,
  piece: handSchema,
  count: integer.max(18),
});
const snapshotSchema = z
  .object({
    type: z.literal('snapshot'),
    game_id: id,
    seq: seqSchema,
    board: z.array(boardPieceSchema).max(40),
    hands: z.array(handEntrySchema).max(14),
    turn: sideSchema,
    in_check: z.boolean(),
    legal_moves: z.array(usiSchema).max(1000),
    black_user_id: id,
    white_user_id: id,
    result: resultSchema.nullable(),
    clock: clockSchema,
    time_control: timeControlSchema,
    server_now_ms: integer,
  })
  .superRefine((snapshot, context) => {
    if (
      new Set(snapshot.board.map((piece) => `${piece.file}:${piece.rank}`))
        .size !== snapshot.board.length
    )
      context.addIssue({
        code: 'custom',
        message: 'Duplicate occupied square',
      });
    if (
      new Set(snapshot.hands.map((hand) => `${hand.player}:${hand.piece}`))
        .size !== snapshot.hands.length
    )
      context.addIssue({ code: 'custom', message: 'Duplicate hand entry' });
    if ((snapshot.clock.state === 'stopped') !== (snapshot.result !== null))
      context.addIssue({ code: 'custom', message: 'Clock/result mismatch' });
  });
const eventBase = {
  type: z.literal('event'),
  event_id: id,
  game_id: id,
  seq: seqSchema,
  origin: z.enum(['user', 'system']),
  clock: clockSchema,
  evaluated_at_ms: integer,
};
const eventSchema = z.discriminatedUnion('kind', [
  z.object({
    ...eventBase,
    kind: z.literal('move_committed'),
    usi: usiSchema,
    in_check: z.boolean(),
    result: resultSchema.nullable(),
  }),
  z.object({
    ...eventBase,
    kind: z.literal('game_finished'),
    result: resultSchema,
  }),
]);
export const commandSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('move'),
      request_id: id,
      expected_seq: seqSchema,
      usi: usiSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('resign'),
      request_id: id,
      expected_seq: seqSchema,
    })
    .strict(),
]);
export type GameCommand = z.infer<typeof commandSchema>;
const messageSchema = z.union([
  snapshotSchema,
  z.object({
    type: z.literal('accepted'),
    request_id: id,
    seq: seqSchema,
    in_check: z.boolean(),
    result: resultSchema.nullable(),
    clock: clockSchema,
  }),
  eventSchema,
  z.object({
    type: z.literal('error'),
    request_id: id.optional(),
    code: z.enum([
      'invalid_input',
      'busy',
      'not_participant',
      'request_conflict',
      'stale_seq',
      'rejected',
      'outcome_unknown',
    ]),
    actual_seq: seqSchema.optional(),
  }),
  z.object({
    type: z.literal('resync_required'),
    reason: z.enum([
      'input_overflow',
      'command_overflow',
      'subscription_lost',
      'event_gap',
      'slow_client',
    ]),
  }),
]);
export type ServerMessage = z.infer<typeof messageSchema>;
export type Snapshot = z.infer<typeof snapshotSchema>;
export function decodeGameMessage(raw: string): ServerMessage {
  return messageSchema.parse(JSON.parse(raw));
}

const profileSchema = z.object({
  id,
  display_name: z.string().min(1).max(320),
  created_at: integer,
});
export type Profile = UserAPI['schemas']['ProfileBody'];
export function decodeProfile(value: unknown): Profile {
  return profileSchema.parse(value);
}
export const poolSchema = z.enum(['ten_minute_30', 'byoyomi_30']);
export type Pool = z.infer<typeof poolSchema>;
export const ticketSchema = z
  .object({
    ticket_id: z.uuid(),
    state: z.enum([
      'waiting',
      'matched',
      'playing',
      'finished',
      'voided',
      'cancelled',
      'expired',
      'refused',
    ]),
    pool: poolSchema.nullish(),
    enqueued_at: integer.nullish(),
    expires_at: integer.nullish(),
    heartbeat_sequence: integer.nullish(),
    game_id: id.nullish(),
    side: sideSchema.nullish(),
    code: z.string().nullish(),
    ready: z.boolean().nullish(),
    ready_deadline: integer.nullish(),
  })
  .refine(
    (ticket) =>
      ticket.state !== 'waiting' ||
      (ticket.heartbeat_sequence != null && ticket.pool != null),
    'Waiting ticket lacks heartbeat or pool',
  )
  .refine(
    (ticket) =>
      !['matched', 'playing'].includes(ticket.state) ||
      (ticket.game_id != null && ticket.side != null),
    'Game ticket lacks game or side',
  )
  .refine(
    (ticket) =>
      ticket.state !== 'matched' ||
      (ticket.ready != null && ticket.ready_deadline != null),
    'Matched ticket lacks ready state',
  );
export type Ticket = z.infer<typeof ticketSchema> &
  MatchAPI['schemas']['Ticket'];
const currentSchema = z
  .object({
    state: z.enum(['idle', 'waiting', 'matched', 'playing']),
    ticket: ticketSchema.nullish(),
  })
  .refine(
    (current) =>
      current.state === 'idle'
        ? current.ticket == null
        : current.ticket?.state === current.state,
    'Current state mismatch',
  );
export type CurrentMatch = z.infer<typeof currentSchema>;
export function decodeCurrent(value: unknown): CurrentMatch {
  return currentSchema.parse(value);
}

export type Position = Readonly<{
  gameId: string;
  seq: Seq;
  board: ReadonlyMap<Square, { owner: Side; kind: PieceKind }>;
  hands: Record<Side, Record<HandKind, number>>;
  turn: Side;
  inCheck: boolean;
  legalMoves: readonly USI[];
  players: Record<Side, string>;
  result: GameResult | null;
  clock: Clock;
  timeControl: TimeControl;
  serverNowMs: number;
}>;
export function positionFrom(snapshot: Snapshot): Position {
  const hands = {
    black: {
      pawn: 0,
      lance: 0,
      knight: 0,
      silver: 0,
      gold: 0,
      bishop: 0,
      rook: 0,
    },
    white: {
      pawn: 0,
      lance: 0,
      knight: 0,
      silver: 0,
      gold: 0,
      bishop: 0,
      rook: 0,
    },
  };
  for (const entry of snapshot.hands)
    hands[entry.player][entry.piece] = entry.count;
  return {
    gameId: snapshot.game_id,
    seq: snapshot.seq,
    board: new Map(
      snapshot.board.map(({ file, rank, owner, kind }) => [
        squareSchema.parse(`${file}${String.fromCharCode(96 + rank)}`),
        { owner, kind },
      ]),
    ),
    hands,
    turn: snapshot.turn,
    inCheck: snapshot.in_check,
    legalMoves: snapshot.legal_moves,
    players: { black: snapshot.black_user_id, white: snapshot.white_user_id },
    result: snapshot.result,
    clock: snapshot.clock,
    timeControl: snapshot.time_control,
    serverNowMs: snapshot.server_now_ms,
  };
}
