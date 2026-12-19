import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { Line3, Quaternion, Vector3 } from 'three';
import { createServer } from 'vite';
import { openRankedMatch } from './fixtures/ranked-match.mjs';
import { assertGameFraming, assertMatchCamera } from './verify-game-framing.mjs';
import { assertStagePresentation, verifyStageLayouts } from './verify-stage-layout.mjs';

async function openMatch(options, { blockVideo = false } = {}) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(120000);
  page.on('pageerror', error => errors.push(error.message));
  if (blockVideo) await page.route('**/match-intro.mp4', route => route.abort());
  await page.route('**/live2dcubismcore.min.js', route => route.abort());
  await openRankedMatch(page, server.resolvedUrls.local[0], blockVideo ? {} : {
    side: 'white',
    players: {
      black: { display_name: '灯里', rating: null },
      white: { display_name: '千景', rating: 1617 },
    },
  });
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'));
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  return page;
}

async function verifyIntro() {
  const page = await openMatch({ viewport: { width: 1120, height: 720 } });
  const snapshot = () => page.evaluate(() => window.matchPreview.snapshot());
  const canvasOrigin = () => page.locator('#viewport canvas').evaluate(node => {
    const { left, top } = node.getBoundingClientRect();
    return { left, top };
  });
  const video = page.locator('#intro-video');
  await page.waitForFunction(() => {
    const movie = document.querySelector('#intro-video');
    return document.querySelector('#loading').hidden && !movie.hidden && !movie.paused && movie.currentTime > 0;
  });
  const playing = await snapshot();
  assert.deepEqual(await page.locator('.versus-side').allTextContents(), ['後手', '先手']);
  assert.deepEqual(await page.locator('.versus-name').allTextContents(), ['千景', '灯里']);
  assert.deepEqual(await page.locator('.versus-rating strong').allTextContents(), ['1617', '-レートなし']);
  await page.waitForFunction(() => {
    const overlay = document.querySelector('.versus');
    return overlay && getComputedStyle(overlay).opacity === '1' && overlay.querySelector('.versus-mark').naturalWidth &&
      [...overlay.querySelectorAll('.koharu img')].every(image => image.naturalWidth && getComputedStyle(image).opacity === '1');
  });
  assert.equal(playing.intro.status, 'playing');
  assert.equal(await page.locator('#resign').isEnabled(), false);
  assert.equal(await video.evaluate(node => node.muted && node.playsInline), true);
  assert.ok(Math.abs(await video.evaluate(node => node.duration * 1000) - playing.intro.duration) < 17);
  assert.deepEqual(await video.boundingBox(), await page.locator('#viewport canvas').boundingBox());
  const clearedAt = await page.waitForFunction(() => {
    if (!document.querySelector('.versus')) return { time: document.querySelector('#intro-video').currentTime };
  });
  assert.ok((await clearedAt.jsonValue()).time >= 4.745, 'The versus overlay clears during the movie at the ceiling');
  await page.locator('#resign:enabled').waitFor();
  assert.equal(await video.isVisible(), false);
  const naturalEnd = await snapshot();
  assert.deepEqual(playing.camera, naturalEnd.camera, 'The 3D board stays at the match pose while the movie plays');
  assertMatchCamera(naturalEnd, 'match natural completion');
  assert.equal(await page.locator('#resign').isEnabled(), true);

  await page.evaluate(() => window.matchPreview.intro.seek(0));
  const first = await snapshot();
  await assertStagePresentation(page, 'intro desktop');
  assert.equal(first.projection, 'perspective');
  assert.equal(first.environment.shaftsVisible, true);
  assert.equal(first.intro.status, 'paused');
  assert.equal(first.intro.progress, 0);
  const overheadTime = 4745;
  const descentDuration = first.intro.duration - overheadTime;
  const overheadProgress = overheadTime / first.intro.duration;
  assert.ok(descentDuration >= 950 && descentDuration <= 1050, 'The descent takes about one second');
  assert.ok(first.depthOfField?.strength > 0);

  const seek = async progress => {
    await page.evaluate(t => window.matchPreview.intro.seek(t), progress);
    return snapshot();
  };
  const { approachBackZ, ceilingY, groundY, metersToWorld: scale, tiers } = first.environment;
  const firstStep = tiers[0].max[2] * scale;
  const approach = await seek(.25);
  assert.ok(first.camera.position[2] - firstStep > 17 * scale, 'The intro opens well back from the stairs');
  assert.ok(first.camera.position[2] < approachBackZ, 'The opening starts above the sanctuary floor');
  for (const pose of [first, approach]) {
    assert.ok(pose.camera.position[1] - groundY < .25 * scale, 'The approach stays close to the cave floor');
  }
  assert.equal(first.camera.position[1], approach.camera.position[1], 'The approach runs parallel to the floor');
  assert.ok(approach.camera.position[2] > firstStep, 'The camera stays in front of the stairs until the climb');
  assert.ok(first.camera.position[2] - approach.camera.position[2] > scale, 'The camera moves toward the stairs');

  const travel = await page.evaluate(overhead => Array.from({ length: 57 }, (_, index) => {
    window.matchPreview.intro.seek(overhead * ((index + 14) / 73));
    return window.matchPreview.snapshot().camera.position;
  }), overheadProgress);
  for (let index = 1; index < travel.length; index++) {
    const before = new Vector3(...travel[index - 1]);
    const after = new Vector3(...travel[index]);
    assert.ok(before.distanceTo(after) > .025 * scale, `The camera keeps moving toward the overhead position near ${((index + 14) * overheadTime / 73).toFixed(0)} ms`);
    assert.ok(after.z < before.z && after.y >= before.y, 'The approach and climb advance without reversing');
  }

  const overhead = await seek(overheadProgress);
  const { min, max } = overhead.boardBounds;
  const board = new Vector3((min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2);
  const cameraPosition = new Vector3(...overhead.camera.position);
  assert.ok(ceilingY - cameraPosition.y > 0 && ceilingY - cameraPosition.y < .7 * scale, 'The camera rises close to the ceiling');
  assert.ok(Math.hypot(cameraPosition.x - board.x, cameraPosition.z - board.z) < .001, 'The camera reaches the point directly above the board');
  const aim = new Vector3(0, 0, -1).applyQuaternion(new Quaternion(...overhead.camera.quaternion));
  assert.ok(aim.distanceTo(new Vector3(0, -1, 0)) < .001, 'The camera looks straight down at the board');
  const focusPoint = cameraPosition.clone().addScaledVector(aim, overhead.depthOfField.focusDistance);
  assert.ok(focusPoint.distanceTo(board) < .001, 'The lens focuses on the board from overhead');
  assert.ok(overhead.fitCorners.every(([x, y]) => Math.abs(x) < 1 && Math.abs(y) < 1), 'The overhead view reveals the whole game set');

  const upperDescent = await seek(.85);
  const settle = await seek(.9);
  const descent = new Line3(cameraPosition, new Vector3(...naturalEnd.camera.position));
  const settlePosition = new Vector3(...settle.camera.position);
  assert.ok(descent.start.y > upperDescent.camera.position[1] && upperDescent.camera.position[1] > settlePosition.y
    && settlePosition.y > descent.end.y, 'The camera descends from overhead to the match framing');
  for (const position of [new Vector3(...upperDescent.camera.position), settlePosition]) {
    assert.ok(descent.closestPointToPoint(position, true, new Vector3()).distanceTo(position) < .001,
      'The descent follows a straight line to the match camera');
  }
  for (const { camera } of [first, approach, overhead, upperDescent, settle]) {
    assert.equal(camera.position[0], naturalEnd.camera.position[0], 'The camera stays on the centerline');
    assert.ok(Math.abs(camera.quaternion[1]) < .001 && Math.abs(camera.quaternion[2]) < .001, 'The camera faces straight ahead throughout');
    assert.equal(camera.fov, naturalEnd.camera.fov, 'The field of view stays steady throughout');
  }
  assert.ok(settle.depthOfField.strength < overhead.depthOfField.strength, 'The depth of field fades as the camera settles');
  assert.equal(await page.locator('#resign').isEnabled(), false);
  assert.equal(await page.locator('.player-card').first().isVisible(), false);
  assert.equal(await page.getByRole('button', { name: '導入をスキップ', includeHidden: true }).count(), 0);
  await page.evaluate(() => window.matchPreview.intro.play());
  await page.locator('#resign:enabled').waitFor();
  const end = await snapshot();
  assert.equal(end.intro.status, 'complete');
  assert.equal(end.intro.progress, 1);
  assert.equal(end.environment.shaftsVisible, false);
  assert.equal(end.depthOfField, null);
  assert.deepEqual(end.camera, naturalEnd.camera);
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

  const reduced = await openMatch({ viewport: resizedViewport, deviceScaleFactor: 2, reducedMotion: 'reduce' }, { blockVideo: true });
  await reduced.waitForFunction(() => window.matchPreview.intro.snapshot().status === 'playing');
  assert.equal(await reduced.locator('#intro-video').isVisible(), false);
  assert.ok(await reduced.evaluate(() => window.matchPreview.snapshot().depthOfField?.strength > 0),
    'With no movie, the original 3D intro plays');
  await assertStagePresentation(reduced, 'reduced motion retina');
  await reduced.evaluate(() => window.matchPreview.intro.seek(.4));
  assert.deepEqual(await reduced.locator('.versus-side').allTextContents(), ['先手', '後手']);
  assert.deepEqual(await reduced.locator('.versus-name').allTextContents(), ['あなた', '対戦相手']);
  assert.equal(await reduced.locator('.versus').evaluate(node => getComputedStyle(node).opacity), '1');
  await reduced.evaluate(t => window.matchPreview.intro.seek(t), overheadProgress);
  assert.equal(await reduced.locator('.versus').count(), 0, 'The 3D intro clears the overlay at the ceiling');
  await reduced.evaluate(() => window.matchPreview.intro.play());
  await reduced.locator('#resign:enabled').waitFor();
  const reducedState = await reduced.evaluate(() => window.matchPreview.snapshot());
  assert.equal(reducedState.intro.status, 'complete');
  assertMatchCamera(reducedState, 'match reduced motion');
  assert.deepEqual(reducedState.camera, end.camera);
  assert.equal(reducedState.depthOfField, null);
  await reduced.route('**/sanctuary.glb', route => route.abort());
  await reduced.reload();
  await reduced.locator('[role="alert"]').waitFor();
  assert.equal(await reduced.locator('#resign').isEnabled(), false);
  await reduced.close();
}

const server = await createServer({ mode: 'verification', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
const errors = [];
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  await verifyStageLayouts(browser, server.resolvedUrls.local[0]);
  await verifyIntro();
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, poses: ['ground approach', 'overhead reveal', 'descent', 'match'], naturalCompletion: true, noSkipButton: true, resize: true, playsWithReducedMotion: true, environmentFailure: true }));
} finally {
  await browser?.close();
  await server.close();
}
