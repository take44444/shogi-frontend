import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import snapshot from './fixtures/snapshot.json';
import { createController } from '../src/state/controller';
import { createJournal, type MatchOperation } from '../src/state/journal';
import type { CurrentMatch, GameCommand, Ticket } from '../src/protocol/decode';
import { usiSchema } from '../src/protocol/decode';
import { HttpError } from '../src/network/http';
import type { SocketHandlers } from '../src/network/gameSocket';

const ticketId = 'c3514a9d-42ef-4c9b-a603-79aa0936b508';
const waiting: Ticket = {
  ticket_id: ticketId,
  state: 'waiting',
  pool: 'ten_minute_30',
  heartbeat_sequence: 0,
};
const matched: Ticket = {
  ...waiting,
  state: 'matched',
  game_id: 'fixture-game',
  side: 'black',
  ready: false,
  ready_deadline: 2000000015000,
};
const playing: Ticket = { ...matched, state: 'playing', ready: true };
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
function harness(values = new Map<string, string>()) {
  const journal = createJournal({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
  });
  const sockets: {
    handlers: SocketHandlers;
    sent: GameCommand[];
    closed: boolean;
  }[] = [];
  const getCurrentMatch = vi.fn<() => Promise<CurrentMatch>>(async () => ({
    state: 'idle',
    ticket: null,
  }));
  const executeMatchOperation = vi.fn<
    (op: MatchOperation, signal: AbortSignal) => Promise<Ticket>
  >(async () => waiting);
  const getMe = vi.fn(async () => ({
    id: 'alice',
    display_name: 'Alice',
    created_at: 1,
  }));
  const deps = {
    journal,
    getMe,
    getCurrentMatch,
    executeMatchOperation,
    logout: vi.fn(async () => {}),
    now: () => performance.now(),
    uuid: () => ticketId,
    random: () => 0.5,
    openSocket: vi.fn((_gameId: string, handlers: SocketHandlers) => {
      const sent: GameCommand[] = [];
      const socket = { handlers, sent, closed: false };
      sockets.push(socket);
      return {
        send(command: GameCommand) {
          expect(journal.read('alice').pending?.command).toEqual(command);
          socket.sent.push(command);
        },
        close() {
          socket.closed = true;
        },
      };
    }),
  };
  const start = () => createController(deps);
  const message = (index: number, packet: unknown) =>
    sockets[index]?.handlers.message(JSON.stringify(packet));
  return { deps, journal, sockets, start, message, values };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe('durable matching recovery', () => {
  it('keeps an unknown join despite idle reads and retries its UUID and pool', async () => {
    const h = harness();
    h.deps.executeMatchOperation.mockRejectedValueOnce(
      new Error('lost response'),
    );
    const app = h.start();
    await flush();
    app.join('ten_minute_30');
    await flush();
    expect(app.getSnapshot().matchOperation).toEqual({
      kind: 'join',
      ticketId,
      pool: 'ten_minute_30',
    });
    expect(app.getSnapshot().ticket).toBeNull();
    app.join('byoyomi_30');
    await flush();
    expect(h.deps.executeMatchOperation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(
      h.deps.executeMatchOperation.mock.calls.map((call) => call[0]),
    ).toEqual([
      { kind: 'join', ticketId, pool: 'ten_minute_30' },
      { kind: 'join', ticketId, pool: 'ten_minute_30' },
    ]);
    expect(app.getSnapshot().matchOperation).toBeNull();
    app.dispose();
  });
  it('recovers heartbeat_sequence and reuses it after a lost response', async () => {
    const h = harness();
    h.deps.getCurrentMatch.mockResolvedValue({
      state: 'waiting',
      ticket: { ...waiting, heartbeat_sequence: 7 },
    });
    h.deps.executeMatchOperation
      .mockRejectedValueOnce(new Error('lost heartbeat'))
      .mockResolvedValue({ ...waiting, heartbeat_sequence: 8 });
    const app = h.start();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    await flush();
    expect(h.journal.read('alice').match).toEqual({
      kind: 'heartbeat',
      ticketId,
      sequence: 8,
    });
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(
      h.deps.executeMatchOperation.mock.calls.map((call) => call[0]),
    ).toEqual([
      { kind: 'heartbeat', ticketId, sequence: 8 },
      { kind: 'heartbeat', ticketId, sequence: 8 },
    ]);
    app.dispose();
  });
  it('recovers ready after reload, never connects a reserved matched game, and stops terminal heartbeats', async () => {
    const h = harness();
    h.deps.getCurrentMatch.mockResolvedValue({
      state: 'matched',
      ticket: matched,
    });
    h.deps.executeMatchOperation.mockRejectedValueOnce(new Error('lost ready'));
    const app = h.start();
    await flush();
    app.ready();
    await flush();
    expect(h.sockets).toHaveLength(0);
    expect(h.journal.read('alice').match?.kind).toBe('ready');
    app.dispose();
    h.deps.executeMatchOperation.mockResolvedValue({
      ...matched,
      state: 'voided',
    });
    h.deps.getCurrentMatch.mockResolvedValue({ state: 'idle', ticket: null });
    const recovered = h.start();
    await flush();
    expect(h.deps.executeMatchOperation.mock.calls.at(-1)?.[0]).toEqual({
      kind: 'ready',
      ticketId,
    });
    const count = h.deps.executeMatchOperation.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20000);
    expect(h.deps.executeMatchOperation).toHaveBeenCalledTimes(count);
    expect(recovered.getSnapshot().ticket?.state).toBe('voided');
    recovered.dispose();
  });
  it('accepts a cancel conflict ticket and follows the server into ready state', async () => {
    const h = harness();
    h.deps.getCurrentMatch
      .mockResolvedValueOnce({ state: 'waiting', ticket: waiting })
      .mockResolvedValue({ state: 'matched', ticket: matched });
    h.deps.executeMatchOperation.mockResolvedValue({
      ...matched,
      code: 'already_matched',
    });
    const app = h.start();
    await flush();
    app.cancel();
    await flush();
    expect(app.getSnapshot().ticket?.state).toBe('matched');
    expect(app.getSnapshot().matchOperation).toBeNull();
    expect(h.sockets).toHaveLength(0);
    app.dispose();
  });
});
describe('durable game command recovery', () => {
  async function live() {
    const h = harness();
    h.deps.getCurrentMatch.mockResolvedValue({
      state: 'playing',
      ticket: playing,
    });
    const app = h.start();
    await flush();
    h.message(0, snapshot);
    return { ...h, app };
  }
  it('replays persisted bytes after crash-before-send and a newer snapshot; clears an old receipt without refresh', async () => {
    const h = harness();
    const command = {
      type: 'move',
      request_id: 'original',
      expected_seq: '0',
      usi: '7g7f',
    };
    h.values.set(
      'moonlit:journal:v1:alice',
      JSON.stringify({
        version: 1,
        match: null,
        pending: {
          version: 1,
          userId: 'alice',
          gameId: 'fixture-game',
          command,
        },
      }),
    );
    h.deps.getCurrentMatch.mockResolvedValue({
      state: 'playing',
      ticket: playing,
    });
    const app = h.start();
    await flush();
    h.message(0, { ...snapshot, seq: '2', turn: 'black' });
    expect(h.sockets[0]?.sent).toEqual([command]);
    expect(app.getSnapshot().pending).not.toBeNull();
    h.message(0, {
      type: 'accepted',
      request_id: 'original',
      seq: '1',
      clock: snapshot.clock,
      in_check: false,
      result: null,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sockets).toHaveLength(1);
    expect(app.getSnapshot().position?.seq).toBe('2');
    expect(app.getSnapshot().pending).toBeNull();
    app.dispose();
  });
  it('refreshes after event with lost receipt, replays original expected_seq, ignores late socket generations', async () => {
    const h = await live();
    h.app.move(usiSchema.parse('7g7f'));
    await flush();
    const sent = h.sockets[0]?.sent[0];
    h.message(0, {
      type: 'event',
      event_id: 'event-1',
      game_id: 'fixture-game',
      seq: '1',
      origin: 'user',
      clock: snapshot.clock,
      evaluated_at_ms: 2000000000100,
      kind: 'move_committed',
      usi: '7g7f',
      in_check: false,
      result: null,
    });
    expect(h.app.getSnapshot().connection).toBe('refreshing');
    await vi.advanceTimersByTimeAsync(0);
    h.message(1, { ...snapshot, seq: '1', turn: 'white' });
    expect(h.sockets[1]?.sent[0]).toEqual(sent);
    expect(sent?.expected_seq).toBe('0');
    h.message(0, { ...snapshot, seq: '0' });
    h.sockets[0]?.handlers.closed();
    expect(h.app.getSnapshot().position?.seq).toBe('1');
    h.message(1, {
      type: 'accepted',
      request_id: ticketId,
      seq: '1',
      clock: snapshot.clock,
      in_check: false,
      result: null,
    });
    expect(h.app.getSnapshot().pending).toBeNull();
    h.app.dispose();
  });
  it('coalesces same-sequence finish events and waits for an accepted target snapshot', async () => {
    const h = await live();
    h.app.move(usiSchema.parse('7g7f'));
    await flush();
    h.message(0, {
      type: 'accepted',
      request_id: ticketId,
      seq: '1',
      clock: snapshot.clock,
      in_check: false,
      result: null,
    });
    const base = {
      type: 'event',
      event_id: 'event-1',
      game_id: 'fixture-game',
      seq: '1',
      origin: 'user',
      clock: snapshot.clock,
      evaluated_at_ms: 2000000000100,
      result: { winner: 'black', reason: 'checkmate' },
    };
    h.message(0, {
      ...base,
      kind: 'move_committed',
      usi: '7g7f',
      in_check: true,
    });
    h.message(0, { ...base, kind: 'game_finished' });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.sockets).toHaveLength(2);
    h.message(1, snapshot);
    expect(h.app.getSnapshot().connection).toBe('refreshing');
    await vi.advanceTimersByTimeAsync(500);
    h.message(2, { ...snapshot, seq: '1' });
    expect(h.app.getSnapshot().connection).toBe('live');
    h.app.dispose();
  });
  it('clears stale commands, preserves busy/unknown, and suspends reconnect when session expires', async () => {
    const h = await live();
    h.app.move(usiSchema.parse('7g7f'));
    await flush();
    h.message(0, { type: 'error', request_id: ticketId, code: 'busy' });
    expect(h.app.getSnapshot().pending).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1500);
    expect(h.sockets[0]?.sent).toHaveLength(2);
    h.message(0, {
      type: 'error',
      request_id: ticketId,
      code: 'stale_seq',
      actual_seq: '1',
    });
    expect(h.app.getSnapshot().pending).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    h.message(1, snapshot);
    h.app.move(usiSchema.parse('7g7f'));
    await flush();
    h.deps.getMe.mockRejectedValueOnce(
      new HttpError(401, 'authentication_required'),
    );
    h.message(1, {
      type: 'error',
      request_id: ticketId,
      code: 'outcome_unknown',
    });
    await vi.advanceTimersByTimeAsync(500);
    await flush();
    expect(h.app.getSnapshot().session).toBe('auth-required');
    expect(h.app.getSnapshot().pending).not.toBeNull();
    const count = h.sockets.length;
    await vi.advanceTimersByTimeAsync(30000);
    expect(h.sockets).toHaveLength(count);
    h.app.dispose();
  });
  it('never sends when persistence fails and preserves malformed journal bytes', async () => {
    const h = await live();
    h.deps.journal.write = () => {
      throw new Error('Quota exceeded');
    };
    h.app.move(usiSchema.parse('7g7f'));
    await flush();
    expect(h.sockets[0]?.sent).toHaveLength(0);
    expect(h.app.getSnapshot().storageError).toContain('保存');
    h.app.dispose();
    const malformed = harness();
    malformed.values.set('moonlit:journal:v1:alice', 'broken');
    const app = malformed.start();
    await flush();
    expect(app.getSnapshot().storageError).not.toBeNull();
    expect(malformed.values.get('moonlit:journal:v1:alice')).toBe('broken');
    app.join('ten_minute_30');
    await flush();
    expect(malformed.deps.executeMatchOperation).not.toHaveBeenCalled();
    app.dispose();
  });
});
