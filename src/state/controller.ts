import {
  decodeGameMessage,
  positionFrom,
  type CurrentMatch,
  type GameCommand,
  type Pool,
  type Position,
  type Profile,
  type Seq,
  type Ticket,
  type USI,
} from '../protocol/decode';
import * as http from '../network/http';
import {
  openGameSocket,
  type GameSocket,
  type SocketHandlers,
} from '../network/gameSocket';
import {
  emptyJournal,
  type Journal,
  type JournalStore,
  type MatchOperation,
  type Pending,
} from './journal';

export type Connection =
  | 'connecting'
  | 'live'
  | 'refreshing'
  | 'retrying'
  | 'auth-required'
  | 'unavailable';
export type AppState = Readonly<{
  session: 'loading' | 'ready' | 'auth-required' | 'unavailable';
  profile: Profile | null;
  ticket: Ticket | null;
  matchOperation: MatchOperation | null;
  position: Position | null;
  connection: Connection;
  pending: Pending | null;
  sample: number;
  attempt: number;
  error: string | null;
  storageError: string | null;
}>;
type Dependencies = {
  journal: JournalStore;
  getMe: typeof http.getMe;
  getCurrentMatch: typeof http.getCurrentMatch;
  executeMatchOperation: typeof http.executeMatchOperation;
  logout: typeof http.logout;
  openSocket(gameId: string, handlers: SocketHandlers): GameSocket;
  now(): number;
  uuid(): string;
  random(): number;
};
export type Controller = ReturnType<typeof createController>;
const activeTicket = (ticket: Ticket | null) =>
  ticket && ['waiting', 'matched', 'playing'].includes(ticket.state);
const description = (error: unknown) =>
  error instanceof Error ? error.message : '接続に失敗しました';

export function createController(deps: Dependencies) {
  let state: AppState = {
    session: 'loading',
    profile: null,
    ticket: null,
    matchOperation: null,
    position: null,
    connection: 'connecting',
    pending: null,
    sample: 0,
    attempt: 0,
    error: null,
    storageError: null,
  };
  const listeners = new Set<() => void>();
  let journal = emptyJournal();
  let alive = true;
  let queue = Promise.resolve();
  const abort = new AbortController();
  let socket: GameSocket | null = null;
  let generation = 0;
  let identityGeneration = 0;
  let gameId: string | null = null;
  let target: Seq | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let matchTimer: ReturnType<typeof setTimeout> | undefined;
  let receiptTimer: ReturnType<typeof setTimeout> | undefined;

  function update(patch: Partial<AppState>) {
    if (!alive) return;
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }
  function enqueue(work: () => void | Promise<void>) {
    queue = queue
      .then(async () => {
        if (alive) await work();
      })
      .catch((error: unknown) => {
        if (alive) update({ error: description(error) });
      });
  }
  function signal() {
    return AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]);
  }
  function save(next: Journal): boolean {
    if (!state.profile || state.storageError) return false;
    try {
      deps.journal.write(state.profile.id, next);
      journal = next;
      update({ pending: journal.pending, matchOperation: journal.match });
      return true;
    } catch (error) {
      update({
        storageError: `保存できないため操作を停止しました。ブラウザーの保存領域を確認してください。${description(error)}`,
      });
      return false;
    }
  }
  function closeSocket() {
    generation++;
    clearTimeout(receiptTimer);
    socket?.close();
    socket = null;
  }
  function suspendAuth() {
    identityGeneration++;
    clearTimeout(retryTimer);
    clearTimeout(matchTimer);
    clearTimeout(refreshTimer);
    closeSocket();
    update({
      session: 'auth-required',
      connection: 'auth-required',
      error: state.profile
        ? 'セッションが切れました。ログイン後に保存した操作を回復します。'
        : null,
    });
  }
  function backoff(work: () => void) {
    clearTimeout(retryTimer);
    const attempt = state.attempt + 1;
    update({ attempt, connection: gameId ? 'retrying' : state.connection });
    retryTimer = setTimeout(
      () => {
        retryTimer = undefined;
        if (alive) work();
      },
      Math.min(15000, 500 * 2 ** Math.min(attempt - 1, 5)) *
        (0.8 + deps.random() * 0.4),
    );
  }
  function requestRefresh(delay = 0) {
    if (
      !alive ||
      !gameId ||
      refreshTimer !== undefined ||
      state.session !== 'ready'
    )
      return;
    update({ connection: 'refreshing' });
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      connect();
    }, delay);
  }
  function sendPending() {
    clearTimeout(receiptTimer);
    if (
      !socket ||
      !journal.pending ||
      journal.pending.gameId !== gameId ||
      state.storageError
    )
      return;
    try {
      socket.send(journal.pending.command);
      receiptTimer = setTimeout(
        () => reconnect('操作結果を確認しています。保存した操作を再送します。'),
        6000,
      );
    } catch (error) {
      reconnect(description(error));
    }
  }
  function reconnect(error: string) {
    if (!alive || state.session !== 'ready') return;
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
    closeSocket();
    update({ error, connection: 'retrying' });
    backoff(connect);
  }
  function connect() {
    void connectAuthorized();
  }
  async function verifyIdentity() {
    const identity = identityGeneration;
    const userId = state.profile?.id;
    const profile = await deps.getMe(signal());
    if (!alive || identity !== identityGeneration) return false;
    if (profile.id !== userId) {
      await bootstrap();
      return false;
    }
    return true;
  }
  async function connectAuthorized() {
    if (!alive || !gameId || state.session !== 'ready') return;
    closeSocket();
    const ownGeneration = generation;
    const connectedGame = gameId;
    update({ connection: state.position ? 'refreshing' : 'connecting' });
    let receivedSnapshot = false;
    receiptTimer = setTimeout(
      () => reconnect('局面の受信を待っています。再接続します。'),
      8000,
    );
    try {
      if (!(await verifyIdentity()) || ownGeneration !== generation) return;
      socket = deps.openSocket(connectedGame, {
        message(raw) {
          if (!alive || ownGeneration !== generation) return;
          try {
            const message = decodeGameMessage(raw);
            if (message.type === 'snapshot') {
              if (message.game_id !== connectedGame)
                throw new Error('Game ID mismatch');
              const displayed = state.position?.seq;
              const minimum =
                target && displayed
                  ? BigInt(target) > BigInt(displayed)
                    ? target
                    : displayed
                  : (target ?? displayed);
              if (minimum && BigInt(message.seq) < BigInt(minimum)) {
                requestRefresh(500);
                return;
              }
              receivedSnapshot = true;
              clearTimeout(receiptTimer);
              update({
                position: positionFrom(message),
                sample: deps.now(),
                connection: 'live',
                attempt: 0,
                error: null,
              });
              sendPending();
              return;
            }
            if (!receivedSnapshot) throw new Error('Expected initial snapshot');
            if (message.type === 'accepted') {
              if (journal.pending?.command.request_id !== message.request_id)
                return;
              clearTimeout(receiptTimer);
              save({ ...journal, pending: null });
              if (!target || BigInt(message.seq) > BigInt(target))
                target = message.seq;
              if (
                !state.position ||
                BigInt(message.seq) > BigInt(state.position.seq)
              )
                requestRefresh();
              return;
            }
            if (message.type === 'event') {
              if (message.game_id !== connectedGame)
                throw new Error('Event game ID mismatch');
              if (
                state.position &&
                BigInt(message.seq) <= BigInt(state.position.seq)
              )
                return;
              if (!target || BigInt(message.seq) > BigInt(target))
                target = message.seq;
              requestRefresh();
              return;
            }
            if (message.type === 'resync_required') {
              reconnect(`再同期しています (${message.reason})`);
              return;
            }
            if (message.request_id !== journal.pending?.command.request_id) {
              if (!message.request_id)
                reconnect(`通信エラー (${message.code})`);
              return;
            }
            clearTimeout(receiptTimer);
            if (message.code === 'busy') {
              update({ error: '処理中です。同じ操作の結果を確認しています。' });
              receiptTimer = setTimeout(sendPending, 1500);
            } else if (message.code === 'outcome_unknown')
              reconnect('結果が未確定です。同じ操作を回復しています。');
            else if (message.code === 'request_conflict')
              update({
                error:
                  '保存したリクエストがサーバーの記録と競合しています。操作を停止しています (request_conflict)。',
              });
            else {
              save({ ...journal, pending: null });
              update({
                error:
                  message.code === 'stale_seq'
                    ? '局面が更新されました。新しい局面から着手を選んでください。'
                    : `操作を受理できませんでした (${message.code})`,
              });
              if (message.code === 'stale_seq') requestRefresh();
            }
          } catch (error) {
            reconnect(`不正な応答のため再同期します。${description(error)}`);
          }
        },
        closed() {
          if (alive && ownGeneration === generation)
            reconnect('接続が切れました。再接続しています。');
        },
      });
    } catch (error) {
      if (!alive || ownGeneration !== generation) return;
      if (error instanceof http.HttpError && error.status === 401)
        suspendAuth();
      else reconnect(description(error));
    }
  }
  function adoptTicket(ticket: Ticket | null) {
    update({ ticket });
    if (
      ticket?.state === 'playing' &&
      ticket.game_id &&
      gameId !== ticket.game_id
    ) {
      gameId = ticket.game_id;
      target = null;
      update({ position: null });
      connect();
    }
  }
  async function syncCurrent() {
    const identity = identityGeneration;
    if (!(await verifyIdentity())) return;
    const current: CurrentMatch = await deps.getCurrentMatch(signal());
    if (!alive || identity !== identityGeneration) return;
    if (current.ticket) adoptTicket(current.ticket);
    else if (state.ticket && activeTicket(state.ticket))
      update({ ticket: null });
  }
  function scheduleMatching() {
    clearTimeout(matchTimer);
    if (
      !alive ||
      state.session !== 'ready' ||
      state.storageError ||
      journal.match
    )
      return;
    const ticket = state.ticket;
    if (!ticket || !['waiting', 'matched'].includes(ticket.state)) return;
    matchTimer = setTimeout(
      () =>
        enqueue(async () => {
          if (journal.match) return;
          if (
            state.ticket?.state === 'waiting' &&
            state.ticket.heartbeat_sequence != null
          ) {
            const sequence = state.ticket.heartbeat_sequence + 1;
            if (!Number.isSafeInteger(sequence)) {
              update({
                error: 'ハートビート番号がブラウザーの上限に達しました。',
              });
              return;
            }
            if (
              save({
                ...journal,
                match: {
                  kind: 'heartbeat',
                  ticketId: state.ticket.ticket_id,
                  sequence,
                },
              })
            )
              await performMatch();
          } else {
            try {
              await syncCurrent();
              scheduleMatching();
            } catch (error) {
              handleMatchFailure(error);
            }
          }
        }),
      ticket.state === 'matched' ? 1000 : 5000,
    );
  }
  function handleMatchFailure(error: unknown) {
    if (!alive) return;
    if (error instanceof http.HttpError && error.status === 401) {
      suspendAuth();
      return;
    }
    update({
      error: journal.match
        ? `操作結果が未確定です。同じ ${journal.match.kind} を回復しています。${description(error)}`
        : description(error),
    });
    backoff(() =>
      enqueue(async () => {
        if (journal.match) await performMatch();
        else {
          try {
            await syncCurrent();
            scheduleMatching();
          } catch (nextError) {
            handleMatchFailure(nextError);
          }
        }
      }),
    );
  }
  async function performMatch() {
    const op = journal.match;
    const identity = identityGeneration;
    if (!op || state.storageError || state.session !== 'ready') return;
    clearTimeout(matchTimer);
    try {
      if (!(await verifyIdentity()) || identity !== identityGeneration) return;
      const ticket = await deps.executeMatchOperation(op, signal());
      if (!alive || identity !== identityGeneration) return;
      if (ticket.ticket_id !== op.ticketId)
        throw new Error('Ticket ID mismatch');
      if (!save({ ...journal, match: null })) return;
      update({ error: null, attempt: 0 });
      adoptTicket(ticket);
      await syncCurrent();
      scheduleMatching();
    } catch (error) {
      if (!alive || identity !== identityGeneration) return;
      if (
        error instanceof http.HttpError &&
        [400, 403, 404, 409].includes(error.status)
      ) {
        if (!save({ ...journal, match: null })) return;
        update({ error: `操作を受理できませんでした (${error.code})` });
        try {
          await syncCurrent();
          scheduleMatching();
        } catch (nextError) {
          handleMatchFailure(nextError);
        }
      } else handleMatchFailure(error);
    }
  }
  async function bootstrap() {
    const identity = ++identityGeneration;
    clearTimeout(matchTimer);
    clearTimeout(retryTimer);
    clearTimeout(refreshTimer);
    refreshTimer = undefined;
    closeSocket();
    update({ session: 'loading', error: null });
    try {
      const profile = await deps.getMe(signal());
      if (!alive || identity !== identityGeneration) return;
      closeSocket();
      gameId = null;
      target = null;
      update({
        session: 'ready',
        profile,
        position: null,
        ticket: null,
        storageError: null,
        pending: null,
        matchOperation: null,
      });
      try {
        journal = deps.journal.read(profile.id);
        deps.journal.write(profile.id, journal);
        update({ pending: journal.pending, matchOperation: journal.match });
      } catch (error) {
        update({
          storageError: `保存した操作を読み書きできません。操作は停止しています。データは削除していません。${description(error)}`,
        });
        return;
      }
      if (journal.match) await performMatch();
      else {
        await syncCurrent();
        scheduleMatching();
      }
      if (!alive || identity !== identityGeneration) return;
      if (journal.pending && gameId !== journal.pending.gameId) {
        gameId = journal.pending.gameId;
        target = null;
        connect();
      }
    } catch (error) {
      if (!alive || identity !== identityGeneration) return;
      if (error instanceof http.HttpError && error.status === 401)
        suspendAuth();
      else {
        update({
          session: 'unavailable',
          connection: 'unavailable',
          error: description(error),
        });
      }
    }
  }
  function canMutate() {
    return (
      state.session === 'ready' &&
      !state.storageError &&
      !journal.match &&
      !journal.pending
    );
  }
  function participant() {
    return (
      state.position &&
      state.profile &&
      Object.values(state.position.players).includes(state.profile.id)
    );
  }
  function command(type: 'move' | 'resign', usi?: USI) {
    const position = state.position;
    if (
      !canMutate() ||
      !participant() ||
      !position ||
      position.result ||
      state.connection !== 'live'
    )
      return;
    let outgoing: GameCommand;
    if (type === 'move') {
      if (
        !usi ||
        position.players[position.turn] !== state.profile?.id ||
        !position.legalMoves.includes(usi)
      )
        return;
      outgoing = {
        type,
        request_id: deps.uuid(),
        expected_seq: position.seq,
        usi,
      };
    } else
      outgoing = { type, request_id: deps.uuid(), expected_seq: position.seq };
    const pending: Pending = {
      version: 1,
      userId: state.profile!.id,
      gameId: position.gameId,
      command: outgoing,
    };
    if (save({ ...journal, pending })) sendPending();
  }
  enqueue(bootstrap);
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => state,
    join(pool: Pool) {
      enqueue(async () => {
        if (
          !canMutate() ||
          (activeTicket(state.ticket) && !state.position?.result)
        )
          return;
        closeSocket();
        gameId = null;
        target = null;
        update({ position: null, ticket: null });
        if (
          save({
            ...journal,
            match: { kind: 'join', ticketId: deps.uuid(), pool },
          })
        )
          await performMatch();
      });
    },
    ready() {
      enqueue(async () => {
        const ticket = state.ticket;
        if (
          canMutate() &&
          ticket?.state === 'matched' &&
          !ticket.ready &&
          save({
            ...journal,
            match: { kind: 'ready', ticketId: ticket.ticket_id },
          })
        )
          await performMatch();
      });
    },
    cancel() {
      enqueue(async () => {
        const ticket = state.ticket;
        if (
          canMutate() &&
          ticket?.state === 'waiting' &&
          save({
            ...journal,
            match: { kind: 'cancel', ticketId: ticket.ticket_id },
          })
        )
          await performMatch();
      });
    },
    move(usi: USI) {
      enqueue(() => command('move', usi));
    },
    resign() {
      enqueue(() => command('resign'));
    },
    retry() {
      enqueue(async () => {
        clearTimeout(retryTimer);
        clearTimeout(matchTimer);
        update({ error: null });
        if (state.session !== 'ready' || state.storageError) {
          await bootstrap();
          return;
        }
        if (journal.match) await performMatch();
        else {
          try {
            await syncCurrent();
            scheduleMatching();
            if (gameId) requestRefresh();
          } catch (error) {
            handleMatchFailure(error);
          }
        }
      });
    },
    refresh() {
      if (gameId && state.session === 'ready') requestRefresh();
    },
    logout() {
      enqueue(async () => {
        await deps.logout(signal());
        if (!alive) return;
        closeSocket();
        gameId = null;
        clearTimeout(matchTimer);
        clearTimeout(retryTimer);
        journal = emptyJournal();
        update({
          session: 'auth-required',
          profile: null,
          position: null,
          ticket: null,
          pending: null,
          matchOperation: null,
          connection: 'auth-required',
          error: null,
        });
      });
    },
    dispose() {
      alive = false;
      abort.abort();
      closeSocket();
      clearTimeout(refreshTimer);
      clearTimeout(retryTimer);
      clearTimeout(matchTimer);
      listeners.clear();
    },
  };
}

export function browserController(journal: JournalStore): Controller {
  return createController({
    journal,
    ...http,
    openSocket: openGameSocket,
    now: () => performance.now(),
    uuid: () => crypto.randomUUID(),
    random: Math.random,
  });
}
