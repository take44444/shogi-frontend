import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { PerspectiveCamera, Vector3 } from 'three';
import { openRankedMatch, startingBoard } from './fixtures/ranked-match.mjs';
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
const board = startingBoard.map(piece => {
  if (piece.owner === 'black' && piece.file === 5 && piece.rank === 7) return { ...piece, kind: 'lance' };
  if (piece.owner === 'black' && piece.file === 1 && piece.rank === 9) return { ...piece, file: 5, rank: 8, kind: 'pawn' };
  return piece;
});
const legalMoves = ['5g5f', '5g5e', '5g5d', '5g5c', '5g5c+'];
const expectedPlacements = initialPlacements();
expectedPlacements.find(piece => piece.side === 'sente' && piece.row === 6 && piece.col === 4).id = 'Lance';
const relocatedPawn = expectedPlacements.find(piece => piece.side === 'sente' && piece.row === 8 && piece.col === 8);
Object.assign(relocatedPawn, { id: 'Pawn', row: 7, col: 4 });

const requested = process.argv[2]?.replace('--layout=', '');
assert.ok(!requested || Object.hasOwn(layouts, requested));

async function assertMoveLightAppearance(page, before, after) {
  const { destinations, boardCorner } = await page.evaluate(async ([beforePng, afterPng]) => {
    async function decode(png) {
      const response = await fetch(`data:image/png;base64,${png}`);
      return createImageBitmap(await response.blob());
    }

    const [unselected, selected] = await Promise.all([decode(beforePng), decode(afterPng)]);
    const { width, height } = unselected;
    const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });

    function brightness(image, x, y, halfWidth, halfHeight) {
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(
        (x - halfWidth) * width, (y - halfHeight) * height, 2 * halfWidth * width, 2 * halfHeight * height,
      );
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
      return sum / (data.length / 4 * 3);
    }

    const gain = (...region) => brightness(selected, ...region) - brightness(unselected, ...region);
    return {
      destinations: [.255, .350, .445, .540].map(y => gain(.50, y, .022, .030)),
      boardCorner: gain(.28, .825, .060, .110),
    };
  }, [before.toString('base64'), after.toString('base64')]);

  assert.ok(boardCorner < 6, `Selecting 5七 must not bloom at the lower-left board corner. Brightness increased by ${boardCorner.toFixed(1)}`);
  assert.ok(destinations.every(gain => gain > 20), `All four destinations must glow. Brightness increases were ${destinations.map(gain => gain.toFixed(1))}`);
}

const server = await createServer({ mode: 'verification', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const errors = [];
  const page = await browser.newPage({ viewport: layouts[requested || 'desktop'], deviceScaleFactor: layouts[requested || 'desktop'].dpr || 1, reducedMotion: 'reduce' });
  page.setDefaultTimeout(180000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && message.text().includes('THREE.WebGLProgram')) errors.push(message.text());
  });
  await page.addInitScript(() => {
    const useProgram = WebGL2RenderingContext.prototype.useProgram;
    const programs = new WeakMap();
    window.matchProjectionSamplers = 0;
    WebGL2RenderingContext.prototype.useProgram = function (program) {
      if (program && !programs.has(program)) {
        let samplers = 0;
        let projection = false;
        for (let index = 0; index < this.getProgramParameter(program, this.ACTIVE_UNIFORMS); index++) {
          const uniform = this.getActiveUniform(program, index);
          if (uniform.type === this.SAMPLER_2D || uniform.type === this.SAMPLER_2D_SHADOW ||
              uniform.type === this.SAMPLER_CUBE) samplers += uniform.size;
          projection ||= uniform.name.startsWith('spotLightMap[');
        }
        if (projection) window.matchProjectionSamplers = Math.max(window.matchProjectionSamplers, samplers);
        programs.set(program, true);
      }
      return useProgram.call(this, program);
    };
  });
  await openRankedMatch(page, server.resolvedUrls.local[0], { board, legalMoves });
  await page.locator('#resign:enabled').waitFor();
  await page.getByRole('status').filter({ hasText: /^対局開始$/ }).waitFor({ state: 'hidden' });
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
    assert.deepEqual(snapshot.placements.map(({ id, side, row, col }) => ({ id, side, row, col })), expectedPlacements);
    assert.equal(snapshot.loadedIds.length, 15);
    assert.deepEqual(snapshot.sharedResources, { commonMaterials: 2, commonTextures: 6 });
    const hud = await page.evaluate(() => {
      const stage = document.querySelector('.match-stage').getBoundingClientRect();
      const scale = stage.width / 1600;
      const surfaces = window.matchPreview.snapshot().interactionSurfaces.map(({ polygon }) => ({
        left: Math.min(...polygon.map(([x]) => x)),
        right: Math.max(...polygon.map(([x]) => x)),
        top: Math.min(...polygon.map(([, y]) => y)),
        bottom: Math.max(...polygon.map(([, y]) => y)),
      }));
      const boundsOf = node => node.getBoundingClientRect();
      const separate = (a, b) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
      const inside = (inner, outer) => inner.left >= outer.left - .1 && inner.right <= outer.right + .1 && inner.top >= outer.top - .1 && inner.bottom <= outer.bottom + .1;
      const button = boundsOf(document.querySelector('#resign'));
      const players = [...document.querySelectorAll('.player-card')].map(card => {
        const cardBounds = boundsOf(card);
        const name = card.querySelector('[data-name]');
        const side = card.querySelector('.identity-side');
        const turn = side.querySelector('.player-turn');
        const emblem = card.querySelector('[data-rank]');
        const rating = card.querySelector('.rating-value');
        const mount = card.querySelector('[data-character-slot]');
        const portrait = mount.querySelector('img');
        const timer = card.querySelector('[role=timer]');
        const time = timer.querySelector('[data-time]');
        const period = timer.querySelector('.period');
        const track = timer.querySelector('.clock-track');
        const identityBounds = boundsOf(card.querySelector('.identity'));
        const emblemBounds = boundsOf(emblem);
        const ratingBounds = boundsOf(rating);
        const mountBounds = boundsOf(mount);
        const timerBounds = boundsOf(timer);
        const isSente = card.dataset.side === 'sente';
        const expected = isSente
          ? { emblem: 'gold-1', rank: 'ゴールド 1', character: 'koharu' }
          : { emblem: 'diamond-2', rank: 'ダイヤモンド 2', character: 'ren' };
        const timerLabel = timer.getAttribute('aria-label');
        return {
          contained: [identityBounds, emblemBounds, ratingBounds, timerBounds].every(rect => inside(rect, cardBounds))
            && [cardBounds, mountBounds].every(rect => inside(rect, stage)),
          grouped: identityBounds.bottom < emblemBounds.top && emblemBounds.right < ratingBounds.left
            && Math.abs((emblemBounds.top + emblemBounds.bottom - ratingBounds.top - ratingBounds.bottom) / 2) < 12 * scale,
          outwardPortrait: mountBounds.top < cardBounds.top && mountBounds.bottom < timerBounds.top
            && (isSente
              ? mountBounds.left >= Math.max(identityBounds.right, ratingBounds.right) && mountBounds.right > cardBounds.right
              : mountBounds.right <= Math.min(identityBounds.left, emblemBounds.left) && mountBounds.left < cardBounds.left),
          clear: [cardBounds, mountBounds].every(rect => [...surfaces, button].every(area => separate(rect, area))),
          nameFits: name.scrollWidth <= name.clientWidth,
          rank: emblem.getAttribute('src') === `/artwork/player-hud/emblems/${expected.emblem}.png`
            && emblem.complete && emblem.naturalWidth > 0 && emblem.alt === expected.rank
            && !card.innerText.includes(expected.rank),
          accessibleName: name.title === name.textContent,
          sideLabel: side.innerText.replace(/\s/g, ''),
          turn: turn.textContent === '手番' && (boundsOf(turn).width > 0) === isSente
            && timerLabel?.endsWith('、手番') === isSente,
          portrait: portrait.getAttribute('src') === `/artwork/player-hud/characters/${expected.character}.webp`
            && portrait.complete && portrait.naturalWidth > 0 && portrait.alt === ''
            && mount.getAttribute('aria-hidden') === 'true'
            && [boundsOf(portrait).width, boundsOf(portrait).height].every(size => size > 0)
            && inside(boundsOf(portrait), mountBounds),
          unavailableRating: rating.querySelector('[aria-hidden=true]')?.textContent === '—'
            && rating.querySelector('.visually-hidden')?.textContent === '未取得',
          independentTimer: timerBounds.top > Math.max(emblemBounds.bottom, ratingBounds.bottom)
            && boundsOf(time).right < boundsOf(period).left
            && boundsOf(track).top > Math.max(boundsOf(time).bottom, boundsOf(period).bottom)
            && boundsOf(track).width > 0 && period.textContent === '秒読み 30″'
            && !!timerLabel,
          shadowlessText: [side, name, rating, time, period].every(node => getComputedStyle(node).textShadow === 'none'),
        };
      });
      return { buttonClear: surfaces.every(area => separate(button, area)), players };
    });
    assert.ok(hud.buttonClear, 'Resign button must clear the board and both piece stands');
    assert.equal(hud.players.length, 2);
    for (const [index, { sideLabel, ...checks }] of hud.players.entries()) {
      for (const [property, passed] of Object.entries(checks)) assert.ok(passed, `${label}: player ${index} ${property}`);
      assert.equal(sideLabel, index === 0 ? '先手手番' : '後手');
    }
    for (const node of await page.locator('[data-name]').all()) {
      const longName = await node.evaluate(node => {
        const original = node.textContent;
        const emblem = node.closest('.player-card').querySelector('[data-rank]');
        const originalEmblem = emblem.getBoundingClientRect().toJSON();
        const originalFontSize = getComputedStyle(node).fontSize;
        node.textContent = node.title = 'とても長い対局者名の表示を確認します';
        const truncated = node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis' && getComputedStyle(node).overflow === 'hidden';
        const fullName = node.title === node.textContent;
        const stableLayout = JSON.stringify(emblem.getBoundingClientRect().toJSON()) === JSON.stringify(originalEmblem) && getComputedStyle(node).fontSize === originalFontSize;
        node.textContent = node.title = original;
        return truncated && fullName && stableLayout;
      });
      assert.ok(longName, `${label}: long player names truncate, retain the full accessible name, and preserve emblem placement and font size`);
    }
    const lance = snapshot.placements.find(piece => piece.id === 'Lance' && piece.side === 'sente' && piece.col === 4);
    const camera = new PerspectiveCamera(snapshot.camera.fov, snapshot.viewport.width / snapshot.viewport.height, .1, 2000);
    camera.position.fromArray(snapshot.camera.position);
    camera.quaternion.fromArray(snapshot.camera.quaternion);
    camera.updateMatrixWorld();
    const point = new Vector3(...lance.position);
    const profile = manifest.shapeProfiles.Lance;
    point.y += (profile.baseThickness + profile.tipThickness) / 2;
    point.project(camera);
    const boardCanvas = page.locator('canvas');
    const before = label === 'desktop' ? await boardCanvas.screenshot() : null;
    const lancePosition = { x: (point.x + 1) * snapshot.viewport.width / 2, y: (1 - point.y) * snapshot.viewport.height / 2 };
    const destinations = [
      { row: 5, col: 4, capture: false },
      { row: 4, col: 4, capture: false },
      { row: 3, col: 4, capture: false },
      { row: 2, col: 4, capture: true },
    ];
    if (label === (requested || 'desktop')) {
      await page.mouse.move(canvas.x + lancePosition.x, canvas.y + lancePosition.y);
      const hovered = await page.evaluate(() => window.matchPreview.snapshot());
      assert.deepEqual(hovered.moveLights, destinations, `${label}: hovering previews the destinations`);
      await page.mouse.move(canvas.x + 5, canvas.y + 5);
      assert.deepEqual(await page.evaluate(() => window.matchPreview.snapshot().moveLights), []);
    }
    await boardCanvas.click({ position: lancePosition });
    assert.deepEqual(await page.evaluate(() => window.matchPreview.snapshot().moveLights), destinations,
      `${label}: the selected lance lights its four legal destinations`);
    await page.waitForFunction(() => window.matchProjectionSamplers > 0);
    const samplers = await page.evaluate(() => window.matchProjectionSamplers);
    assert.ok(samplers <= 16, `${label}: the projected board must fit in 16 texture units, got ${samplers}`);
    if (before) await assertMoveLightAppearance(page, before, await boardCanvas.screenshot());
    await page.mouse.move(canvas.x + 5, canvas.y + 5);
    assert.deepEqual(await page.evaluate(() => window.matchPreview.snapshot().moveLights), destinations);
    await boardCanvas.click({ position: { x: 5, y: 5 } });
    assert.deepEqual(await page.evaluate(() => window.matchPreview.snapshot().moveLights), [], `${label}: clearing selection removes the destination lights`);
  }
  await page.evaluate(() => window.matchPreview.intro.seek(.35));
  for (const item of await page.locator('.player-card, [data-character-slot]').all()) assert.equal(await item.isVisible(), false);
  assert.equal(await page.locator('#resign').isEnabled(), false);
  await page.locator('#skip-intro').click();
  for (const item of await page.locator('.player-card, [data-character-slot]').all()) assert.equal(await item.isVisible(), true);
  assert.equal(await page.locator('#resign').isEnabled(), true);
  const localClock = page.locator('.local [data-time]');
  const gaugeRatio = side => page.locator(`[data-side=${side}] .clock-progress`).evaluate(gauge =>
    gauge.getBoundingClientRect().width / gauge.parentElement.getBoundingClientRect().width);
  const before = await localClock.textContent();
  await page.waitForFunction(previous => document.querySelector('.local [data-time]').textContent !== previous, before);
  const runningRatio = await gaugeRatio('sente');
  assert.ok(runningRatio > 0 && runningRatio < 1, 'The active timer bar must shorten as time elapses');
  assert.equal(await gaugeRatio('gote'), 1, 'The inactive timer bar must remain full');
  await page.locator('#resign').click();
  const timeInDialog = await localClock.textContent();
  await page.waitForFunction(previous => document.querySelector('.local [data-time]').textContent !== previous, timeInDialog);
  assert.equal(await page.locator('dialog').isVisible(), true);
  assert.ok(await gaugeRatio('sente') < runningRatio, 'The server clock keeps running while the resignation dialog is open');
  await page.getByRole('button', { name: '戻る', exact: true }).click();
  await page.locator('#resign').click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog').isVisible(), false);
  await page.locator('#resign').click();
  await page.getByRole('button', { name: '投了する', exact: true }).click();
  await page.getByText('あなたの負け（投了）', { exact: true }).waitFor();
  assert.equal(await page.locator('#resign').isDisabled(), true);
  const returnToMenu = page.getByRole('link', { name: 'メニューに戻る' });
  assert.equal(await returnToMenu.evaluate(node => node === document.activeElement), true);
  const finishedTime = await localClock.textContent();
  const finishedRatio = await gaugeRatio('sente');
  await page.waitForTimeout(1200);
  assert.equal(await localClock.textContent(), finishedTime);
  assert.equal(await gaugeRatio('sente'), finishedRatio);
  assert.deepEqual(errors, []);
  await page.route('**/sanctuary.glb', route => route.abort());
  await page.reload();
  await page.locator('[role=alert]').waitFor();
  assert.equal(await page.locator('#resign').isEnabled(), false);
  console.log(JSON.stringify({ ok: true, layouts: requested || 'all', selection: true, framing: true, hud: true, clocks: true, resignation: true, loadFailure: true }));
} finally { await browser?.close(); await server.close(); }
