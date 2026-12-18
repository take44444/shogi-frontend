import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;

try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.25, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let coreRequested = false;
  await page.route('**/live2dcubismcore.min.js', route => {
    coreRequested = true;
    return route.abort();
  });
  let buttonArtworkRequested = false;
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/assets-src/matchmaking-buttons/')) buttonArtworkRequested = true;
  });

  const origin = server.resolvedUrls.local[0];
  let ticket = null;
  let matchOnHeartbeat = false;
  let authenticated = true;
  let secondAccount = false;
  let unauthenticatedJoin;
  let releaseRatings;
  const heldRatings = new Promise(resolve => { releaseRatings = resolve; });
  const joins = [];
  const heartbeats = [];
  let releaseHeartbeat;
  const heldHeartbeat = new Promise(resolve => { releaseHeartbeat = resolve; });
  const cancellations = [];
  await page.route(url => url.pathname === '/me', route => authenticated
    ? route.fulfill({ json: secondAccount
      ? { id: 'bob', display_name: '千景' }
      : { id: 'alice', display_name: '灯里' },
    })
    : route.fulfill({ status: 401 }));
  await page.route('**/users/alice/ratings', async route => {
    await heldRatings;
    return route.fulfill({ json: {
      ten_minute_30: { rating: 1482, completed_rated_games: 1 },
      byoyomi_30: { rating: 1657, completed_rated_games: 2 },
    } });
  });
  await page.route('**/users/bob/ratings', route => route.fulfill({ json: {
    ten_minute_30: { rating: null, completed_rated_games: 0 },
    byoyomi_30: { rating: 1617, completed_rated_games: 1 },
  } }));
  await page.context().route('**/auth/google/start', route => {
    authenticated = true;
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>ログイン完了</title>' });
  });
  await page.route('**/matchmaking/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (!authenticated) {
      if (request.method() === 'PUT') unauthenticatedJoin = pathname.split('/').at(-1);
      return route.fulfill({ status: 401 });
    }
    if (pathname === '/matchmaking/me') {
      return route.fulfill({ json: { state: ticket?.state ?? 'idle', ticket } });
    }

    const [, , , id, operation] = pathname.split('/');
    assert.match(id, /^[a-f0-9-]{36}$/);
    switch (request.method()) {
      case 'PUT':
        assert.deepEqual(request.postDataJSON(), { pool: 'ten_minute_30' });
        joins.push(id);
        ticket = { ticket_id: id, state: 'waiting', pool: 'ten_minute_30', heartbeat_sequence: 0 };
        if (joins.length === 1) return route.fulfill({ status: 503 });
        return route.fulfill({ status: joins.length === 2 ? 200 : 201, json: ticket });
      case 'POST': {
        assert.equal(operation, 'heartbeat');
        assert.equal(id, ticket.ticket_id);
        const { sequence } = request.postDataJSON();
        assert.ok(sequence > ticket.heartbeat_sequence);
        heartbeats.push(sequence);
        ticket = {
          ...ticket,
          heartbeat_sequence: sequence,
          state: matchOnHeartbeat ? 'matched' : 'waiting',
        };
        const response = ticket;
        if (heartbeats.length === 1) await heldHeartbeat;
        return route.fulfill({ json: response });
      }
      case 'DELETE': {
        assert.equal(id, ticket.ticket_id);
        cancellations.push(id);
        const cancelled = { ...ticket, state: 'cancelled' };
        ticket = null;
        return route.fulfill({ json: cancelled });
      }
      default:
        throw new Error(`Unexpected matchmaking request: ${request.method()} ${pathname}`);
    }
  });
  await page.route('**/match.html*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>対局</title>' }));

  const ranked = page.getByRole('button', { name: 'ランクマッチ', exact: true });
  const casual = page.getByRole('button', { name: 'カジュアルマッチ 準備中', exact: true });
  await page.goto(new URL('/?ticket_id=00000000-0000-4000-8000-000000000001', origin).href);
  await ranked.waitFor();
  await casual.waitFor();
  await page.getByText('灯里', { exact: true }).waitFor();
  assert.equal(await page.locator('.menu-player-rating [aria-hidden=true]').textContent(), '-');
  assert.equal(await page.locator('.menu-player-avatar img').getAttribute('src'), '/artwork/player-hud/characters/koharu.webp');
  assert.equal(await page.locator('.menu-player-details img, .menu-player-emblem').count(), 0);
  assert.equal(await page.getByRole('button').count(), 2);
  assert.equal(await casual.isDisabled(), true);
  await ranked.getByText('RANKED', { exact: true }).waitFor();
  await casual.getByText('CASUAL', { exact: true }).waitFor();
  await casual.getByText('準備中', { exact: true }).waitFor();
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(({ name }) => name.includes('sakura-sky-lanterns')));
  const portrait = page.getByRole('img', { name: 'こはる', exact: true });
  await portrait.waitFor();
  assert.equal(await portrait.evaluate(async image => {
    await image.decode();
    return image.naturalWidth > 0;
  }), true);
  const stage = page.locator('.main-menu');
  const actions = page.locator('.matchmaking-actions');
  const elements = [page.locator('.menu-player-card'), page.locator('.menu-character'), ranked, casual];
  await page.waitForFunction(() => document.querySelector('.menu-surface').style.getPropertyValue('--stage-scale'));
  assert.deepEqual(await stage.boundingBox(), { x: 0, y: 0, width: 1600, height: 900 });
  const reference = await Promise.all(elements.map(element => element.boundingBox()));
  const { x } = await actions.boundingBox();
  assert.deepEqual(reference.slice(2), [
    { x, y: 362, width: 672, height: 172 },
    { x, y: 558, width: 672, height: 172 },
  ]);
  const [rankedBox, casualBox] = reference.slice(2);
  const gapCenter = { x: x + rankedBox.width / 2, y: (rankedBox.y + rankedBox.height + casualBox.y) / 2 };
  assert.equal(await page.evaluate(({ x, y }) =>
    Boolean(document.elementFromPoint(x, y)?.closest('.matchmaking-button')), gapCenter), false);

  for (const viewport of [{ width: 1280, height: 801 }, { width: 1921, height: 900 }, { width: 390, height: 845 }]) {
    await page.setViewportSize(viewport);
    const scale = Math.min(viewport.width / 1600, viewport.height / 900);
    await page.waitForFunction(scale => Number(document.querySelector('.menu-surface').style.getPropertyValue('--stage-scale')) === scale, scale);
    const { x, y, width, height } = await stage.boundingBox();
    assert.ok(Math.abs(width - 1600 * scale) < .02);
    assert.ok(Math.abs(height - 900 * scale) < .02);
    assert.ok(Math.abs(x + width / 2 - viewport.width / 2) < .42);
    assert.ok(Math.abs(y + height / 2 - viewport.height / 2) < .42);

    const dpr = await page.evaluate(() => devicePixelRatio);
    for (const origin of [x, y]) {
      const physical = origin * dpr;
      assert.ok(Math.abs(physical - Math.round(physical)) < dpr / 64 + .001);
    }

    const bounds = await Promise.all(elements.map(element => element.boundingBox()));
    for (const [index, box] of bounds.entries()) {
      const original = reference[index];
      assert.ok(Math.abs(box.x - x - original.x * scale) < .02);
      assert.ok(Math.abs(box.y - y - original.y * scale) < .02);
      assert.ok(Math.abs(box.width - original.width * scale) < .02);
      assert.ok(Math.abs(box.height - original.height * scale) < .02);
    }
  }

  await ranked.focus();
  await ranked.press('Enter');
  await page.getByRole('button', { name: '再試行' }).waitFor();
  releaseRatings();
  await page.reload();
  const cancel = page.getByRole('button', { name: '検索をキャンセル' });
  await cancel.waitFor();
  await page.getByText('1482', { exact: true }).waitFor();
  assert.deepEqual(joins, [joins[0], joins[0]]);
  await page.waitForRequest(request => new URL(request.url()).pathname.endsWith('/heartbeat'));
  assert.equal(await cancel.isEnabled(), true);
  const cancelled = page.waitForResponse(response => response.request().method() === 'DELETE');
  await cancel.click();
  await cancelled;
  releaseHeartbeat();
  await ranked.waitFor();
  assert.deepEqual(cancellations, [joins[0]]);

  await ranked.click();
  await cancel.waitFor();
  matchOnHeartbeat = true;
  await Promise.all([
    page.waitForURL('**/match.html?ticket_id=*', { timeout: 4000 }),
    page.goto(origin, { waitUntil: 'commit' }),
  ]);
  assert.equal(new URL(page.url()).searchParams.get('ticket_id'), joins[2]);
  assert.notEqual(joins[0], joins[2]);
  assert.ok(heartbeats.length > 0);

  authenticated = false;
  ticket = null;
  const anonymousResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/me');
  await page.goto(origin);
  assert.equal((await anonymousResponse).status(), 401);
  assert.equal(await page.locator('.menu-player-name').textContent(), 'プレイヤー名');
  assert.equal(await page.locator('.menu-player-rating [aria-hidden=true]').textContent(), '-');

  async function signInAndRetry(name) {
    const [loginPage] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link', { name: /Google でログイン/ }).click(),
    ]);
    assert.equal(await loginPage.title(), 'ログイン完了');
    await loginPage.close();
    await page.getByRole('button', { name: '再試行' }).click();
    await page.getByText(name, { exact: true }).waitFor();
  }

  await signInAndRetry('灯里');
  await page.getByText('1482', { exact: true }).waitFor();
  await ranked.waitFor();
  authenticated = false;
  matchOnHeartbeat = false;
  secondAccount = true;
  await ranked.click();
  const secondRatings = page.waitForResponse(response => new URL(response.url()).pathname === '/users/bob/ratings');
  await signInAndRetry('千景');
  await secondRatings;
  assert.equal(await page.locator('.menu-player-rating [aria-hidden=true]').textContent(), '-');
  await cancel.waitFor();
  assert.equal(joins.at(-1), unauthenticatedJoin);

  assert.ok(coreRequested);
  const aura = page.locator('.matchmaking-aura');
  const petals = page.locator('.menu-sakura-petals');
  await aura.waitFor();
  await petals.nth(1).waitFor();
  assert.equal(await petals.count(), 2);
  assert.ok(await page.locator('.menu-character').evaluate(character =>
    [character.previousElementSibling, character.nextElementSibling].every(canvas =>
      canvas.matches('canvas.menu-sakura-petals[aria-hidden="true"]')
      && getComputedStyle(canvas).pointerEvents === 'none'),
  ));
  assert.equal(await aura.getAttribute('aria-hidden'), 'true');
  assert.equal(await aura.evaluate(canvas => getComputedStyle(canvas).pointerEvents), 'none');
  assert.deepEqual(await aura.boundingBox(), await actions.boundingBox());

  await cancel.click();
  await ranked.waitFor();

  const auraLight = () => aura.evaluate(async canvas => {
    const pixels = new OffscreenCanvas(84, 44).getContext('2d', { willReadFrequently: true });
    const light = [0, 0];
    for (let frame = 0; frame < 16; frame++) {
      await new Promise(requestAnimationFrame);
      if (frame < 12) continue;
      pixels.clearRect(0, 0, 84, 44);
      pixels.drawImage(canvas, 0, 0, 84, 44);
      const { data } = pixels.getImageData(0, 0, 84, 44);
      for (let i = 3; i < data.length; i += 4) light[Number(i >= data.length / 2)] += data[i];
    }
    return light;
  });
  await page.mouse.move(0, 0);
  const idle = await auraLight();
  assert.ok(idle.every(value => value > 0));
  await ranked.hover();
  const warm = await auraLight();
  await casual.hover();
  const cool = await auraLight();
  assert.ok(warm[0] > idle[0] && warm[0] > cool[0], 'Hovering ranked strengthens the warm aura');
  assert.ok(cool[1] > idle[1] && cool[1] > warm[1], 'Hovering casual strengthens the cool aura');

  const motionCanvases = await page.locator('.matchmaking-aura, .menu-sakura-petals').elementHandles();
  for (const reducedMotion of ['reduce', 'no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion });
    const frames = await petals.evaluateAll(canvases => canvases.map(canvas => canvas.toDataURL()));
    await page.waitForFunction(initialFrames => {
      const canvases = [...document.querySelectorAll('.menu-sakura-petals')];
      return canvases.length === initialFrames.length
        && canvases.every((canvas, index) => canvas.toDataURL() !== initialFrames[index]);
    }, frames, { polling: 100 });
    assert.ok(await page.evaluate(canvases => canvases.every(canvas => canvas.isConnected), motionCanvases));
  }

  assert.equal(buttonArtworkRequested, false);
  assert.deepEqual(errors, []);
  console.log('Main menu profile, pool rating, layout, motion across media settings, ranked join recovery and cancellation, and ticket handoff verified.');
} finally {
  await browser?.close();
  await server.close();
}
