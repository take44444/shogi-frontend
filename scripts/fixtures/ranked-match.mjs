import assert from 'node:assert/strict';

const ticketId = 'ca836d0c-7ca5-4dfc-a946-43463577eca4';
const gameId = 'f122a0c0-2c03-4ae2-8ba9-4e4901c6569f';
const byoyomiMs = 30_000;
const backRank = ['lance', 'knight', 'silver', 'gold', 'king', 'gold', 'silver', 'knight', 'lance'];

export const startingBoard = ['white', 'black'].flatMap(owner => {
  const white = owner === 'white';
  return [
    ...backRank.map((kind, index) => ({ file: 9 - index, rank: white ? 1 : 9, owner, kind })),
    ...Array.from({ length: 9 }, (_, index) => ({ file: 9 - index, rank: white ? 3 : 7, owner, kind: 'pawn' })),
    { file: white ? 8 : 2, rank: white ? 2 : 8, owner, kind: 'rook' },
    { file: white ? 2 : 8, rank: white ? 2 : 8, owner, kind: 'bishop' },
  ];
});

export async function openRankedMatch(page, baseURL, {
  players, board = startingBoard, legalMoves = ['5g5f'], side = 'black', pool = 'ten_minute_30', ratingsReady,
} = {}) {
  const ticket = { ticket_id: ticketId, game_id: gameId, side, pool };
  const mainMs = pool === 'byoyomi_30' ? 0 : 600_000;
  let state = 'matched';
  let finish;
  await page.route(url => url.pathname === '/me', route => route.fulfill({ json: side === 'black'
    ? { id: 'alice', display_name: '灯里' }
    : { id: 'bob', display_name: '千景' },
  }));
  await page.route('**/users/*/ratings', async route => {
    const id = new URL(route.request().url()).pathname.split('/')[2];
    assert.ok(['alice', 'bob'].includes(id));
    await ratingsReady;
    return route.fulfill({ json: {
      ten_minute_30: { rating: id === 'alice' ? 1482 : null, completed_rated_games: id === 'alice' ? 1 : 0 },
      byoyomi_30: { rating: id === 'bob' ? 1617 : null, completed_rated_games: id === 'bob' ? 1 : 0 },
    } });
  });
  await page.route('**/matchmaking/me', route => {
    assert.equal(route.request().method(), 'GET');
    return route.fulfill({ json: { state, ticket: { ...ticket, state, players } } });
  });
  await page.route(`**/matchmaking/tickets/${ticketId}/ready`, route => {
    assert.equal(route.request().method(), 'POST');
    state = 'playing';
    return route.fulfill({ json: { ...ticket, state } });
  });
  await page.routeWebSocket(`**/ws/games/${gameId}`, socket => {
    assert.ok(state === 'playing' || state === 'finished');
    const now = Date.now();
    const running = {
      state: 'running', main_remaining_ms: [mainMs, mainMs],
      turn_started_at_ms: now, deadline_at_ms: now + mainMs + byoyomiMs,
    };
    socket.onMessage(raw => {
      const command = JSON.parse(raw);
      assert.equal(command.type, 'resign');
      assert.equal(command.expected_seq, '0');
      const stoppedAt = Date.now();
      const elapsed = stoppedAt - now;
      finish = {
        seq: '1', result: { winner: side === 'black' ? 'white' : 'black', reason: 'resignation' },
        clock: {
          state: 'stopped', main_remaining_ms: [Math.max(0, mainMs - elapsed), mainMs],
          byoyomi_remaining_ms: [Math.max(0, byoyomiMs - Math.max(0, elapsed - mainMs)), byoyomiMs],
          stopped_at_ms: stoppedAt,
        },
      };
      state = 'finished';
      socket.send(JSON.stringify({ type: 'accepted', request_id: command.request_id, ...finish }));
      socket.send(JSON.stringify({ type: 'event', kind: 'game_finished', game_id: gameId, ...finish }));
    });
    socket.send(JSON.stringify({
      type: 'snapshot', game_id: gameId, seq: '0', turn: 'black', result: null,
      board, hands: [], legal_moves: finish ? [] : legalMoves, in_check: false,
      black_user_id: 'alice', white_user_id: 'bob', server_now_ms: now,
      time_control: { initial_main_ms: mainMs, byoyomi_ms: byoyomiMs }, clock: running, ...finish,
    }));
  });

  const url = new URL('/match.html', baseURL);
  url.searchParams.set('ticket_id', ticketId);
  await page.goto(url.href);
}
