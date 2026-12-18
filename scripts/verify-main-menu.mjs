import assert from 'node:assert/strict';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;

try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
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
  const profiles = {
    alice: { id: 'alice', display_name: '灯里', created_at: 1797552000 },
    bob: { id: 'bob', display_name: null, created_at: 1797552000 },
  };
  const saves = [];
  let saveStatus = 503;
  let failNextProfile = false;
  let releaseSave;
  const heldSave = new Promise(resolve => { releaseSave = resolve; });
  const matchmakingRequests = [];
  let releaseRatings;
  const heldRatings = new Promise(resolve => { releaseRatings = resolve; });
  const joins = [];
  const heartbeats = [];
  let releaseHeartbeat;
  const heldHeartbeat = new Promise(resolve => { releaseHeartbeat = resolve; });
  const cancellations = [];
  let soundVisibleWhileLoading;
  await page.route(url => url.pathname === '/me', async route => {
    soundVisibleWhileLoading ??= await page.locator('.sound-toggle').isVisible();
    const profile = secondAccount ? profiles.bob : profiles.alice;
    if (!authenticated) return route.fulfill({ status: 401 });
    if (route.request().method() === 'GET') {
      if (failNextProfile) {
        failNextProfile = false;
        return route.fulfill({ status: 503 });
      }
      return route.fulfill({ json: profile });
    }
    assert.equal(route.request().method(), 'PATCH');
    assert.equal(profile.id, 'bob');
    const payload = route.request().postDataJSON();
    saves.push(payload);
    if (saveStatus === 401) authenticated = false;
    if (saveStatus !== 200) return route.fulfill({ status: saveStatus });
    await heldSave;
    profile.display_name = payload.display_name.trim();
    return route.fulfill({ json: profile });
  });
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
    return route.fulfill({ status: 303, headers: { location: '/' } });
  });
  await page.route('**/matchmaking/**', async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    matchmakingRequests.push(pathname);
    if (!authenticated) return route.fulfill({ status: 401 });
    if (secondAccount && profiles.bob.display_name === null) {
      return route.fulfill({ status: 403, json: { code: 'nickname_required' } });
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
  const sound = page.getByRole('button', { name: 'サウンド', exact: true, pressed: true });
  await sound.waitFor();
  assert.equal(soundVisibleWhileLoading, false);
  assert.equal(await page.getByRole('button').count(), 3);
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
  const elements = [page.locator('.menu-player-card'), page.locator('.menu-character'), ranked, casual, sound];
  await page.waitForFunction(() => document.querySelector('.menu-surface').style.getPropertyValue('--stage-scale'));
  assert.deepEqual(await stage.boundingBox(), { x: 0, y: 0, width: 1600, height: 900 });
  const reference = await Promise.all(elements.map(element => element.boundingBox()));
  const { x } = await actions.boundingBox();
  const [, , rankedBox, casualBox] = reference;
  assert.deepEqual([rankedBox, casualBox], [
    { x, y: 362, width: 672, height: 172 },
    { x, y: 558, width: 672, height: 172 },
  ]);
  const gapCenter = { x: x + rankedBox.width / 2, y: (rankedBox.y + rankedBox.height + casualBox.y) / 2 };
  assert.equal(await page.evaluate(({ x, y }) =>
    Boolean(document.elementFromPoint(x, y)?.closest('.matchmaking-button')), gapCenter), false);

  for (const viewport of [{ width: 1280, height: 801 }, { width: 1921, height: 900 }, { width: 1920, height: 1080 }, { width: 390, height: 845 }]) {
    await page.setViewportSize(viewport);
    const scale = Math.min(viewport.width / 1600, viewport.height / 900);
    await page.waitForFunction(scale => Number(document.querySelector('.menu-surface').style.getPropertyValue('--stage-scale')) === scale, scale);
    const { x, y, width, height } = await stage.boundingBox();
    assert.ok(Math.abs(width - 1600 * scale) < .02);
    assert.ok(Math.abs(height - 900 * scale) < .02);
    assert.ok(Math.abs(x + width / 2 - viewport.width / 2) < .42);
    assert.ok(Math.abs(y + height / 2 - viewport.height / 2) < .42);

    const button = await sound.boundingBox();
    const top = button.y - y;
    const right = x + width - button.x - button.width;
    assert.ok(top >= 0 && top < button.height && right >= 0 && right < button.width,
      `Sound button must stay inside the upper-right corner of the menu (top ${top}, right ${right})`);

    const dpr = await page.evaluate(() => devicePixelRatio);
    for (const origin of [x, y]) {
      const physical = origin * dpr;
      assert.ok(Math.abs(physical - Math.round(physical)) < dpr / 64 + .001);
    }

    const bounds = await Promise.all(elements.map(element => element.boundingBox()));
    for (const [index, box] of bounds.entries()) {
      const original = reference[index];
      assert.ok(Math.abs(box.width - original.width * scale) < .02,
        `${elements[index]} width ${box.width}, expected ${original.width * scale}`);
      assert.ok(Math.abs(box.height - original.height * scale) < .02);
      assert.ok(Math.abs(box.x - x - original.x * scale) < .02);
      assert.ok(Math.abs(box.y - y - original.y * scale) < .02);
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
  const loginViewport = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 900 });
  const anonymousResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/me');
  await page.goto(origin);
  assert.equal((await anonymousResponse).status(), 401);
  assert.equal(await page.locator('.menu-player-name').textContent(), 'プレイヤー名');
  assert.equal(await page.locator('.menu-player-rating [aria-hidden=true]').textContent(), '-');

  async function assertSilentMenu() {
    assert.deepEqual(await page.locator('audio').evaluateAll(tracks =>
      tracks.map(track => track.paused && track.played.length === 0)), [true, true]);
  }
  const loginDialog = page.getByRole('dialog', { name: 'ログイン', exact: true });
  const login = loginDialog.getByRole('link', { name: 'Google でログイン', exact: true });
  const dialog = page.getByRole('dialog', { name: 'ニックネームを設定' });
  const nickname = dialog.getByRole('textbox', { name: 'ニックネーム' });
  const save = dialog.getByRole('button', { name: '保存して続ける' });
  assert.equal(await dialog.isVisible(), false);

  await loginDialog.waitFor();
  assert.equal(await login.getAttribute('href'), '/auth/google/start');
  assert.equal(await login.evaluate(link => document.activeElement === link), true);
  const blockedLoginRequestCount = matchmakingRequests.length;
  const backgroundRanked = page.locator('#ranked-match');
  await backgroundRanked.evaluate(button => button.focus());
  assert.equal(await login.evaluate(link => document.activeElement === link), true);
  await page.keyboard.press('Escape');
  await page.mouse.click(2, 2);
  const backgroundBox = await backgroundRanked.boundingBox();
  await page.mouse.click(backgroundBox.x + backgroundBox.width - 20, backgroundBox.y + backgroundBox.height / 2);
  assert.equal(await loginDialog.isVisible(), true);
  assert.equal(matchmakingRequests.length, blockedLoginRequestCount);

  for (const viewport of [{ width: 320, height: 568 }, { width: 640, height: 360 }]) {
    await page.setViewportSize(viewport);
    const { x, y, width, height } = await loginDialog.boundingBox();
    assert.ok(x >= 16 && y >= 16);
    assert.ok(x + width <= viewport.width - 16 && y + height <= viewport.height - 16);
    assert.equal(await loginDialog.evaluate(node => node.scrollHeight <= node.clientHeight), true);
    assert.ok((await login.boundingBox()).height >= 44);
  }
  await page.setViewportSize(loginViewport);
  await assertSilentMenu();

  async function signIn(linkName) {
    const response = page.waitForResponse(response => new URL(response.url()).pathname === '/auth/google/start');
    await page.getByRole('link', { name: linkName, exact: true }).click();
    assert.equal((await response).status(), 303);
    await page.waitForURL(new URL('/', origin).href);
    assert.equal(page.context().pages().length, 1);
  }

  await signIn('Google でログイン');
  await page.getByText('灯里', { exact: true }).waitFor();
  await page.getByText('1482', { exact: true }).waitFor();
  assert.equal(await loginDialog.isVisible(), false);
  assert.equal(await dialog.isVisible(), false);

  secondAccount = true;
  matchOnHeartbeat = false;
  const nicknameRejection = page.waitForResponse(response => response.status() === 403);
  await ranked.click();
  const pendingId = new URL((await nicknameRejection).url()).pathname.split('/').at(-1);
  await dialog.waitFor();
  assert.equal(await page.locator('#menu-bgm').evaluate(audio => audio.paused), true);
  assert.equal(await page.locator('.menu-player-rating [aria-hidden=true]').textContent(), '-');
  const blockedRequestCount = matchmakingRequests.length;
  await page.reload();
  await dialog.waitFor();
  assert.equal(await dialog.evaluate(node => node.getAnimations().length), 0);
  assert.equal(await nickname.evaluate(field => document.activeElement === field), true);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.mouse.click(2, 2);
  assert.equal(await dialog.isVisible(), true);
  await assert.rejects(ranked.click({ timeout: 300 }));

  for (const viewport of [{ width: 640, height: 360 }, { width: 390, height: 845 }]) {
    await page.setViewportSize(viewport);
    const { x, y, width, height } = await dialog.boundingBox();
    assert.ok(x >= 16 && y >= 16);
    assert.ok(x + width <= viewport.width - 16 && y + height <= viewport.height - 16);
    assert.equal(await dialog.evaluate(node => node.scrollHeight <= node.clientHeight), true);
    assert.ok(await save.evaluate(button => button.getBoundingClientRect().height >= 44));
    if (process.env.NICKNAME_SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.NICKNAME_SCREENSHOT_DIR, `nickname-${viewport.width}.png`) });
    }
  }

  const alert = dialog.getByRole('alert');
  for (const invalid of ['', '　', '🥚'.repeat(81), '千\n景', '千\u0085景', '千\u2028景', '\ufeff千景', '千\u202e景', '\u0301\u200d', '\u2800']) {
    await nickname.fill(invalid);
    await save.click();
    assert.ok(await alert.textContent(), JSON.stringify(invalid));
    assert.equal(await nickname.getAttribute('aria-invalid'), 'true');
  }
  assert.deepEqual(saves, []);

  const longestNickname = '🥚'.repeat(80);
  await nickname.fill(longestNickname);
  await nickname.press('Enter');
  await alert.getByText(/保存できませんでした/).waitFor();
  assert.equal(await nickname.inputValue(), longestNickname);

  const rawNickname = '　千景👩‍💻　';
  saveStatus = 422;
  await nickname.fill(rawNickname);
  await save.click();
  await alert.getByText(/使用できません/).waitFor();
  assert.equal(await nickname.getAttribute('aria-invalid'), 'true');

  saveStatus = 401;
  await save.click();
  await alert.getByText(/有効期限が切れました/).waitFor();
  assert.equal(await save.isDisabled(), true);
  await assertSilentMenu();
  assert.equal(await dialog.isVisible(), true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    window.nicknameFades = [];
    document.addEventListener('transitionend', event => {
      if (event.target.matches('.nickname-dialog') && !event.pseudoElement && event.propertyName === 'opacity') {
        window.nicknameFades.push(getComputedStyle(event.target).opacity);
      }
    });
  });
  await signIn('Google で再ログイン');
  await dialog.waitFor();
  await page.waitForFunction(() => window.nicknameFades.includes('1'));
  assert.equal(await nickname.evaluate(field => document.activeElement === field), true);

  saveStatus = 200;
  await nickname.fill(rawNickname);
  const saving = dialog.getByRole('button', { name: '保存しています…' });
  await save.click();
  await saving.waitFor();
  await page.keyboard.press('Enter');
  assert.equal(await dialog.isVisible(), true);
  assert.equal(matchmakingRequests.length, blockedRequestCount);
  await assertSilentMenu();
  releaseSave();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(await page.evaluate(() => window.nicknameFades), ['1', '0']);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByText('千景👩‍💻', { exact: true }).waitFor();
  await cancel.waitFor();
  assert.deepEqual(saves, [
    { display_name: longestNickname },
    ...Array.from({ length: 3 }, () => ({ display_name: rawNickname })),
  ]);
  assert.equal(joins.at(-1), pendingId);
  await page.waitForFunction(() => document.querySelector('#menu-bgm').played.length > 0);
  assert.equal(await page.locator('.menu-player-rating [aria-hidden=true]').textContent(), '-');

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

  authenticated = false;
  const expiredSession = page.waitForResponse(response =>
    response.request().method() === 'PUT' && response.status() === 401);
  await ranked.click();
  const expiredTicketId = new URL((await expiredSession).url()).pathname.split('/').at(-1);
  await loginDialog.waitFor();
  assert.equal(await page.locator('audio').evaluateAll(tracks => tracks.every(track => track.paused)), true);
  assert.equal(await login.evaluate(link => document.activeElement === link), true);
  failNextProfile = true;
  const beforeProfileRetry = matchmakingRequests.length;
  await signIn('Google でログイン');
  await page.getByText(/プレイヤー情報を読み込めませんでした/).waitFor();
  assert.equal(matchmakingRequests.length, beforeProfileRetry);
  await page.getByRole('button', { name: '再試行' }).click();
  await page.getByText('千景👩‍💻', { exact: true }).waitFor();
  await cancel.waitFor();
  assert.equal(joins.at(-1), expiredTicketId);
  assert.equal(await loginDialog.isVisible(), false);
  assert.equal(await dialog.isVisible(), false);
  await cancel.click();
  await ranked.waitFor();
  await aura.waitFor();
  assert.equal(await petals.count(), 2);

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
  console.log('Main menu login, nickname setup, validation, failed saves, same-tab relogin, pool rating, layout, motion, ranked recovery and cancellation, and ticket handoff verified.');
} finally {
  await browser?.close();
  await server.close();
}
