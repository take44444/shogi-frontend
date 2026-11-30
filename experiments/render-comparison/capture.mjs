import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(root, 'test-results/render-comparison');
await fs.mkdir(output, { recursive: true });
const server = await createServer({ root, server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
const evidence = { snapshots: {}, browserErrors: [], shaderErrors: [], controls: {} };
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1664, height: 1100 }, deviceScaleFactor: 1 });
  page.on('pageerror', error => evidence.browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') evidence.shaderErrors.push(message.text()); });
  await page.goto(`${server.resolvedUrls.local[0]}experiments/render-comparison/`);
  await page.evaluate(() => window.renderComparison.ready);
  evidence.worldValidation = await page.evaluate(() => window.renderComparison.snapshot().worldValidation);
  for (const face of evidence.worldValidation.diffuseFaceRadiance) {
    face.forEach((value, index) => assert.ok(Math.abs(value - evidence.worldValidation.expectedLinear[index]) < 0.002, 'Constant world must survive PMREM at diffuse roughness'));
  }
  const capture = async name => {
    evidence.snapshots[name] = await page.evaluate(() => window.renderComparison.snapshot());
    await page.locator('canvas').screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' });
  };
  for (const variant of ['current', 'aligned', 'aligned-ao']) {
    await page.locator(`[data-variant="${variant}"]`).click();
    await capture(variant);
    await page.evaluate(key => {
      window.comparisonPixels ||= {};
      window.comparisonPixels[key] = window.renderComparison.pixels();
    }, variant);
  }
  await page.locator('#bypass').check();
  await capture('aligned-ao-bypass');
  evidence.controls.bypass = await page.evaluate(() => {
    const expected = window.comparisonPixels.aligned;
    const actual = window.renderComparison.pixels();
    let changedChannels = 0;
    let maxDifference = 0;
    for (let i = 0; i < actual.length; i++) {
      const difference = Math.abs(actual[i] - expected[i]);
      changedChannels += difference > 0 ? 1 : 0;
      maxDifference = Math.max(maxDifference, difference);
    }
    return { changedChannels, maxDifference, totalChannels: actual.length };
  });
  evidence.controls.aoDifference = await page.evaluate(() => {
    const base = window.comparisonPixels.aligned;
    const ao = window.comparisonPixels['aligned-ao'];
    const bounds = { minX: 1600, minY: 900, maxX: 0, maxY: 0 };
    let changedPixels = 0;
    let darkenedPixels = 0;
    let untouchedPixels = 0;
    let maxDifference = 0;
    let sumAbsoluteDifference = 0;
    const tiles = Array.from({ length: 9 }, () => Array(16).fill(0));
    for (let i = 0; i < base.length; i += 4) {
      const delta = (base[i] + base[i + 1] + base[i + 2] - ao[i] - ao[i + 1] - ao[i + 2]) / 3;
      const x = i / 4 % 1600;
      const y = 899 - Math.floor(i / 4 / 1600);
      sumAbsoluteDifference += Math.abs(delta);
      maxDifference = Math.max(maxDifference, Math.abs(delta));
      if (Math.abs(delta) < 1) untouchedPixels++;
      if (delta > 2) darkenedPixels++;
      if (Math.abs(delta) > 2) {
        changedPixels++;
        bounds.minX = Math.min(bounds.minX, x); bounds.maxX = Math.max(bounds.maxX, x);
        bounds.minY = Math.min(bounds.minY, y); bounds.maxY = Math.max(bounds.maxY, y);
        tiles[Math.floor(y / 100)][Math.floor(x / 100)]++;
      }
    }
    return { changedPixels, darkenedPixels, untouchedPixels, maxDifference, meanAbsoluteDifference: sumAbsoluteDifference / (1600 * 900), bounds, changedPixelTiles100px: tiles };
  });
  await page.locator('#bypass').uncheck();
  await page.locator('#move').click();
  await capture('aligned-ao-moved');
  evidence.controls.liveShading = await page.evaluate(bounds => {
    const before = window.comparisonPixels['aligned-ao'];
    const after = window.renderComparison.pixels();
    let changedPixelsOutsidePawnBounds = 0;
    for (let i = 0; i < after.length; i += 4) {
      const x = i / 4 % 1600;
      const y = 899 - Math.floor(i / 4 / 1600);
      if (bounds.some(box => x >= box.minX - 1 && x <= box.maxX + 1 && y >= box.minY - 1 && y <= box.maxY + 1)) continue;
      const difference = Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]);
      if (difference > 6) changedPixelsOutsidePawnBounds++;
    }
    return { changedPixelsOutsidePawnBounds };
  }, [evidence.snapshots['aligned-ao'].pawnBounds, evidence.snapshots['aligned-ao-moved'].pawnBounds]);
  await page.locator('#flip').click();
  await capture('aligned-ao-flipped');
  await page.locator('#reset').click();
  await capture('aligned-ao-reset');
  await page.screenshot({ path: path.join(output, 'comparison-ui.png') });
  await page.evaluate(() => window.renderComparison.setAOOnly(true));
  await capture('ao-only');
  await fs.copyFile(path.join(root, 'assets-src/blender/pieces/ichiji/game-camera.png'), path.join(output, 'native-reference.png'));
  const defaults = ['current', 'aligned', 'aligned-ao'].map(key => evidence.snapshots[key]);
  for (const snapshot of defaults) {
    assert.equal(snapshot.placements.length, 46);
    assert.deepEqual(snapshot.camera, defaults[0].camera);
    assert.deepEqual(snapshot.placements, defaults[0].placements);
    assert.deepEqual(snapshot.viewport, defaults[0].viewport);
  }
  assert.deepEqual(evidence.snapshots.aligned.lighting, evidence.snapshots['aligned-ao'].lighting);
  assert.deepEqual(evidence.snapshots['aligned-ao-reset'].placements, defaults[0].placements);
  assert.equal(evidence.snapshots['aligned-ao'].ao.perspectiveDefine, 0);
  for (const map of defaults[1].shadowCoverage.maps) {
    assert.ok(map.maxAbsXY < 1 && map.minZ > -1 && map.maxZ < 1, 'Every key shadow map must cover the visible floor corners');
  }
  assert.ok(evidence.controls.liveShading.changedPixelsOutsidePawnBounds > 10, 'Moving pawn must update shading beyond its old and new geometry bounds');
  assert.equal(evidence.controls.bypass.changedChannels, 0, 'C with AO disabled must equal B pixel for pixel');
  assert.ok(evidence.controls.aoDifference.darkenedPixels > 500, 'GTAO must affect visible scene geometry');
  assert.ok(evidence.controls.aoDifference.untouchedPixels > 1600 * 900 / 2, 'GTAO must preserve most image pixels');
  assert.deepEqual(evidence.browserErrors, []);
  assert.deepEqual(evidence.shaderErrors, []);
  evidence.ok = true;
  console.log(JSON.stringify({ ok: true, output, controls: evidence.controls }));
} finally {
  await fs.writeFile(path.join(output, 'evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
  await browser?.close();
  await server.close();
}
