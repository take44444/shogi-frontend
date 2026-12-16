import assert from 'node:assert/strict';
import test from 'node:test';
import { connectRankedGame } from '../src/ranked-game.js';

const gameId = 'match:one';
const runningClock = {
  state: 'running', main_remaining_ms: [600_000, 600_000],
  turn_started_at_ms: 50_000, deadline_at_ms: 680_000,
};
const stoppedClock = {
  state: 'stopped', main_remaining_ms: [0, 600_000],
  byoyomi_remaining_ms: [0, 30_000], stopped_at_ms: 680_000,
};
const initialSnapshot = {
  type: 'snapshot', game_id: gameId, seq: '0', turn: 'black', result: null,
  board: [
    { file: 7, rank: 4, owner: 'black', kind: 'pawn' },
    { file: 7, rank: 3, owner: 'white', kind: 'promoted_silver' },
    { file: 3, rank: 3, owner: 'white', kind: 'pawn' },
  ],
  hands: [], legal_moves: ['7d7c+'], clock: runningClock, in_check: false,
  time_control: { initial_main_ms: 600_000, byoyomi_ms: 30_000 },
  server_now_ms: 60_000, black_user_id: 'first', white_user_id: 'second',
};

function setup(t) {
  const sockets = [];
  const updates = [];
  const previous = { WebSocket: globalThis.WebSocket, location: globalThis.location };
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = Socket.OPEN;
    sent = [];

    constructor(url, protocol) {
      super();
      this.url = String(url);
      this.protocol = protocol;
      sockets.push(this);
    }

    receive(data) {
      this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
    }

    send(raw) { this.sent.push(JSON.parse(raw)); }

    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  }
  globalThis.WebSocket = Socket;
  globalThis.location = new URL('https://shogi.invalid/match.html');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const client = connectRankedGame(gameId, state => updates.push(state));
  t.after(() => {
    client.close();
    Object.assign(globalThis, previous);
  });
  return {
    client, sockets, updates,
    get socket() { return sockets.at(-1); },
    get state() { return updates.at(-1); },
  };
}

function movement(seq, usi, legalMoves, extras = {}) {
  return {
    type: 'event', kind: 'move_committed', game_id: gameId, seq, usi,
    result: null, clock: runningClock, legal_moves: legalMoves, in_check: false,
    evaluated_at_ms: 52_000, ...extras,
  };
}

function acceptance(command, seq, extras = {}) {
  return {
    type: 'accepted', request_id: command.request_id, seq, clock: runningClock, result: null,
    ...extras,
  };
}

test('waits for both acceptance and committed position, and applies capture, promotion and drop', t => {
  const game = setup(t);
  const { client, socket } = game;
  assert.equal(game.state.phase, 'connecting');
  assert.equal(socket.url, 'wss://shogi.invalid/ws/games/match%3Aone');
  assert.equal(socket.protocol, 'shogi.realtime.v1');
  assert.equal(client.resign(), false);
  const startSeq = '9007199254740992';
  socket.receive({ ...initialSnapshot, seq: startSeq });
  const initial = game.state.snapshot;
  assert.equal(game.state.phase, 'active');
  assert.equal(client.move('7d7c'), false);
  assert.equal(client.move('7d7c+'), true);
  assert.equal(client.resign(), false);
  const [move] = socket.sent;
  assert.deepEqual(move, { type: 'move', request_id: move.request_id, expected_seq: startSeq, usi: '7d7c+' });
  socket.receive(acceptance(move, '9007199254740993'));
  assert.equal(game.state.phase, 'pending');
  assert.equal(game.state.snapshot.seq, startSeq);
  socket.receive(movement('9007199254740993', '7d7c+', ['3c3d'], { in_check: true }));
  const capture = game.state.snapshot;
  assert.equal(game.state.phase, 'active');
  assert.equal(capture.turn, 'white');
  assert.equal(capture.in_check, true);
  assert.equal(capture.last_move, '7d7c+');
  assert.deepEqual(capture.board.find(piece => piece.file === 7), {
    file: 7, rank: 3, owner: 'black', kind: 'promoted_pawn',
  });
  assert.deepEqual(capture.hands, [{ player: 'black', piece: 'silver', count: 1 }]);
  assert.deepEqual(initial.board, initialSnapshot.board);
  assert.deepEqual(initial.hands, []);
  assert.equal(capture.serverNow, initial.serverNow);
  assert.ok(capture.serverNow() >= initialSnapshot.server_now_ms);
  const count = game.updates.length;
  socket.receive(movement('9007199254740993', '7d7c+', ['3c3d']));
  assert.equal(game.updates.length, count);
  socket.receive(movement('9007199254740994', '3c3d', ['S*5e']));
  assert.equal(client.move('S*5e'), true);
  socket.receive(movement('9007199254740995', 'S*5e', []));
  assert.equal(game.state.phase, 'pending');
  assert.deepEqual(game.state.snapshot.hands, []);
  assert.deepEqual(game.state.snapshot.board.find(piece => piece.file === 5), {
    file: 5, rank: 5, owner: 'black', kind: 'silver',
  });
  socket.receive(acceptance(socket.sent[1], '9007199254740995'));
  assert.equal(game.state.phase, 'active');
});

test('reconnects after an unknown outcome and retries the exact request once on the new snapshot', t => {
  const game = setup(t);
  game.socket.receive(initialSnapshot);
  assert.equal(game.client.move('7d7c+'), true);
  const [command] = game.socket.sent;
  game.socket.receive({ type: 'error', request_id: command.request_id, code: 'outcome_unknown' });
  assert.equal(game.state.phase, 'connecting');
  t.mock.timers.tick(400);
  assert.equal(game.sockets.length, 2);
  assert.deepEqual(game.socket.sent, []);
  game.socket.receive({
    ...initialSnapshot, seq: '1', turn: 'white', server_now_ms: 75_000,
    board: [
      { file: 7, rank: 3, owner: 'black', kind: 'promoted_pawn' },
      { file: 3, rank: 3, owner: 'white', kind: 'pawn' },
    ],
    hands: [{ player: 'black', piece: 'silver', count: 1 }], legal_moves: ['3c3d'],
  });
  assert.equal(game.state.phase, 'pending');
  assert.deepEqual(game.socket.sent, [command]);
  game.socket.receive(acceptance(command, '1'));
  assert.equal(game.state.phase, 'active');
  assert.equal(game.state.snapshot.seq, '1');
  assert.ok(game.state.snapshot.serverNow() >= 75_000);
});

test('refreshes a missing event after acceptance without resending a confirmed command', t => {
  const game = setup(t);
  game.socket.receive(initialSnapshot);
  game.client.move('7d7c+');
  game.socket.receive(acceptance(game.socket.sent[0], '1'));
  t.mock.timers.tick(6000);
  assert.equal(game.state.phase, 'connecting');
  t.mock.timers.tick(400);
  game.socket.receive({ ...initialSnapshot, seq: '1', turn: 'white', legal_moves: ['3c3d'] });
  assert.deepEqual(game.socket.sent, []);
  assert.equal(game.state.phase, 'active');
});

test('refreshes a stale command and a legacy event without usable legal moves', t => {
  const game = setup(t);
  game.socket.receive(initialSnapshot);
  game.client.resign();
  game.socket.receive({
    type: 'error', request_id: game.socket.sent[0].request_id, code: 'stale_seq', actual_seq: '1',
  });
  assert.equal(game.state.phase, 'connecting');
  t.mock.timers.tick(400);
  game.socket.receive({ ...initialSnapshot, seq: '1', turn: 'white', legal_moves: ['3c3d'] });
  assert.deepEqual(game.socket.sent, []);
  assert.equal(game.state.phase, 'active');
  const legacyMove = movement('2', '3c3d', []);
  delete legacyMove.legal_moves;
  game.socket.receive(legacyMove);
  assert.equal(game.state.phase, 'connecting');
  assert.equal(game.state.snapshot.seq, '1');
});

test('finishes on the stored result, including a system timeout during a pending command', t => {
  const game = setup(t);
  const result = { winner: 'white', reason: 'timeout' };
  game.socket.receive(initialSnapshot);
  game.client.move('7d7c+');
  game.socket.receive({
    type: 'event', kind: 'game_finished', game_id: gameId, seq: '1',
    origin: 'system', result, clock: stoppedClock, evaluated_at_ms: 680_000,
  });
  assert.equal(game.state.phase, 'finished');
  assert.deepEqual(game.state.snapshot.result, result);
  assert.deepEqual(game.state.snapshot.clock, stoppedClock);
  assert.deepEqual(game.state.snapshot.board, initialSnapshot.board);
  assert.deepEqual(game.state.snapshot.legal_moves, []);
  assert.equal(game.client.resign(), false);
  t.mock.timers.tick(9000);
  assert.equal(game.sockets.length, 1);
});

test('receives a checkmating move and stops before the duplicate finish event', t => {
  const game = setup(t);
  const result = { winner: 'black', reason: 'checkmate' };
  game.socket.receive(initialSnapshot);
  game.socket.receive(movement('1', '7d7c+', [], { result, clock: stoppedClock, in_check: true }));
  assert.equal(game.state.phase, 'finished');
  assert.equal(game.state.snapshot.last_move, '7d7c+');
  const count = game.updates.length;
  game.socket.receive({
    type: 'event', kind: 'game_finished', game_id: gameId, seq: '1', result, clock: stoppedClock,
  });
  assert.equal(game.updates.length, count);
});

test('a lost connection preserves the original resignation and restores the terminal result', t => {
  const game = setup(t);
  game.socket.receive({ ...initialSnapshot, turn: 'white' });
  assert.equal(game.client.resign(), true);
  const [resign] = game.socket.sent;
  assert.deepEqual(resign, { type: 'resign', request_id: resign.request_id, expected_seq: '0' });
  game.socket.close();
  t.mock.timers.tick(400);
  game.socket.receive({ ...initialSnapshot, turn: 'white' });
  assert.deepEqual(game.socket.sent, [resign]);
  const result = { winner: 'white', reason: 'resignation' };
  game.socket.receive(acceptance(resign, '1', { result, clock: stoppedClock }));
  assert.equal(game.state.phase, 'pending');
  game.socket.receive({
    type: 'event', kind: 'game_finished', game_id: gameId, seq: '1', result, clock: stoppedClock,
  });
  assert.equal(game.state.phase, 'finished');
  assert.deepEqual(game.state.snapshot.result, result);
});

test('refreshes a sequence gap and ignores messages from the closed connection', t => {
  const game = setup(t);
  const original = game.socket;
  original.receive(initialSnapshot);
  original.receive(movement('2', '7d7c+', ['3c3d']));
  assert.equal(game.state.phase, 'connecting');
  assert.equal(game.state.snapshot.seq, '0');
  t.mock.timers.tick(400);
  original.receive(movement('1', '7d7c+', ['3c3d']));
  assert.equal(game.state.snapshot.seq, '0');
  game.socket.receive({ ...initialSnapshot, seq: '2' });
  assert.equal(game.state.phase, 'active');
  assert.equal(game.state.snapshot.seq, '2');
});
