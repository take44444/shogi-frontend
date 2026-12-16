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
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(120000);
  async function verifyAutoplay(selector) {
    await page.waitForFunction(selector => {
      const music = document.querySelector(selector);
      return music.loop && !music.paused && music.currentTime > 0;
    }, selector);
    assert.equal(await page.locator(selector).evaluate(music => music.volume), 1);
    assert.equal(await page.locator(selector).evaluate(music => music.muted), false);
  }
  await page.goto(server.resolvedUrls.local[0]);
  await verifyAutoplay('#menu-bgm');
  const ratingRequests = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/ratings')) ratingRequests.push(path);
  });
  let releaseRatings;
  const ratingsReady = new Promise(resolve => { releaseRatings = resolve; });
  await openRankedMatch(page, server.resolvedUrls.local[0], { side: 'white', pool: 'byoyomi_30', ratingsReady });
  const local = page.locator('.player-card.local[data-side=gote]');
  const opponent = page.locator('.player-card.opponent[data-side=sente]');
  await local.getByRole('heading', { name: '千景' }).waitFor();
  await opponent.getByRole('heading', { name: '対戦相手' }).waitFor();
  await page.locator('#resign:enabled').waitFor();
  assert.deepEqual(await page.locator('[data-player-rating] [aria-hidden=true]').allTextContents(), ['-', '-']);
  releaseRatings();
  await local.getByText('1617', { exact: true }).waitFor();
  assert.equal(await opponent.locator('[data-player-rating] [aria-hidden=true]').textContent(), '-');
  const expectedRequests = ['/users/alice/ratings', '/users/bob/ratings'];
  assert.deepEqual(ratingRequests.toSorted(), expectedRequests);
  await verifyAutoplay('#match-bgm');
  await page.locator('#resign:enabled').click();
  await page.getByRole('button', { name: '投了する', exact: true }).click();
  await page.waitForFunction(() => {
    const music = document.querySelector('#match-bgm');
    return !music.paused && music.volume > 0 && music.volume < 1;
  }, null, { polling: 50, timeout: 10000 });
  await page.getByText('あなたの負け（投了）', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('#match-bgm').paused, null, { timeout: 10000 });
  assert.deepEqual(ratingRequests.toSorted(), expectedRequests);
  assert.equal(await page.evaluate(() => 'matchPreview' in window), false);
  console.log('本番ビルドで検証 API を公開せず、対局開始と投了を確認しました。');
} finally {
  await browser?.close();
  await server?.close();
  await rm(outDir, { recursive: true, force: true });
}
