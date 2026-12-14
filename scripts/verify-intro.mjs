import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { assertGameFraming, assertOriginalCamera } from './verify-game-framing.mjs';
import { assertStagePresentation, verifyStageLayouts } from './verify-stage-layout.mjs';

async function openMatch(options) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(120000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'));
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  return page;
}

async function verifyIntro() {
  const page = await openMatch({ viewport: { width: 1600, height: 1000 } });
  const snapshot = () => page.evaluate(() => window.matchPreview.snapshot());
  const canvasOrigin = () => page.locator('canvas').evaluate(node => {
    const { left, top } = node.getBoundingClientRect();
    return { left, top };
  });
  await page.waitForFunction(() => window.matchPreview.intro.snapshot().status === 'complete');
  const naturalEnd = await snapshot();
  assertOriginalCamera(naturalEnd, 'match natural completion');
  assert.equal(await page.locator('#resign').isEnabled(), true);

  await page.evaluate(() => window.matchPreview.intro.seek(0));
  const first = await snapshot();
  await assertStagePresentation(page, 'intro desktop');
  assert.equal(first.projection, 'perspective');
  assert.equal(first.background.source, '/artwork/sakura-skyline-v1.png');
  assert.equal(first.background.kind, 'distant-plane');
  assert.equal(first.background.displayOnly, true);
  assert.ok(first.background.width > 0 && Math.abs(first.background.width / first.background.height - 2) < 0.01);
  assert.equal(first.intro.status, 'paused');
  assert.equal(first.intro.progress, 0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const frame = await page.locator('canvas').screenshot({ style: '#skip-intro { visibility: hidden; }' });
  const lowerRight = await page.evaluate(async base64 => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return [...context.getImageData(Math.floor(canvas.width * 0.938), Math.floor(canvas.height * 0.932), 1, 1).data].slice(0, 3);
  }, frame.toString('base64'));
  assert.ok(lowerRight.reduce((sum, value) => sum + value, 0) > 120, 'The lower-right opening must show the distant scene');

  await page.evaluate(() => window.matchPreview.intro.seek(0.5));
  const middle = await snapshot();
  assert.equal(middle.intro.progress, 0.5);
  assert.equal(middle.intro.status, 'paused');
  assert.notDeepEqual(middle.camera.position, first.camera.position);
  assert.notDeepEqual(middle.camera.quaternion, first.camera.quaternion);
  assert.equal(await page.locator('#resign').isEnabled(), false);
  assert.equal(await page.locator('.player-card').first().isVisible(), false);
  await page.locator('#skip-intro').press('Enter');
  const end = await snapshot();
  assert.equal(end.intro.status, 'complete');
  assert.equal(end.intro.progress, 1);
  assert.ok(Math.abs(end.elevation - 67) < 1e-6);
  assert.deepEqual(end.camera, naturalEnd.camera);
  assert.equal(await page.locator('#skip-intro').isVisible(), false);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  assertGameFraming(end, await canvasOrigin(), 'intro end');

  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  const frameStep = 20;
  const { duration } = first.intro;
  await page.evaluate(() => window.matchPreview.intro.play());
  await page.clock.fastForward(frameStep);
  await page.clock.fastForward(duration / 2);
  const playing = await page.evaluate(() => {
    const timeline = window.matchPreview.intro.snapshot();
    window.matchPreview.intro.pause();
    return timeline;
  });
  assert.equal(playing.status, 'playing');
  assert.ok(playing.progress > 0 && playing.progress < 1);
  const paused = await snapshot();
  assert.equal(paused.intro.status, 'paused');
  assert.equal(paused.intro.progress, playing.progress);
  await page.clock.fastForward(duration);
  assert.deepEqual((await snapshot()).camera, paused.camera, 'Pause must keep the visible camera still');
  await page.evaluate(() => window.matchPreview.intro.play());
  await page.clock.fastForward(frameStep);
  await page.clock.fastForward(duration);
  const completed = await snapshot();
  assert.equal(completed.intro.status, 'complete');
  assert.deepEqual(completed.camera, end.camera, 'Playback must reach the exact match pose');
  await page.clock.resume();

  const resizedViewport = { width: 844, height: 650 };
  await page.setViewportSize(resizedViewport);
  await page.waitForFunction(expectedWidth => {
    const canvas = document.querySelector('canvas');
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio, 2);
    return width === expectedWidth && canvas.width === Math.floor(width * dpr) && canvas.height === Math.floor(height * dpr);
  }, resizedViewport.width);
  await assertStagePresentation(page, 'intro resized');
  const resized = await snapshot();
  assert.ok(Math.abs(resized.viewport.width / resized.viewport.height - 16 / 9) < 0.01);
  assertGameFraming(resized, await canvasOrigin(), 'intro resized');
  await page.close();

  const reduced = await openMatch({ viewport: resizedViewport, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await assertStagePresentation(reduced, 'reduced motion retina');
  const reducedState = await reduced.evaluate(() => window.matchPreview.snapshot());
  assert.equal(reducedState.intro.status, 'complete');
  assertOriginalCamera(reducedState, 'match reduced motion');
  assert.deepEqual(reducedState.camera, end.camera);
  assert.equal(await reduced.locator('#skip-intro').isVisible(), false);
  await reduced.route('**/sakura-skyline-v1.png', route => route.abort());
  await reduced.reload();
  await reduced.locator('[role="alert"]').waitFor();
  assert.equal(await reduced.locator('#resign').isEnabled(), false);
  assert.equal(await reduced.locator('#skip-intro').isVisible(), false);
  await reduced.close();
}

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
const errors = [];
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await verifyStageLayouts(browser, server.resolvedUrls.local[0]);
  await verifyIntro();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, poses: ['start', 'middle', 'end'], pause: true, replay: true, naturalCompletion: true, keyboardSkip: true, resize: true, reducedMotion: true, backgroundFailure: true }));
} finally {
  await browser?.close();
  await server.close();
}
