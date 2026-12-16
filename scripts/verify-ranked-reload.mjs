import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;

try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage();
  const errors = [];
  const requests = [];
  let committed = null;
  page.on('pageerror', error => errors.push(error.message));
  await page.route(url => url.pathname === '/wire-test', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><script type="module">
      import { connectRankedGame } from '/src/ranked-game.js';
      const params = new URLSearchParams(location.search);
      window.game = connectRankedGame(params.get('game'), state => { window.gameState = state; }, params.get('side'));
      window.addEventListener('pagehide', () => window.game.close());
    </script>`,
  }));
  await page.routeWebSocket('**/ws/games/*', socket => {
    const game = new URL(socket.url()).pathname.split('/').at(-1);
    const committedHere = game === 'first' && committed;
    socket.onMessage(raw => {
      const command = JSON.parse(raw);
      requests.push({ game, command });
      if (!committed) {
        committed = command;
        return;
      }
      socket.send(JSON.stringify({
        type: 'accepted', request_id: command.request_id, seq: '1', result: null,
      }));
    });
    socket.send(JSON.stringify({
      type: 'snapshot', game_id: game, seq: committedHere ? '1' : '0', result: null,
      board: [{ file: 7, rank: committedHere ? 6 : 7, owner: 'black', kind: 'pawn' }],
      hands: [], turn: committedHere ? 'white' : 'black',
      legal_moves: committedHere ? ['3c3d'] : ['7g7f'], server_now_ms: Date.now(),
    }));
  });

  const url = (game, side) => new URL(`/wire-test?game=${game}&side=${side}`, server.resolvedUrls.local[0]).href;
  const active = () => page.waitForFunction(() => window.gameState?.phase === 'active');
  await page.goto(url('first', 'black'));
  await active();
  assert.equal(await page.evaluate(() => window.game.move('7g7f')), true);
  await page.waitForFunction(() => window.gameState.phase === 'pending');
  assert.equal(requests.length, 1);

  await page.goto(url('second', 'black'));
  await active();
  await page.goto(url('first', 'white'));
  await active();
  assert.equal(requests.length, 1);

  await page.goto(url('first', 'black'));
  await active();
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(await page.evaluate(() => window.gameState.snapshot.seq), '1');

  await page.reload();
  await active();
  assert.equal(requests.length, 2);
  assert.deepEqual(errors, []);
  console.log('A lost receipt replays the original command once and stays scoped to the same game and side.');
} finally {
  await browser?.close();
  await server.close();
}
