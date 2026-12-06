import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page.setDefaultNavigationTimeout(120000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await fs.mkdir('test-results', { recursive: true });
  await page.goto(server.resolvedUrls.local[0] + 'intro.html');
  await page.waitForFunction(() => window.introReview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0);
  const snapshot = () => page.evaluate(() => window.introReview.snapshot());
  const first = await snapshot();
  assert.equal(first.projection, 'perspective');
  assert.equal(first.intro.status, 'paused');
  assert.equal(first.intro.progress, 0);
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-start.png', timeout: 120000 });

  await page.locator('#intro-progress').evaluate(input => { input.value = '0.5'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  const middle = await snapshot();
  assert.equal(middle.intro.progress, 0.5);
  assert.equal(middle.intro.status, 'paused');
  assert.notDeepEqual(middle.camera.position, first.camera.position);
  assert.notDeepEqual(middle.camera.quaternion, first.camera.quaternion);
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-middle.png', timeout: 120000 });

  await page.locator('#intro-skip').click();
  const end = await snapshot();
  assert.equal(end.intro.status, 'complete');
  assert.equal(end.intro.progress, 1);
  assert.equal(end.camera.fov, 30);
  assert.ok(Math.abs(end.elevation - 67) < 1e-6);
  assert.ok(end.fitCorners.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1));
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-end.png', timeout: 120000 });
  await page.locator('#intro-play').click();
  await page.waitForFunction(() => window.introReview.intro.snapshot().status === 'playing', undefined, { timeout: 30000 });
  await page.locator('#intro-pause').click();
  const paused = await snapshot();
  assert.equal(paused.intro.status, 'paused');
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-paused.png', timeout: 120000 });
  assert.deepEqual((await snapshot()).camera, paused.camera, 'Pause must keep the visible camera still');
  await page.locator('#intro-play').click();
  await page.waitForFunction(() => window.introReview.intro.snapshot().status === 'complete', undefined, { timeout: 60000 });
  assert.deepEqual((await snapshot()).camera, end.camera, 'Playback must reach the exact fitted pose');

  await page.setViewportSize({ width: 844, height: 650 });
  await page.waitForFunction(() => window.introReview.snapshot().viewport.width < 900);
  const resized = await snapshot();
  assert.ok(Math.abs(resized.viewport.width / resized.viewport.height - 16 / 9) < 0.01);
  assert.ok(resized.fitCorners.every(([x, y]) => Math.abs(x) < 1 && Math.abs(y) < 1));

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  await page.waitForFunction(() => window.matchPreview.intro.snapshot().status === 'complete', undefined, { timeout: 60000 });
  const match = await page.evaluate(() => window.matchPreview.snapshot());
  assert.deepEqual(match.camera, end.camera);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  await page.evaluate(() => window.matchPreview.intro.seek(0.35));
  assert.equal(await page.locator('#resign').isEnabled(), false);
  assert.equal(await page.locator('.player-card').first().isVisible(), false);
  await page.locator('#skip-intro').press('Enter');
  assert.equal(await page.locator('#skip-intro').isVisible(), false);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  assert.deepEqual((await page.evaluate(() => window.matchPreview.snapshot())).camera, end.camera);

  const reduced = await browser.newPage({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce' });
  reduced.setDefaultNavigationTimeout(120000);
  reduced.on('pageerror', error => errors.push(error.message));
  await reduced.goto(server.resolvedUrls.local[0]);
  await reduced.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  const reducedState = await reduced.evaluate(() => window.matchPreview.snapshot());
  assert.equal(reducedState.intro.status, 'complete');
  assert.deepEqual(reducedState.camera, end.camera);
  assert.equal(await reduced.locator('#skip-intro').isVisible(), false);
  assert.deepEqual(errors, []);
  const result = { ok: true, poses: ['start', 'middle', 'end'], pause: true, replay: true, naturalCompletion: true, exactMatchPose: true, reducedMotion: true, resize: true, browserErrors: errors };
  await fs.writeFile('test-results/intro-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
