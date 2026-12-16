import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;

try {
  browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1.25, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let coreRequested = false;
  page.on('request', request => {
    if (request.url().includes('/live2dcubismcore.min.js')) coreRequested = true;
  });

  const origin = server.resolvedUrls.local[0];
  let ticket = null;
  let matchOnHeartbeat = false;
  const joins = [];
  const heartbeats = [];
  let releaseHeartbeat;
  const heldHeartbeat = new Promise(resolve => { releaseHeartbeat = resolve; });
  const cancellations = [];
  await page.route('**/matchmaking/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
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

  const ranked = page.getByRole('button', { name: /^ランクマッチ/ });
  const casual = page.getByRole('button', { name: /^カジュアルマッチ/ });
  await page.goto(origin);
  await ranked.waitFor();
  await casual.waitFor();
  assert.equal(await page.getByRole('button').count(), 2);
  assert.equal(await casual.isDisabled(), true);
  assert.match(await casual.textContent(), /準備中/);
  await page.waitForFunction(() => {
    const images = performance.getEntriesByType('resource').map(({ name }) => name);
    return ['rainbow-lantern-town', 'ranked-match', 'casual-match'].every(asset => images.some(name => name.includes(asset)));
  });
  const portrait = page.getByRole('img', { name: 'こはる', exact: true });
  await portrait.waitFor();
  assert.equal(await portrait.evaluate(async image => {
    await image.decode();
    return image.naturalWidth > 0;
  }), true);
  assert.equal(await page.locator('.menu-character canvas').count(), 0);

  const stage = page.locator('.main-menu');
  const elements = [page.locator('.menu-player-card'), page.locator('.menu-character'), ranked, casual];
  await page.waitForFunction(() => document.querySelector('.menu-surface').style.getPropertyValue('--stage-scale'));
  assert.deepEqual(await stage.boundingBox(), { x: 0, y: 0, width: 1600, height: 900 });
  const reference = await Promise.all(elements.map(element => element.boundingBox()));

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
  await page.reload();
  const cancel = page.getByRole('button', { name: '検索をキャンセル' });
  await cancel.waitFor();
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

  const legacy = new URL(origin);
  legacy.searchParams.set('ticket_id', joins[2]);
  legacy.searchParams.set('test', 'keep');
  legacy.hash = '#match';
  await page.goto(legacy.href);
  await page.waitForURL(url => url.pathname === '/match.html');
  const redirected = new URL(page.url());
  assert.equal(redirected.search, legacy.search);
  assert.equal(redirected.hash, legacy.hash);
  assert.equal(coreRequested, false);
  assert.deepEqual(errors, []);
  console.log('Fixed 16:9 main screen layout, artwork, ranked join recovery and in-flight cancellation, recovered ticket renewal and handoff, and legacy URLs verified.');
} finally {
  await browser?.close();
  await server.close();
}
