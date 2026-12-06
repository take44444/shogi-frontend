import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { promotionPairs, CELL_DEPTH } from '../src/placements.js';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1664, height: 1260 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + 'review.html');
  await page.waitForFunction(() => window.gameReview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  const snapshot = () => page.evaluate(() => window.gameReview.snapshot());
  const palette = JSON.parse(await fs.readFile('assets-src/blender/pieces/ichiji/ink-palette.json'));
  const shu = [1, 3, 5].map(i => parseInt(palette.promoted.srgbHex.slice(i, i + 2), 16) / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
  const promotedIds = new Set(promotionPairs.map(([, promoted]) => promoted));
  function checkInk(state) {
    for (const piece of state.placements) {
      assert.ok(piece.carvedPbr, piece.id + ': actual loaded carved PBR material');
      const expected = promotedIds.has(piece.id) ? shu : [0, 0, 0];
      assert.ok(piece.pigmentLinearColor.every((v, i) => Math.abs(v - expected[i]) < 1e-6), piece.id + ': baked pigment metadata');
    }
  }
  const initial = await snapshot();
  checkInk(initial);
  assert.equal(initial.loadedIds.length, 15);
  assert.deepEqual(initial.sharedResources, { commonMaterials: 2, commonTextures: 6 });
  assert.equal(initial.placeholders, 0);
  assert.equal(initial.placements.length, 40);
  assert.ok(Math.abs(initial.elevation - 67) < 1e-6);
  assert.equal(initial.projection, 'perspective');
  assert.equal(initial.camera.fov, 30);
  assert.equal(initial.rendering.orthographicAO, false, 'GTAO must use perspective depth reconstruction');
  assert.equal(initial.viewport.width, 1600);
  function checkPlacements(state) {
    assert.ok(state.fitCorners.length > 0);
    assert.ok(state.fitCorners.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1), 'Whole board, stands and pieces must fit inside the camera');
    assert.equal(state.framedMeshes.filter(mesh => mesh.name.startsWith('Board_Foot_Blockout')).length, 4);
    for (const side of ['Black', 'White']) {
      for (const member of ['Leg', 'Apron', 'Stretcher']) {
        assert.equal(state.framedMeshes.filter(mesh => mesh.name.startsWith(`Stand_${side}_${member}_`)).length, 4);
      }
    }
    for (const mesh of state.framedMeshes) {
      assert.ok(mesh.corners.every(([x, y, z]) => Math.abs(x) < 0.985 && Math.abs(y) < 0.985 && Math.abs(z) < 1), `${mesh.name} must have clearance from the frame edge`);
    }
    assert.equal(new Set(state.placements.map(piece => `${piece.row},${piece.col}`)).size, state.placements.length);
    for (const piece of state.placements) {
      assert.equal(piece.rotation, piece.side === 'gote' ? Math.PI : 0);
      assert.ok(Math.abs(piece.position[1] - 0.025) < 1e-6);
      assert.ok(Math.abs(piece.position[2] - (piece.row - 4) * CELL_DEPTH) < 1e-6);
    }
  }
  checkPlacements(initial);
  await fs.mkdir('test-results', { recursive: true });
  await page.locator('#viewport').screenshot({ timeout: 120000, path: 'test-results/game-initial.png' });
  await page.screenshot({ timeout: 120000, path: 'test-results/game-initial-ui.png', fullPage: true });
  for (const piece of initial.placements) {
    await page.mouse.click(piece.screen[0], piece.screen[1] - 5);
    assert.ok((await page.locator('#selection').textContent()).includes(piece.id), `Could not select ${piece.id} at ${piece.row},${piece.col}`);
    assert.equal(await page.locator('#piece').inputValue(), String(piece.index));
  }
  await page.selectOption('#piece', String(initial.placements.findIndex(piece => piece.id === 'Pawn' && piece.side === 'sente')));
  await page.click('#promotion');
  assert.match(await page.locator('#selection').textContent(), /Tokin/);
  const promotedState = await snapshot();
  checkInk(promotedState);
  assert.equal(promotedState.placements.filter(p => p.id === 'Tokin').length, 1);
  for (const piece of initial.placements.filter(p => p.id === 'Pawn' && p.index !== initial.placements.findIndex(p => p.id === 'Pawn' && p.side === 'sente'))) {
    assert.deepEqual(promotedState.placements[piece.index].pigmentLinearColor, piece.pigmentLinearColor);
  }
  await page.click('#promotion');
  assert.match(await page.locator('#selection').textContent(), /Pawn/);
  checkInk(await snapshot());
  await page.selectOption('#layout', 'review');
  const review = await snapshot();
  assert.equal(review.placements.length, 30);
  assert.deepEqual([...new Set(review.placements.map(piece => piece.id))].sort(), initial.loadedIds.toSorted());
  checkPlacements(review);
  checkInk(review);
  for (const side of ['sente', 'gote']) {
    for (const [base, promoted] of promotionPairs) {
      const first = review.placements.find(piece => piece.side === side && piece.id === base);
      const second = review.placements.find(piece => piece.side === side && piece.id === promoted);
      assert.equal(first.col, second.col);
      assert.equal(Math.abs(first.row - second.row), 1);
    }
  }
  await page.selectOption('#piece', String(review.placements.findIndex(piece => piece.id === 'PromotedKnight')));
  assert.match(await page.locator('#selection').textContent(), /成桂・金の略字/);
  await page.selectOption('#piece', '');
  await page.locator('#viewport').screenshot({ timeout: 120000, path: 'test-results/game-review.png' });
  await page.screenshot({ timeout: 120000, path: 'test-results/game-review-ui.png', fullPage: true });
  await page.click('#reset');
  assert.deepEqual((await snapshot()).placements.map(piece => piece.screen), review.placements.map(piece => piece.screen));
  await page.setViewportSize({ width: 640, height: 980 });
  await page.waitForFunction(() => Math.abs(window.gameReview.snapshot().viewport.width - 616) < 1);
  const narrow = await snapshot();
  checkPlacements(narrow);
  assert.ok(Math.abs(narrow.viewport.width / narrow.viewport.height - 16 / 9) < 0.01);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const narrowPiece = narrow.placements.find(piece => piece.id === 'Gold' && piece.side === 'sente');
  await page.mouse.click(narrowPiece.screen[0], narrowPiece.screen[1] - 2);
  assert.match(await page.locator('#selection').textContent(), /Gold/);
  await page.screenshot({ timeout: 120000, path: 'test-results/game-narrow.png', fullPage: true });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForFunction(() => Math.abs(window.gameReview.snapshot().viewport.width - 780) < 1);
  await page.evaluate(() => {
    const rect = document.querySelector('#viewport').getBoundingClientRect();
    window.scrollTo(0, scrollY + rect.bottom - innerHeight);
  });
  const landscape = await snapshot();
  checkPlacements(landscape);
  assert.ok(Math.abs(landscape.viewport.width / landscape.viewport.height - 16 / 9) < 0.01);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const landscapePiece = landscape.placements.find(piece => piece.id === 'Gold' && piece.side === 'sente');
  await page.mouse.click(landscapePiece.screen[0], landscapePiece.screen[1] - 2);
  assert.match(await page.locator('#selection').textContent(), /Gold/);
  await page.locator('#viewport').screenshot({ timeout: 120000, path: 'test-results/game-landscape.png' });
  await page.screenshot({ timeout: 120000, path: 'test-results/game-landscape-ui.png', fullPage: true });
  assert.deepEqual(errors, []);
  const failed = await browser.newPage();
  await failed.route('**/King.glb', route => route.abort());
  await failed.goto(server.resolvedUrls.local[0] + 'review.html');
  await failed.locator('[role="alert"]').waitFor();
  assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
  const result = { ok: true, loadedAssets: 15, initialPieces: 40, reviewPieces: 30, promotionPairs: 6, ink: {normal: 'baked black', promoted: palette.promoted.srgbHex, promotionAndDepromotion: true, cloneIsolation: true}, pickedInitialPieces: 40, resize: '640px and 844×390 landscape', landscapeCanvas: landscape.viewport, framedBoardFeet: 4, framedStandLegs: 8, loadError: 'visible', browserErrors: errors };
  await fs.writeFile('test-results/game-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
