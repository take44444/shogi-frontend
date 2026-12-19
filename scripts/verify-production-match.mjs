import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { openRankedMatch } from './fixtures/ranked-match.mjs';

const outDir = await mkdtemp(join(tmpdir(), 'shogi-match-build-'));
let browser;
let server;
try {
  const bundle = await build({ build: { outDir, emptyOutDir: true }, logLevel: 'error' });
  for (const chunk of bundle.output.filter(item => item.type === 'chunk')) {
    for (const field of ['matchPreview', 'framedMeshes', 'diffuseFaceRadiance']) {
      assert.ok(!chunk.code.includes(field), `${chunk.fileName} contains verification field ${field}`);
    }
  }
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });
  context.setDefaultTimeout(120000);
  async function verifyAutoplay(page, selector) {
    await page.waitForFunction(selector => {
      const music = document.querySelector(selector);
      return music.loop && !music.paused && music.currentTime > 0;
    }, selector);
    assert.equal(await page.locator(selector).evaluate(music => music.volume), .5);
    assert.equal(await page.locator(selector).evaluate(music => music.muted), false);
  }
  const menu = await context.newPage();
  await menu.route(url => url.pathname === '/me', route => route.fulfill({
    json: { id: 'bob', display_name: '千景' },
  }));
  await menu.route('**/users/bob/ratings', route => route.fulfill({ json: {} }));
  await menu.route('**/matchmaking/me', route => route.fulfill({ json: { state: 'idle' } }));
  await menu.goto(server.resolvedUrls.local[0]);
  await verifyAutoplay(menu, '#menu-bgm');
  await menu.waitForFunction(() => document.querySelector('#menu-greeting').currentTime > 0);
  assert.equal(await menu.locator('#menu-greeting').evaluate(voice => voice.volume), .5);
  await menu.getByRole('button', { name: 'サウンド', pressed: true }).click();
  assert.equal(await menu.locator('audio').evaluateAll(tracks => tracks.every(track => track.paused)), true);
  await menu.close();

  const page = await context.newPage();
  const core = process.env.CUBISM_CORE_PATH;
  if (core) {
    await page.route('**/live2dcubismcore.min.js', route => route.fulfill({
      path: core, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' },
    }));
  }
  const sound = page.getByRole('button', { name: 'サウンド', exact: true });
  const ratingRequests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/ratings')) ratingRequests.push(path);
  });
  let releaseRatings;
  const ratingsReady = new Promise(resolve => { releaseRatings = resolve; });
  await openRankedMatch(page, server.resolvedUrls.local[0], { side: 'white', pool: 'byoyomi_30', ratingsReady });
  if (core) {
    await page.waitForFunction(() => document.querySelectorAll('.versus .koharu[data-animated] canvas').length === 2 &&
      document.querySelector('#intro-video').currentTime > .5);
    const moving = await page.locator('.versus .koharu canvas').last().evaluate(async canvas => {
      const context = canvas.getContext('2d');
      const sample = () => context.getImageData(0, 0, canvas.width, canvas.height).data;
      const first = sample();
      await new Promise(resolve => setTimeout(resolve, 500));
      return first.some(Boolean) && sample().some((value, index) => value !== first[index]);
    });
    assert.ok(moving, 'The second portrait displays live frames from the same idle motion');
  }
  const local = page.locator('.player-card.local[data-side=gote]');
  const opponent = page.locator('.player-card.opponent[data-side=sente]');
  await local.getByRole('heading', { name: '千景' }).waitFor();
  await opponent.getByRole('heading', { name: '対戦相手' }).waitFor();
  await page.locator('#resign:enabled').waitFor();
  assert.equal(await page.locator('.versus').count(), 0);
  assert.deepEqual(await page.locator('[data-player-rating] [aria-hidden=true]').allTextContents(), ['-', '-']);
  releaseRatings();
  await local.getByText('1617', { exact: true }).waitFor();
  assert.equal(await opponent.locator('[data-player-rating] [aria-hidden=true]').textContent(), '-');
  const expectedRequests = ['/users/alice/ratings', '/users/bob/ratings'];
  assert.deepEqual(ratingRequests.toSorted(), expectedRequests);
  assert.equal(await sound.getAttribute('aria-pressed'), 'false');
  for (const selector of ['#intro-bgm', '#match-bgm']) {
    assert.equal(await page.locator(selector).evaluate(audio => audio.paused && !audio.played.length), true);
  }
  await sound.click();
  assert.equal(await sound.getAttribute('aria-pressed'), 'true');
  await verifyAutoplay(page, '#match-bgm');
  assert.equal(await page.locator('#intro-bgm').evaluate(audio => audio.paused), true);
  await page.locator('#resign:enabled').click();
  await page.getByRole('button', { name: '投了する', exact: true }).click();
  await page.waitForFunction(() => {
    const music = document.querySelector('#match-bgm');
    return !music.paused && music.volume > 0 && music.volume < .5;
  }, null, { polling: 50, timeout: 10000 });
  await page.getByText('あなたの負け（投了）', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#match-bgm').paused, null, { timeout: 10000 });
  assert.equal(await page.locator('#match-bgm').evaluate(music => music.volume), 0);
  assert.deepEqual(ratingRequests.toSorted(), expectedRequests);
  assert.equal(await page.evaluate(() => 'matchPreview' in window), false);
  console.log('本番ビルドでサウンド設定の引き継ぎ、対局開始と投了、検証 API の非公開を確認しました。');
} finally {
  await browser?.close();
  await server?.close();
  await rm(outDir, { recursive: true, force: true });
}
