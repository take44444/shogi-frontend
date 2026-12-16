import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { openRankedMatch } from './fixtures/ranked-match.mjs';
import { assertGameFraming } from './verify-game-framing.mjs';

const glb = await readFile(new URL('../public/models/environment/sanctuary.glb', import.meta.url));
const asset = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
const names = new Set(asset.nodes.map(node => node.name));
for (const part of ['Floor', 'Ceiling', 'Walls', 'Piers', 'Fallen', 'Rubble', 'Sand', 'Daylight']) {
  assert.ok(names.has(`Sanctuary_${part}`), `Missing sanctuary component: ${part}`);
}
assert.ok(!asset.nodes.some(({ name }) => /^(Board_|Stand_)/.test(name)), 'Use the existing loose board and stands');
const stoneMaterials = asset.materials.filter(material =>
  material.pbrMetallicRoughness?.baseColorTexture && material.normalTexture
  && material.pbrMetallicRoughness.metallicRoughnessTexture && material.occlusionTexture);
assert.ok(stoneMaterials.length >= 2, 'Rock and masonry retain color, normal, roughness and ambient occlusion maps');

const server = await createServer({ mode: 'verification', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await openRankedMatch(page, server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role=alert]'));
  assert.equal(await page.locator('[role=alert]').count(), 0, await page.locator('#loading').textContent());
  await page.locator('#resign:enabled').waitFor();

  const playback = await page.evaluate(() => [0, 0.68, 0.73, 0.84, 0.94, 0.98, 1].map(progress => {
    window.matchPreview.intro.seek(progress);
    return window.matchPreview.snapshot();
  }));
  const { environment } = playback[0];
  const closeTo = (actual, expected, label, tolerance = 0.002) => assert.ok(Math.abs(actual - expected) < tolerance,
    `${label}: expected ${expected}, got ${actual}`);
  assert.equal(environment.asset, '/models/environment/sanctuary.glb');
  assert.deepEqual(environment.tiers.map(tier => tier.name),
    ['Sanctuary_Tier_01', 'Sanctuary_Tier_02', 'Sanctuary_Tier_03', 'Sanctuary_Tier_04']);
  const sizes = [4.5, 3.58, 2.66, 1.74];
  const heights = [0.3, 0.2, 0.2, 0.2];
  let elevation = 0;
  for (const [index, { min, max }] of environment.tiers.entries()) {
    closeTo(max[0] - min[0], sizes[index], `Tier ${index + 1} width`, 0.025);
    closeTo(max[2] - min[2], sizes[index], `Tier ${index + 1} depth`, 0.025);
    closeTo(min[1], elevation, `Tier ${index + 1} bottom`);
    elevation += heights[index];
    closeTo(max[1], elevation, `Tier ${index + 1} top`);
  }
  closeTo((environment.supportY - environment.groundY) / environment.metersToWorld, 0.9, 'Support above the cave floor');
  assert.ok(environment.daylight[1] > environment.supportY + environment.metersToWorld * 3, 'Daylight comes from the overhead opening');

  for (const snapshot of playback.slice(1)) {
    assert.ok(snapshot.fitCorners.every(([x, y]) => Math.abs(x) < 1 && Math.abs(y) < 1),
      `The revealed game set stays in frame at intro progress ${snapshot.intro.progress}`);
  }
  assert.equal(playback[0].environment.shaftsVisible, true);
  assert.equal(playback.at(-1).environment.shaftsVisible, false);
  const canvas = await page.locator('canvas').boundingBox();
  assertGameFraming(playback.at(-1), { left: canvas.x, top: canvas.y }, 'sanctuary match');

  const sampleFrame = progress => page.evaluate(t => new Promise(resolve => {
    window.matchPreview.intro.seek(t);
    requestAnimationFrame(() => {
      const canvas = document.querySelector('canvas');
      const rect = canvas.getBoundingClientRect();
      const { width, height } = canvas;
      const gl = canvas.getContext('webgl2');
      const board = window.matchPreview.snapshot().interactionSurfaces.find(surface => surface.name === 'board-playing-plane');
      const x = board.polygon.reduce((sum, point) => sum + point[0], 0) / 4;
      const y = board.polygon.reduce((sum, point) => sum + point[1], 0) / 4;
      const boardPixels = new Uint8Array(5 * 5 * 4);
      gl.readPixels(Math.floor((x - rect.left) * width / rect.width) - 2,
        Math.floor((rect.bottom - y) * height / rect.height) - 2, 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, boardPixels);
      let warmPixels = 0;
      for (let i = 0; i < boardPixels.length; i += 4) {
        if (boardPixels[i] > 100 && boardPixels[i] - boardPixels[i + 2] > 20) warmPixels++;
      }
      const sampleBrightness = (x, y) => {
        const area = new Uint8Array(16 * 16 * 4);
        gl.readPixels(Math.floor(width * x), Math.floor(height * y), 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, area);
        return area.filter((_, i) => i % 4 === 0).reduce((sum, red) => sum + red, 0) / (16 * 16);
      };
      const shaftContrast = sampleBrightness(.46, .80) - sampleBrightness(.16, .80);
      const sample = new Uint8Array(8 * 8 * 4);
      const neutralStone = [[.25, .18], [.18, .47], [.76, .60], [.05, .68], [.94, .68]].map(([x, y]) => {
        gl.readPixels(Math.floor(width * x), Math.floor(height * y), 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, sample);
        let gray = 0;
        for (let i = 0; i < sample.length; i += 4) {
          const low = Math.min(sample[i], sample[i + 1], sample[i + 2]);
          const high = Math.max(sample[i], sample[i + 1], sample[i + 2]);
          if (low > 12 && high < 140 && high - low <= 3) gray++;
        }
        return gray;
      });
      resolve({ warmPixels, shaftContrast, neutralStone });
    });
  }), progress);
  const opening = await sampleFrame(0);
  const reveal = await sampleFrame(.73);
  assert.ok(reveal.warmPixels >= 12, `The rise reveals the wooden playing surface: ${reveal.warmPixels}`);
  assert.ok(opening.shaftContrast > 30, `Daylight illuminates the approach through the stone chamber: ${opening.shaftContrast}`);
  assert.ok(opening.neutralStone.every(count => count >= 48),
    `Floor, steps and side walls should read as dark neutral gray: ${opening.neutralStone}`);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, asset: environment.asset, tierWidthsMeters: sizes, tierHeightsMeters: heights, introFraming: true }));
} finally {
  await browser?.close();
  await server.close();
}
