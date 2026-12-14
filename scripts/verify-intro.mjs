import { assertGameFraming, assertOriginalCamera } from './verify-game-framing.mjs';
import { assertStagePresentation, verifyStageLayouts } from './verify-stage-layout.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

async function verifyScene() {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  page.setDefaultNavigationTimeout(120000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + 'intro.html');
  await page.waitForFunction(() => window.introReview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0);
  const snapshot = () => page.evaluate(() => window.introReview.snapshot());
  const first = await snapshot();
  await assertStagePresentation(page, 'intro desktop');
  assert.equal(first.projection, 'perspective');
  assert.equal(first.background.source, '/artwork/sakura-skyline-v1.png');
  assert.equal(first.background.kind, 'distant-plane');
  assert.equal(first.background.displayOnly, true);
  assert.ok(first.background.width > 0 && Math.abs(first.background.width / first.background.height - 2) < 0.01);
  assert.equal(first.intro.status, 'paused');
  assert.equal(first.intro.progress, 0);
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-start.png', timeout: 120000 });
  const lowerRight = await page.evaluate(async () => {
    const image = new Image();
    image.src = window.introReview.capture();
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(Math.floor(canvas.width * 0.938), Math.floor(canvas.height * 0.932), 1, 1).data].slice(0, 3);
  });
  assert.ok(lowerRight.reduce((sum, value) => sum + value, 0) > 120, 'The lower-right opening must show the distant scene, not an unfilled dark patch');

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
  const canvasOrigin = () => page.locator('canvas').evaluate(node => { const rect = node.getBoundingClientRect(); return { left: rect.left, top: rect.top }; });
  assertGameFraming(end, await canvasOrigin(), 'intro end');
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-end.png', timeout: 120000 });

  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const frameStep = 20;
  const { duration } = first.intro;
  await page.locator('#intro-play').click();
  await page.clock.fastForward(frameStep);
  await page.clock.fastForward(duration / 2);
  const playing = await page.evaluate(() => window.introReview.intro.snapshot());
  assert.equal(playing.status, 'playing');
  assert.ok(playing.progress > 0 && playing.progress < 1);
  await page.locator('#intro-pause').click();
  const paused = await snapshot();
  assert.equal(paused.intro.status, 'paused');
  assert.equal(paused.intro.progress, playing.progress);
  await page.clock.fastForward(duration);
  await page.locator('#viewport').screenshot({ path: 'test-results/intro-paused.png', timeout: 120000 });
  assert.deepEqual((await snapshot()).camera, paused.camera, 'Pause must keep the visible camera still');
  await page.locator('#intro-play').click();
  await page.clock.fastForward(frameStep);
  await page.clock.fastForward(duration);
  const completed = await snapshot();
  assert.equal(completed.intro.status, 'complete');
  assert.deepEqual(completed.camera, end.camera, 'Playback must reach the exact original pose');

  const resizedViewport = { width: 844, height: 650 };
  await page.setViewportSize(resizedViewport);
  await page.waitForFunction(expectedWidth => {
    const canvas = document.querySelector('canvas');
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio, 2);
    return width === expectedWidth && canvas.width === Math.floor(width * dpr) && canvas.height === Math.floor(height * dpr);
  }, resizedViewport.width, { polling: 100 });
  await page.clock.fastForward(frameStep);
  await assertStagePresentation(page, 'intro resized');
  const resized = await snapshot();
  assert.ok(Math.abs(resized.viewport.width / resized.viewport.height - 16 / 9) < 0.01);
  assertGameFraming(resized, await canvasOrigin(), 'intro resized');

  await page.close();
  const retina = await browser.newPage({ viewport: { width: 844, height: 650 }, deviceScaleFactor: 2 });
  retina.setDefaultNavigationTimeout(120000);
  retina.on('pageerror', error => errors.push(error.message));
  await retina.goto(new URL('/intro.html', server.resolvedUrls.local[0]).href);
  await retina.waitForFunction(() => window.introReview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  assert.equal(await retina.locator('[role="alert"]').count(), 0);
  await assertStagePresentation(retina, 'intro retina');
  await retina.locator('#intro-skip').click();
  assert.equal(await retina.evaluate(() => window.introReview.snapshot().intro.status), 'complete');
  await retina.locator('#viewport').screenshot({ path: 'test-results/intro-retina.png', timeout: 120000 });
  await retina.close();
  const result = { ok: true, poses: ['start', 'middle', 'end'], pause: true, replay: true, naturalCompletion: true, resize: true, viewports: ['1600×1000 DPR1', '844×650 DPR1', '844×650 DPR2'], canvasPresentation: 'pixel-aligned origin, unscaled, buffer matches display and DPR', skyline: first.background, endCamera: end.camera, browserErrors: [...errors] };
  assert.deepEqual(errors, []);
  await fs.writeFile('test-results/intro-scene-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
  return result;
}

async function verifyMatch(endCamera) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultNavigationTimeout(120000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  await page.waitForFunction(() => window.matchPreview.intro.snapshot().status === 'complete', undefined, { timeout: 60000 });
  const match = await page.evaluate(() => window.matchPreview.snapshot());
  assertOriginalCamera(match, 'match natural completion');
  assert.deepEqual(match.camera, endCamera);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  await page.evaluate(() => window.matchPreview.intro.seek(0.35));
  assert.equal(await page.locator('#resign').isEnabled(), false);
  assert.equal(await page.locator('.player-card').first().isVisible(), false);
  await page.locator('#skip-intro').press('Enter');
  assert.equal(await page.locator('#skip-intro').isVisible(), false);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  assert.deepEqual((await page.evaluate(() => window.matchPreview.snapshot())).camera, endCamera);

  await page.close();
  const reduced = await browser.newPage({ viewport: { width: 1600, height: 900 }, reducedMotion: 'reduce' });
  reduced.setDefaultNavigationTimeout(120000);
  reduced.on('pageerror', error => errors.push(error.message));
  await reduced.goto(server.resolvedUrls.local[0]);
  await reduced.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  const reducedState = await reduced.evaluate(() => window.matchPreview.snapshot());
  assert.equal(reducedState.intro.status, 'complete');
  assertOriginalCamera(reducedState, 'match reduced motion');
  assert.deepEqual(reducedState.camera, endCamera);
  assert.equal(await reduced.locator('#skip-intro').isVisible(), false);
  await reduced.route('**/sakura-skyline-v1.png', route => route.abort());
  await reduced.reload();
  await reduced.locator('[role="alert"]').waitFor({ timeout: 120000 });
  assert.equal(await reduced.locator('#resign').isEnabled(), false);
  assert.equal(await reduced.locator('#skip-intro').isVisible(), false);
  await reduced.close();
  assert.deepEqual(errors, []);
  const result = { ok: true, exactMatchPose: true, keyboardSkip: true, reducedMotion: true, backgroundFailure: 'visible, action disabled', browserErrors: [...errors] };
  await fs.writeFile('test-results/intro-match-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
}

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
const errors = [];
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await verifyStageLayouts(browser, server.resolvedUrls.local[0], '/intro.html');
  await fs.mkdir('test-results', { recursive: true });
  let scene;
  if (!process.argv.includes('--match')) scene = await verifyScene();
  else scene = JSON.parse(await fs.readFile('test-results/intro-scene-verification.json', 'utf8'));
  if (!process.argv.includes('--scene')) await verifyMatch(scene.endCamera);
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
