import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { PerspectiveCamera, Vector3 } from 'three';
import { assertGameFraming } from './verify-game-framing.mjs';
import { assertStagePresentation } from './verify-stage-layout.mjs';
import { initialPlacements } from '../src/placements.js';

const layouts = {
  desktop: { width: 1600, height: 900 },
  fractional: { width: 1920, height: 912 },
  medium: { width: 1200, height: 800 },
  narrow: { width: 640, height: 980 },
  mobile: { width: 390, height: 844 },
  landscape: { width: 844, height: 390 },
  retina: { width: 844, height: 650, dpr: 2 },
};
const requested = process.argv[2]?.replace('--layout=', '');
assert.ok(!requested || Object.hasOwn(layouts, requested));
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'shogi-match-'));
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  const page = await browser.newPage({ viewport: layouts[requested || 'desktop'], deviceScaleFactor: layouts[requested || 'desktop'].dpr || 1, reducedMotion: 'reduce' });
  page.setDefaultTimeout(180000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview?.intro.snapshot().status === 'complete');
  await page.evaluate(() => document.fonts.ready);
  const manifest = JSON.parse(await fs.readFile('public/models/pieces/ichiji/manifest.json'));
  for (const label of requested ? [requested] : Object.keys(layouts).filter(label => label !== 'retina')) {
    await page.setViewportSize(layouts[label]);
    await page.waitForFunction(() => {
      const canvas = document.querySelector('canvas');
      const shell = document.querySelector('.stage-shell');
      const scale = Math.min(shell.clientWidth / 1600, shell.clientHeight / 900);
      const rect = canvas.getBoundingClientRect();
      return Math.abs(rect.width - 1600 * scale) < .05 && Math.abs(rect.height - 900 * scale) < .05 && canvas.width === Math.floor(rect.width * Math.min(devicePixelRatio, 2));
    });
    await assertStagePresentation(page, label);
    const snapshot = await page.evaluate(() => window.matchPreview.snapshot());
    const canvas = await page.locator('canvas').boundingBox();
    assertGameFraming(snapshot, { left: canvas.x, top: canvas.y }, label);
    assert.deepEqual(snapshot.placements.map(({ id, side, row, col }) => ({ id, side, row, col })), initialPlacements());
    assert.equal(snapshot.loadedIds.length, 15);
    assert.deepEqual(snapshot.sharedResources, { commonMaterials: 2, commonTextures: 6 });
    const hud = await page.evaluate(() => {
      const stage = document.querySelector('.match-stage').getBoundingClientRect();
      const scale = stage.width / 1600;
      const button = document.querySelector('#resign').getBoundingClientRect();
      const surfaces = window.matchPreview.snapshot().interactionSurfaces;
      const standsClear = surfaces.filter(surface => surface.name.startsWith('Stand_')).every(({ polygon }) => {
        const left = Math.min(...polygon.map(([x]) => x));
        const right = Math.max(...polygon.map(([x]) => x));
        const top = Math.min(...polygon.map(([, y]) => y));
        const bottom = Math.max(...polygon.map(([, y]) => y));
        return button.right <= left || button.left >= right || button.bottom <= top || button.top >= bottom;
      });
      const players = [...document.querySelectorAll('.player-card')].map(card => {
        const identity = card.querySelector('.identity').getBoundingClientRect();
        const side = card.querySelector('.identity-side').getBoundingClientRect();
        const rank = card.querySelector('[data-rank]').getBoundingClientRect();
        const character = card.querySelector('.character').getBoundingClientRect();
        const timer = card.querySelector('[role=timer]').getBoundingClientRect();
        const mount = card.querySelector('[data-character-slot]');
        return { sideInside: side.left >= identity.left && side.right <= identity.right && side.top >= identity.top && side.bottom <= identity.bottom,
          centeredRank: Math.abs(rank.left + rank.width / 2 - character.left - character.width / 2) < 1,
          fullWidth: Math.abs(timer.width - stage.width) < 1,
          emptyMount: mount.childElementCount === 0 && mount.offsetWidth === 210 && mount.offsetHeight === 240,
          timerLabel: card.querySelector('[role=timer]').getAttribute('aria-label'),
          timerEdge: Math.min(Math.abs(timer.top - stage.top), Math.abs(timer.bottom - stage.bottom)) / scale };
      });
      return { standsClear, players, prototypeLinks: [...document.querySelectorAll('[href],[src]')].some(node => /prototypes|\.audit/.test(node.getAttribute('href') || node.getAttribute('src'))) };
    });
    assert.ok(hud.standsClear, 'Resign button must clear both projected piece stands');
    assert.equal(hud.prototypeLinks, false);
    for (const player of hud.players) {
      assert.ok(player.sideInside && player.centeredRank && player.fullWidth && player.emptyMount);
      assert.equal(player.timerEdge, 0);
      assert.ok(player.timerLabel);
    }
    for (const image of await page.locator('[data-rank]').all()) assert.ok(await image.evaluate(node => node.complete && node.naturalWidth > 0));
    const pawn = snapshot.placements.find(piece => piece.id === 'Pawn' && piece.side === 'sente' && piece.col === 4);
    const camera = new PerspectiveCamera(snapshot.camera.fov, snapshot.viewport.width / snapshot.viewport.height, .1, 2000);
    camera.position.fromArray(snapshot.camera.position);
    camera.quaternion.fromArray(snapshot.camera.quaternion);
    camera.updateMatrixWorld();
    const point = new Vector3(...pawn.position);
    const profile = manifest.shapeProfiles.Pawn;
    point.y += (profile.baseThickness + profile.tipThickness) / 2;
    point.project(camera);
    await page.locator('canvas').click({ position: { x: (point.x + 1) * snapshot.viewport.width / 2, y: (1 - point.y) * snapshot.viewport.height / 2 } });
    assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected?.index), pawn.index);
    await page.locator('canvas').click({ position: { x: 5, y: 5 } });
    assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected), null);
    await page.screenshot({ path: path.join(output, `${label}.png`), fullPage: true });
  }
  const localClock = page.locator('.local [data-time]');
  const before = await localClock.textContent();
  await page.waitForFunction(previous => document.querySelector('.local [data-time]').textContent !== previous, before);
  await page.locator('#resign').click();
  const paused = await localClock.textContent();
  await page.waitForTimeout(1200);
  assert.equal(await localClock.textContent(), paused);
  await page.getByRole('button', { name: '戻る', exact: true }).click();
  await page.locator('#resign').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog').isVisible(), false);
  await page.locator('#resign').click();
  await page.getByRole('button', { name: '投了する', exact: true }).click();
  await page.waitForFunction(() => window.matchPreview.snapshot().state === 'resigned');
  assert.equal(await page.locator('#resign').isDisabled(), true);
  assert.equal(await page.evaluate(() => window.matchPreview.snapshot().state), 'resigned');
  assert.deepEqual(errors, []);
  await page.route('**/terrace.glb', route => route.abort());
  await page.reload();
  await page.locator('[role=alert]').waitFor();
  assert.equal(await page.locator('#resign').isEnabled(), false);
  console.log(JSON.stringify({ ok: true, screenshots: output, layouts: requested || 'all', selection: true, framing: true, hud: true, clocks: true, resignation: true, loadFailure: true }));
} finally { await browser?.close(); await server.close(); }
