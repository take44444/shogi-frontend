import { describe, expect, it } from 'vitest';
import snapshot from './fixtures/snapshot.json';
import {
  decodeCurrent,
  decodeGameMessage,
  positionFrom,
} from '../src/protocol/decode';
import { createJournal } from '../src/state/journal';
import {
  availableDestinations,
  clockAt,
  movesForDestination,
} from '../src/game/selectors';

function position() {
  const message = decodeGameMessage(JSON.stringify(snapshot));
  if (message.type !== 'snapshot') throw new Error('Expected fixture snapshot');
  return positionFrom(message);
}
describe('gateway protocol boundary', () => {
  it('retains decimal sequences above JS integer precision and snake_case clocks', () => {
    const message = decodeGameMessage(
      JSON.stringify({ ...snapshot, seq: '9007199254740993' }),
    );
    expect(message.type === 'snapshot' && message.seq).toBe('9007199254740993');
    expect(position().board.get('7g')).toEqual({
      owner: 'black',
      kind: 'pawn',
    });
    expect(position().timeControl.byoyomi_ms).toBe(30000);
  });
  it.each([
    { seq: '01' },
    { seq: 2 },
    { seq: '9223372036854775808' },
    { server_now_ms: Number.MAX_SAFE_INTEGER + 1 },
    { board: [{ file: 0, rank: 2, owner: 'black', kind: 'pawn' }] },
    { board: [snapshot.board[0], snapshot.board[0]] },
    { board: [{ file: 1, rank: 1, owner: 'black', kind: 'queen' }] },
    { legal_moves: ['0a1a'] },
    { clock: { ...snapshot.clock, deadline_at_ms: 1 } },
  ])('rejects malformed packet %j', (invalid) => {
    expect(() =>
      decodeGameMessage(JSON.stringify({ ...snapshot, ...invalid })),
    ).toThrow();
  });
  it('accepts move and finish notifications sharing a sequence without inventing legal moves', () => {
    const base = {
      type: 'event',
      event_id: 'fixture-event',
      game_id: 'fixture-game',
      seq: '5',
      origin: 'user',
      clock: snapshot.clock,
      evaluated_at_ms: 2000000000001,
      result: { winner: 'black', reason: 'checkmate' },
    };
    const move = decodeGameMessage(
      JSON.stringify({
        ...base,
        kind: 'move_committed',
        usi: '7g7f',
        in_check: true,
      }),
    );
    const finish = decodeGameMessage(
      JSON.stringify({ ...base, kind: 'game_finished' }),
    );
    expect(
      move.type === 'event' &&
        finish.type === 'event' &&
        move.seq === finish.seq,
    ).toBe(true);
    expect(move).not.toHaveProperty('legal_moves');
  });
  it('rejects incomplete ready state and unsafe heartbeat sequences', () => {
    expect(() =>
      decodeCurrent({
        state: 'matched',
        ticket: {
          ticket_id: 'c3514a9d-42ef-4c9b-a603-79aa0936b508',
          state: 'matched',
        },
      }),
    ).toThrow();
    expect(() =>
      decodeCurrent({
        state: 'waiting',
        ticket: {
          ticket_id: 'c3514a9d-42ef-4c9b-a603-79aa0936b508',
          state: 'waiting',
          pool: 'ten_minute_30',
          heartbeat_sequence: 1e20,
        },
      }),
    ).toThrow();
  });
});
describe('server legal move selectors and time estimates', () => {
  it('filters exact legal USI without implementing rules', () => {
    const p = position();
    expect(availableDestinations(p, { kind: 'square', square: '7g' })).toEqual([
      '7f',
    ]);
    expect(
      movesForDestination(p, { kind: 'square', square: '7g' }, '7f'),
    ).toEqual(['7g7f']);
    expect(availableDestinations(p, { kind: 'hand', piece: 'pawn' })).toEqual(
      [],
    );
  });
  it('counts main time before byoyomi and clamps without declaring a result', () => {
    expect(clockAt(position(), 100, 1100).black).toEqual({
      mainMs: 599000,
      byoyomiMs: 30000,
    });
    expect(clockAt(position(), 0, 610000).black).toEqual({
      mainMs: 0,
      byoyomiMs: 20000,
    });
    expect(clockAt(position(), 0, 800000).black).toEqual({
      mainMs: 0,
      byoyomiMs: 0,
    });
    expect(position().result).toBeNull();
  });
});
it('isolates account journals and reports malformed saved commands', () => {
  const values = new Map<string, string>();
  const store = createJournal({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  });
  store.write('alice', {
    version: 1,
    match: {
      kind: 'join',
      ticketId: 'c3514a9d-42ef-4c9b-a603-79aa0936b508',
      pool: 'ten_minute_30',
    },
    pending: null,
  });
  expect(store.read('bob').match).toBeNull();
  values.set('moonlit:journal:v1:bob', '{"version":999}');
  expect(() => store.read('bob')).toThrow();
});
