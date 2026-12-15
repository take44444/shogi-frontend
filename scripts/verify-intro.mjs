import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { Line3, Quaternion, Vector3 } from 'three';
import { createServer } from 'vite';
import { assertGameFraming, assertMatchCamera } from './verify-game-framing.mjs';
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
  const page = await openMatch({ viewport: { width: 1120, height: 720 } });
  const snapshot = () => page.evaluate(() => window.matchPreview.snapshot());
  const canvasOrigin = () => page.locator('canvas').evaluate(node => {
    const { left, top } = node.getBoundingClientRect();
    return { left, top };
  });
  await page.waitForFunction(() => window.matchPreview.intro.snapshot().status === 'complete');
  const naturalEnd = await snapshot();
  assertMatchCamera(naturalEnd, 'match natural completion');
  assert.equal(await page.locator('#resign').isEnabled(), true);

  await page.evaluate(() => window.matchPreview.intro.seek(0));
  const first = await snapshot();
  await assertStagePresentation(page, 'intro desktop');
  assert.equal(first.projection, 'perspective');
  assert.equal(first.environment.shaftsVisible, true);
  assert.equal(first.intro.status, 'paused');
  assert.equal(first.intro.progress, 0);
  assert.ok(first.intro.duration >= 4500, 'The longer approach has time to read');
  assert.ok(first.depthOfField?.strength > 0);

  const seek = async progress => {
    await page.evaluate(t => window.matchPreview.intro.seek(t), progress);
    return snapshot();
  };
  const { groundY, metersToWorld: scale, tiers } = first.environment;
  const firstStep = tiers[0].max[2] * scale;
  const approach = await seek(.25);
  assert.ok(first.camera.position[2] - firstStep > 6 * scale, 'The intro opens well back from the stairs');
  for (const pose of [first, approach]) {
    assert.ok(pose.camera.position[1] - groundY < .25 * scale, 'The approach stays close to the cave floor');
  }
  assert.equal(first.camera.position[1], approach.camera.position[1], 'The approach runs parallel to the floor');
  assert.ok(approach.camera.position[2] > firstStep, 'The camera stays in front of the stairs until the climb');
  assert.ok(first.camera.position[2] - approach.camera.position[2] > scale, 'The camera moves toward the stairs');

  const climb = await seek(.48);
  const reveal = await seek(.65);
  assert.equal(climb.camera.position[2], reveal.camera.position[2], 'The camera rises vertically');
  assert.ok(climb.camera.position[1] < reveal.camera.position[1]);
  assert.ok(reveal.camera.position[1] > naturalEnd.camera.position[1], 'The climb goes above the match camera');
  assert.ok(reveal.fitCorners.every(([x, y]) => Math.abs(x) < 1 && Math.abs(y) < 1), 'The rise reveals the whole game set');
  const board = new Vector3(0, reveal.boardBounds.max[1], 0);
  const cameraPosition = new Vector3(...reveal.camera.position);
  const aim = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...reveal.camera.quaternion));
  const focusPoint = cameraPosition.clone().addScaledVector(aim, reveal.depthOfField.focusDistance);
  assert.ok(focusPoint.distanceTo(board) < 1, 'The lens aims and focuses on the board during the reveal');

  const upperDescent = await seek(.76);
  const settle = await seek(.9);
  const descent = new Line3(new Vector3(...upperDescent.camera.position), new Vector3(...naturalEnd.camera.position));
  const settlePosition = new Vector3(...settle.camera.position);
  assert.ok(settlePosition.y < descent.start.y && settlePosition.y > descent.end.y, 'The camera descends toward the match framing');
  assert.ok(descent.closestPointToPoint(settlePosition, true, new Vector3()).distanceTo(settlePosition) < .001,
    'The descent follows a straight line to the match camera');
  for (const { camera } of [first, approach, climb, reveal, upperDescent, settle]) {
    assert.equal(camera.position[0], naturalEnd.camera.position[0], 'The camera stays on the centerline');
    assert.ok(Math.abs(camera.quaternion[1]) < .001 && Math.abs(camera.quaternion[2]) < .001, 'The camera faces straight ahead throughout');
    assert.equal(camera.fov, naturalEnd.camera.fov, 'The field of view stays steady throughout');
  }
  assert.ok(settle.depthOfField.strength < reveal.depthOfField.strength, 'The depth of field fades as the camera settles');
  assert.equal(await page.locator('#resign').isEnabled(), false);
  assert.equal(await page.locator('.player-card').first().isVisible(), false);
  await page.locator('#skip-intro').press('Enter');
  const end = await snapshot();
  assert.equal(end.intro.status, 'complete');
  assert.equal(end.intro.progress, 1);
  assert.equal(end.environment.shaftsVisible, false);
  assert.equal(end.depthOfField, null);
  assert.deepEqual(end.camera, naturalEnd.camera);
  assert.equal(await page.locator('#skip-intro').isVisible(), false);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  assertGameFraming(end, await canvasOrigin(), 'intro end');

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
  assertMatchCamera(reducedState, 'match reduced motion');
  assert.deepEqual(reducedState.camera, end.camera);
  assert.equal(reducedState.depthOfField, null);
  assert.equal(await reduced.locator('#skip-intro').isVisible(), false);
  await reduced.route('**/sanctuary.glb', route => route.abort());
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
  console.log(JSON.stringify({ ok: true, poses: ['ground approach', 'board reveal', 'descent', 'match'], naturalCompletion: true, keyboardSkip: true, resize: true, reducedMotion: true, environmentFailure: true }));
} finally {
  await browser?.close();
  await server.close();
}
