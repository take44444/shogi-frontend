import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import snapshot from './fixtures/snapshot.json';
import { createController } from '../src/state/controller';
import { createJournal, type MatchOperation } from '../src/state/journal';
import type { CurrentMatch, GameCommand, Ticket } from '../src/protocol/decode';
import type { SocketHandlers } from '../src/network/gameSocket';

const ticketId = 'c3514a9d-42ef-4c9b-a603-79aa0936b508';
const flush = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function setup(playing: boolean) {
  let cookieUser = 'alice';
  const values = new Map<string, string>();
  const journal = createJournal({
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => {
      values.set(k, v);
    },
  });
  const mutations: { user: string; op: unknown }[] = [];
  const sockets: { handlers: SocketHandlers; user: string }[] = [];
  const ticket: Ticket = playing
    ? {
        ticket_id: ticketId,
        state: 'playing',
        game_id: 'fixture-game',
        side: 'black',
      }
    : {
        ticket_id: ticketId,
        state: 'waiting',
        pool: 'ten_minute_30',
        heartbeat_sequence: 0,
      };
  const getMe = vi.fn(async () => ({
    id: cookieUser,
    display_name: cookieUser,
    created_at: 1,
  }));
  const executeMatchOperation = vi.fn(async (op: MatchOperation) => {
    mutations.push({ user: cookieUser, op });
    return ticket;
  });
  const app = createController({
    journal,
    getMe,
    getCurrentMatch: async (): Promise<CurrentMatch> =>
      playing ? { state: 'playing', ticket } : { state: 'idle' },
    executeMatchOperation,
    logout: async () => {},
    now: () => performance.now(),
    uuid: () => ticketId,
    random: () => 0.5,
    openSocket: (_id, handlers) => {
      const user = cookieUser;
      sockets.push({ handlers, user });
      return {
        close() {},
        send(op: GameCommand) {
          mutations.push({ user, op });
        },
      };
    },
  });
  return {
    app,
    journal,
    mutations,
    sockets,
    getMe,
    executeMatchOperation,
    switchToBob: () => {
      cookieUser = 'bob';
    },
    message: (index: number, value: unknown) =>
      sockets[index]?.handlers.message(JSON.stringify(value)),
  };
}
it('keeps Alice unknown matching operation away from Bob after a session switch', async () => {
  const h = setup(false);
  await flush();
  h.executeMatchOperation.mockImplementationOnce(async (op) => {
    h.mutations.push({ user: 'alice', op });
    throw new Error('response lost');
  });
  h.app.join('ten_minute_30');
  await flush();
  expect(h.journal.read('alice').match?.kind).toBe('join');
  h.switchToBob();
  await vi.advanceTimersByTimeAsync(500);
  await flush();
  h.app.dispose();
  expect(h.mutations.map((x) => x.user)).toEqual(['alice']);
});
it('does not replay Alice resignation on a replacement socket authenticated as Bob', async () => {
  const h = setup(true);
  await flush();
  h.message(0, snapshot);
  h.app.resign();
  await flush();
  h.switchToBob();
  h.app.refresh();
  await vi.advanceTimersByTimeAsync(0);
  h.message(1, snapshot);
  h.app.dispose();
  expect(h.mutations.map((x) => x.user)).toEqual(['alice']);
});
