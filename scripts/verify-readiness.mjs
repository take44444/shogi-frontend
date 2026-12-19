import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const ticketId = 'ca836d0c-7ca5-4dfc-a946-43463577eca4';
const gameId = 'f122a0c0-2c03-4ae2-8ba9-4e4901c6569f';
const readyPath = `/matchmaking/tickets/${ticketId}/ready`;
const currentPath = '/matchmaking/me';
const server = await createServer({ mode: 'verification', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;

try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const gameRequests = [];
  const introRequests = [];
  const recordGameRequest = url => {
    if (new URL(url).pathname === '/match-intro.mp4') introRequests.push(url);
    if (/^\/(matchmaking|ws\/games|models|artwork\/player-hud|users)\/|^\/me$/.test(new URL(url).pathname)) gameRequests.push(url);
  };
  page.on('request', request => recordGameRequest(request.url()));
  page.on('websocket', socket => recordGameRequest(socket.url()));
  for (const query of ['', '?ticket_id=', '?ticket_id=invalid']) {
    await page.goto(new URL(`/match.html${query}`, server.resolvedUrls.local[0]).href);
    await page.getByText('対局を開始できませんでした', { exact: true }).waitFor({ timeout: 5000 });
    assert.equal(await page.getByRole('link', { name: 'メニューに戻る' }).getAttribute('href'), '/');
    assert.equal(await page.locator('#resign').isEnabled(), false);
    assert.deepEqual(gameRequests, []);
  }
  const matched = { ticket_id: ticketId, game_id: gameId, side: 'black', pool: 'ten_minute_30', state: 'matched', ready: true };
  const playing = { ticket_id: ticketId, game_id: gameId, side: 'black', pool: 'ten_minute_30', state: 'playing' };
  let deadline;
  let ready = false;
  let ticketState = 'matched';
  let confirms = 0;

  await page.route(url => url.pathname === '/me', route => route.fulfill({ json: { id: 'alice', display_name: '灯里' } }));
  await page.route('**/users/*/ratings', route => route.fulfill({ status: 503 }));
  await page.route(`**${readyPath}`, async route => {
    assert.equal(route.request().method(), 'POST');
    assert.equal(await page.evaluate(() => window.matchPreview?.intro.snapshot().status), 'complete');
    confirms += 1;
    if (confirms === 1) return route.fulfill({ status: 503 });
    if (ticketState === 'voided') return route.fulfill({ json: { ticket_id: ticketId, state: 'voided', pool: 'ten_minute_30' } });
    if (ticketState === 'playing') return route.fulfill({ json: playing });
    ready = true;
    return route.fulfill({ json: { ...matched, ready_deadline: deadline } });
  });
  await page.route(`**${currentPath}`, async route => {
    assert.equal(route.request().method(), 'GET');
    deadline ??= Date.now() + 60_000;
    const ticket = ticketState === 'matched'
      ? { ...matched, ready, ready_deadline: deadline }
      : { ...playing, state: ticketState };
    return route.fulfill({ json: { state: ticket.state, ticket } });
  });

  await page.routeWebSocket(`**/ws/games/${gameId}`, socket => {
    const now = Date.now();
    socket.send(JSON.stringify({
      type: 'snapshot', game_id: gameId, seq: '0', turn: 'black',
      board: [{ file: 7, rank: 7, owner: 'black', kind: 'pawn' }],
      hands: [], legal_moves: ['7g7f'], in_check: false, result: null,
      black_user_id: 'alice', white_user_id: 'bob', server_now_ms: now,
      time_control: { initial_main_ms: 600000, byoyomi_ms: 30000 },
      clock: { state: 'running', main_remaining_ms: [600000, 600000], turn_started_at_ms: now, deadline_at_ms: now + 630000 },
    }));
  });

  const matchUrl = new URL('/match.html', server.resolvedUrls.local[0]);
  matchUrl.searchParams.set('ticket_id', ticketId);
  const name = '相手の準備を待っています';
  const band = page.getByText(name, { exact: true });
  const start = page.getByRole('status').filter({ hasText: /^対局開始$/ });
  const canvas = page.locator('#viewport canvas');
  const resign = page.locator('#resign');
  const initialTime = page.locator('[data-side=sente] [data-time]');
  const geometry = () => Promise.all(
    [canvas, page.locator('[data-side=sente]'), page.locator('[data-side=gote]')].map(node => node.boundingBox()),
  );
  const firstPoll = page.waitForResponse(response => ready && new URL(response.url()).pathname === currentPath);
  const introMusic = page.locator('#intro-bgm');
  const sound = page.locator('.sound-toggle');
  let soundVisibleWhileLoading;
  let silentWhileLoading;
  await page.route('**/pieces/ichiji/Pawn.glb', async route => {
    soundVisibleWhileLoading = await sound.isVisible();
    silentWhileLoading = await introMusic.evaluate(audio => audio.paused && audio.played.length === 0);
    await route.continue();
  }, { times: 1 });
  await page.goto(matchUrl.href);
  await page.waitForFunction(() => window.matchPreview?.intro.snapshot().status === 'playing', null, { polling: 50 });
  assert.equal(silentWhileLoading, true);
  assert.equal(soundVisibleWhileLoading, false);
  await sound.waitFor();
  const playingIntroMusic = page.waitForFunction(() => {
    const audio = document.querySelector('#intro-bgm');
    return window.matchPreview?.intro.snapshot().status === 'playing' && !audio.paused && audio.currentTime > 0;
  }, null, { polling: 50 });
  await page.keyboard.press('Shift');
  await playingIntroMusic;
  await band.waitFor();
  await firstPoll;
  assert.equal(await introMusic.evaluate(audio => !audio.paused && audio.volume === .5), true);
  assert.equal(await page.locator('#match-bgm').evaluate(audio => audio.paused), true);
  await page.getByText('灯里', { exact: true }).waitFor();
  assert.equal(await page.getByText('対戦相手', { exact: true }).isVisible(), true);
  assert.equal(gameRequests.some(url => new URL(url).pathname.startsWith('/users/')), false);
  assert.equal(await start.isVisible(), false);
  assert.equal(confirms, 2);
  assert.equal(await initialTime.textContent(), '10:00');
  assert.equal(await resign.isEnabled(), false);
  assert.equal(await canvas.evaluate(node => !!node.closest('[inert]')), true);
  assert.equal(await page.locator('[data-side=sente] .player-turn').isVisible(), false);

  const desktopLayout = await geometry();
  const [desktopBoard] = desktopLayout;
  const desktopSound = await sound.boundingBox();
  let bounds = await band.boundingBox();
  assert.ok(bounds.y >= desktopBoard.y && bounds.y + bounds.height <= desktopBoard.y + desktopBoard.height);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => document.querySelector('canvas').getBoundingClientRect().width === innerWidth);
  const portraitLayout = await geometry();
  const [portraitBoard] = portraitLayout;
  const button = await sound.boundingBox();
  const scale = portraitBoard.width / desktopBoard.width;
  assert.ok(Math.abs(button.width - desktopSound.width * scale) < .02,
    `Sound button width ${button.width}, expected ${desktopSound.width * scale}`);
  assert.ok(Math.abs(button.height - desktopSound.height * scale) < .02);
  const top = button.y - portraitBoard.y;
  assert.ok(Math.abs(top - (desktopSound.y - desktopBoard.y) * scale) < .02);
  assert.ok(Math.abs(button.x - portraitBoard.x - (desktopSound.x - desktopBoard.x) * scale) < .02);
  const right = portraitBoard.x + portraitBoard.width - button.x - button.width;
  assert.ok(top >= 0 && top < button.height && right >= 0 && right < button.width,
    `Sound button must stay inside the upper-right corner of the board (top ${top}, right ${right})`);
  assert.ok(button.y + button.height <= (await resign.boundingBox()).y, 'Sound button must clear the resign button');
  bounds = await band.boundingBox();
  assert.ok(bounds.y >= portraitBoard.y && bounds.y + bounds.height <= portraitBoard.y + portraitBoard.height);
  assert.ok(bounds.width > 160);

  const fading = page.waitForFunction(() => {
    const audio = document.querySelector('#intro-bgm');
    return !audio.paused && audio.volume > 0 && audio.volume < .5;
  }, null, { polling: 50 });
  ticketState = 'playing';
  await start.waitFor();
  const startBounds = await start.boundingBox();
  assert.ok(Math.abs(startBounds.y + startBounds.height / 2 - portraitBoard.y - portraitBoard.height / 2) < 2);
  await band.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.locator('[data-player-rating] [aria-hidden=true]').allTextContents(), ['-', '-']);
  assert.equal(await resign.isEnabled(), true);
  assert.equal(await canvas.evaluate(node => !!node.closest('[inert]')), false);
  assert.equal(await page.locator('[data-side=sente] .player-turn').isVisible(), true);
  assert.deepEqual(await geometry(), portraitLayout);
  await start.waitFor({ state: 'hidden' });
  await fading;
  await page.waitForFunction(() => document.querySelector('#intro-bgm').paused && !document.querySelector('#match-bgm').paused);
  assert.equal(await introMusic.evaluate(audio => audio.volume), 0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.querySelector('canvas').getBoundingClientRect().width === innerWidth);
  assert.deepEqual(await geometry(), desktopLayout);
  await page.waitForFunction(() => document.querySelector('[data-side=sente] [data-time]').textContent !== '10:00');

  const confirmsAtStart = confirms;
  assert.ok(introRequests.length > 0);
  introRequests.length = 0;
  ticketState = 'voided';
  await page.reload();
  await page.getByText('対局を開始できませんでした', { exact: false }).waitFor();
  assert.equal(await band.isVisible(), false);
  assert.equal(await start.isVisible(), false);
  assert.equal(await resign.isEnabled(), false);
  assert.equal(await initialTime.textContent(), '10:00');
  assert.equal(confirms, confirmsAtStart);

  ticketState = 'playing';
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('#resign').disabled);
  assert.equal(await introMusic.evaluate(audio => audio.played.length), 0);
  assert.equal(await page.locator('.versus').count(), 0);
  assert.deepEqual(introRequests, [], 'Rejoining a game does not fetch the intro movie');
  assert.equal(await sound.isVisible(), true);
  assert.equal(await resign.isEnabled(), true);
  assert.equal(confirms, confirmsAtStart);
  await start.waitFor({ state: 'hidden' });

  ticketState = 'matched';
  ready = false;
  deadline = undefined;
  await page.clock.install();
  await page.reload();
  await page.waitForFunction(() => window.matchPreview?.intro.snapshot().status === 'playing', null, { polling: 50 });
  await page.evaluate(() => window.matchPreview.intro.seek(.5));
  assert.equal(await page.locator('.versus').isVisible(), true);
  await page.clock.fastForward(16_000);
  assert.equal(await page.evaluate(() => window.matchPreview.intro.snapshot().status), 'paused');
  assert.equal(confirms, confirmsAtStart);
  const confirmation = page.waitForResponse(response => new URL(response.url()).pathname === readyPath);
  await page.clock.fastForward(40_000);
  await confirmation;
  assert.equal(await page.locator('.versus').count(), 0);
  await band.waitFor();
  assert.equal(confirms, confirmsAtStart + 1);

  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, afterIntro: true, retry: true, fixedBoardAndHud: true, bothReady: true, startNotice: true, automaticReady: true, voided: true, readinessDeadline: true }));
} finally {
  await browser?.close();
  await server.close();
}
