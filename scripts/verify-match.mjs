import { assertGameFraming, assertOriginalCamera } from './verify-game-framing.mjs';
import { assertStagePresentation, verifyStageLayouts } from './verify-stage-layout.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { PerspectiveCamera, Vector3 } from 'three';
import { initialPlacements, CELL_DEPTH } from '../src/placements.js';

const layouts = {
  desktop: { width: 1600, height: 900, dpr: 1 },
  fractional: { width: 1920, height: 912, dpr: 1 },
  medium: { width: 1200, height: 800, dpr: 1 },
  narrow: { width: 640, height: 980, dpr: 1 },
  mobile: { width: 390, height: 844, dpr: 1 },
  landscape: { width: 844, height: 390, dpr: 1 },
  retina: { width: 844, height: 650, dpr: 2 },
};
const args = process.argv.slice(2);
const selectedLayout = args[0]?.startsWith('--layout=') ? args[0].slice('--layout='.length) : undefined;
assert.ok(args.length === 0 || (args.length === 1 && Object.hasOwn(layouts, selectedLayout)), `Usage: node scripts/verify-match.mjs [--layout=${Object.keys(layouts).join('|')}]`);
const testedLayouts = selectedLayout ? [...new Set(['desktop', selectedLayout])] : Object.keys(layouts);
const commonChecks = !selectedLayout || selectedLayout === 'desktop';

const manifest = JSON.parse(await fs.readFile('public/models/pieces/ichiji/manifest.json', 'utf8'));
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  if (commonChecks) await verifyStageLayouts(browser, server.resolvedUrls.local[0], '/');
  let page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  page.setDefaultNavigationTimeout(120000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const portraitRequests = [];
  page.on('request', request => { if (/portrait/i.test(request.url())) portraitRequests.push(request.url()); });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('[role="alert"]') || window.matchPreview?.intro.snapshot().status === 'complete', undefined, { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  assert.equal(await page.locator('.environment-art').count(), 0);
  const fontSession = await page.context().newCDPSession(page);
  await fontSession.send('DOM.enable');
  await fontSession.send('CSS.enable');
  const { root } = await fontSession.send('DOM.getDocument');
  const { nodeId } = await fontSession.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-name]' });
  const { fonts } = await fontSession.send('CSS.getPlatformFontsForNode', { nodeId });
  assert.ok(fonts.some(font => font.isCustomFont && font.familyName.startsWith('Noto Serif JP') && font.glyphCount >= 5), 'Japanese names must actually render with the self-hosted Mincho font');
  await fontSession.detach();
  assert.equal(await page.locator('.portrait, .player-card img, [aria-label="人物画像の仮置き"]').count(), 0, 'Cards reserve empty model mounts without character artwork');
  const clockTextDetectionControls = [];
  for (const side of ['sente', 'gote']) {
    const card = page.locator(`[data-side="${side}"]`);
    for (const field of ['name', 'rank', 'time']) assert.ok((await card.locator(`[data-${field}]`).textContent()).trim());
    const mount = card.locator('[data-character-slot]');
    assert.equal(await mount.count(), 1);
    const reservation = await mount.evaluate(node => ({ width: node.offsetWidth, height: node.offsetHeight, empty: node.childElementCount === 0, overflow: getComputedStyle(node).overflow }));
    assert.ok(reservation.width >= 190 && reservation.height >= 200 && reservation.empty);
    assert.equal(reservation.overflow, 'visible');
    assert.equal(await card.locator('.clock-label').textContent(), '持ち時間');
    const hierarchy = await card.evaluate(node => {
      const name = node.querySelector('[data-name]').getBoundingClientRect();
      const clock = node.querySelector('.clock').getBoundingClientRect();
      return name.bottom <= clock.top || name.right <= clock.left;
    });
    assert.ok(hierarchy, 'The complete player name must have its own line or sit left of the clock');
    const clockTextMask = await card.evaluate(async node => {
      const clock = node.querySelector('.clock');
      const image = new Image(); image.src = getComputedStyle(clock).backgroundImage.match(/url\(["']?(.*?)["']?\)/)[1]; await image.decode();
      const mask = document.createElement('canvas'); mask.width = clock.offsetWidth; mask.height = clock.offsetHeight;
      const context = mask.getContext('2d'); context.drawImage(image, 0, 0, mask.width, mask.height);
      const alpha = context.getImageData(0, 0, mask.width, mask.height).data;
      const detect = () => {
        const bounds = clock.getBoundingClientRect();
        return ['.player-side', '[data-name]', '[data-rank]'].filter(selector => {
          const field = node.querySelector(selector).getBoundingClientRect();
          for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
            const screenX = bounds.left + (x + .5) * bounds.width / mask.width;
            const screenY = bounds.top + (y + .5) * bounds.height / mask.height;
            if (alpha[(y * mask.width + x) * 4 + 3] > 64 && screenX >= field.left && screenX <= field.right && screenY >= field.top && screenY <= field.bottom) return true;
          }
          return false;
        });
      };
      const obstructions = detect();
      const original = clock.style.transform;
      const rank = node.querySelector('[data-rank]').getBoundingClientRect();
      const bounds = clock.getBoundingClientRect();
      const scale = bounds.width / clock.offsetWidth;
      try {
        clock.style.transform = `translate(${((rank.left + rank.right - bounds.left - bounds.right) / 2) / scale}px, ${((rank.top + rank.bottom - bounds.top - bounds.bottom) / 2) / scale}px)`;
        return { obstructions, detectionControl: detect().includes('[data-rank]') };
      } finally { clock.style.transform = original; }
    });
    assert.deepEqual(clockTextMask.obstructions, [], `${side}: painted clock bezel must leave player text and full rank visible`);
    assert.equal(clockTextMask.detectionControl, true, `${side}: clock-versus-rank detector must reject a known-bad painted overlap`);
    clockTextDetectionControls.push(side);
    const overflowVisible = await mount.evaluate(card => {
      const probe = document.createElement('span');
      Object.assign(probe.style, { position: 'absolute', left: '20px', top: '-12px', width: '8px', height: '8px', pointerEvents: 'auto' });
      card.append(probe);
      const rect = probe.getBoundingClientRect();
      const visible = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === probe;
      probe.remove();
      return visible;
    });
    assert.ok(overflowVisible, 'Card edges must allow future character content to overflow');
  }
  const clockStyles = await page.locator('.clock').evaluateAll(nodes => nodes.map(node => ({ width: node.offsetWidth, height: node.offsetHeight, digits: parseFloat(getComputedStyle(node.querySelector('[data-time]')).fontSize), family: getComputedStyle(node.querySelector('[data-time]')).fontFamily })));
  assert.deepEqual(clockStyles[0], clockStyles[1], 'Both clocks must share proportions and typography');
  assert.ok(clockStyles[0].width >= 140 && clockStyles[0].height >= 100 && clockStyles[0].digits >= 40 && clockStyles[0].family.includes('serif'), 'Clocks need large serif digits inside independent bezels');
  const frame = await page.locator('.character-stage').first().evaluate(async node => {
    const style = getComputedStyle(node);
    const source = style.backgroundImage.match(/url\(["']?(.*?)["']?\)/)[1];
    const image = new Image(); image.src = source; await image.decode();
    return { source: new URL(source).pathname, width: image.naturalWidth, height: image.naturalHeight, pointerEvents: style.pointerEvents };
  });
  assert.equal(frame.source, '/artwork/character-medallion.svg');
  assert.ok(frame.width >= 220 && frame.height >= 220, 'The decorative medallion must decode at usable size');
  assert.equal(frame.pointerEvents, 'none', 'Player decoration must not intercept input');
  await fs.mkdir('test-results', { recursive: true });
  async function checkLayout(label, { referenceOnly = false } = {}) {
    console.log(`Checking match layout: ${label}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => {
      const shell = document.querySelector('.stage-shell');
      const rect = document.querySelector('canvas').getBoundingClientRect();
      const width = Math.min(shell.clientWidth, shell.clientHeight * 16 / 9);
      return window.matchPreview && Math.abs(rect.width - width) < .02 && Math.abs(rect.height - width * 9 / 16) < .02;
    }, undefined, { timeout: 120000 });
    const geometry = await page.evaluate(() => {
      const snapshot = window.matchPreview.snapshot();
      const canvas = document.querySelector('canvas').getBoundingClientRect();
      const rect = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      return { playerFrames: [...document.querySelectorAll('.player-card')].map(node => ({ side: node.dataset.side, card: rect(node), medallion: rect(node.querySelector('.character-stage')) })), playerFields: [...document.querySelectorAll('.player-card [data-name], .player-card [data-rank], .player-card [data-time]')].map(field => ({ field: rect(field), card: rect(field.closest('.player-card')) })), snapshot, actionFont: parseFloat(getComputedStyle(document.querySelector('#resign')).fontSize) / document.querySelector('.match-stage').offsetWidth, canvas: rect(document.querySelector('canvas')), cards: [...document.querySelectorAll('.player-card, .match-operation, #resign')].map(rect) };
    });
    await assertStagePresentation(page, label);
    assert.equal(await page.locator('.portrait, .player-card img, [aria-label="人物画像の仮置き"]').count(), 0, `${label}: cards must have no character artwork`);
    assert.ok(Math.abs(geometry.snapshot.viewport.width / geometry.snapshot.viewport.height - 16 / 9) < .01);
    assert.equal(geometry.snapshot.rendering.transparent, false);
    assert.equal(geometry.snapshot.rendering.clearAlpha, 1);
    assert.deepEqual(geometry.snapshot.environment.floorMeshes, ['Terrace_Floor_Planks']);
    assert.equal(geometry.snapshot.environment.asset, '/models/environment/terrace.glb');
    assert.ok(geometry.snapshot.environment.meshes.some(mesh => mesh.name === 'Terrace_Floor_Planks' && mesh.materials.some(material => material.textured && material.clearcoat > 0)));
    for (const { field, card } of geometry.playerFields) {
      assert.ok(field.left >= card.left && field.right <= card.right && field.top >= card.top && field.bottom <= card.bottom, `${label}: player text and clock must remain within their panel`);
    }
    assert.equal(geometry.snapshot.projection, 'perspective');
    assert.ok(Math.abs(geometry.snapshot.elevation - 67) < 1e-6);
    assert.equal(geometry.snapshot.placements.length, 40);
    assert.equal(new Set(geometry.snapshot.loadedIds).size, 15);
    assert.deepEqual(geometry.snapshot.sharedResources, { commonMaterials: 2, commonTextures: 6 });
    assert.equal(geometry.snapshot.camera.fov, 30);
    assert.equal(geometry.snapshot.rendering.perspectiveAO, true);
    assert.deepEqual(geometry.snapshot.placements.map(({ id, side, row, col }) => ({ id, side, row, col })), initialPlacements());
    for (const piece of geometry.snapshot.placements) {
      assert.equal(piece.rotation, piece.side === 'gote' ? Math.PI : 0);
      assert.ok(Math.abs(piece.position[1] - 0.025) < 1e-6);
      assert.ok(Math.abs(piece.position[2] - (piece.row - 4) * CELL_DEPTH) < 1e-6);
      assert.equal(piece.carvedPbr, true);
      assert.deepEqual(piece.pigmentLinearColor, [0, 0, 0]);
    }
    assert.equal(geometry.snapshot.framedMeshes.filter(mesh => mesh.name.startsWith('Board_Foot_Blockout')).length, 4);
    for (const side of ['Black', 'White']) for (const member of ['Leg', 'Apron', 'Stretcher']) {
      assert.equal(geometry.snapshot.framedMeshes.filter(mesh => mesh.name.startsWith(`Stand_${side}_${member}_`)).length, 4);
    }
    assertGameFraming(geometry.snapshot, geometry.canvas, label);
    const obstructionCheck = await page.evaluate(async checkControls => {
      const inside = (point, polygon) => {
        let result = false;
        for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
          const [x, y] = polygon[i], [previousX, previousY] = polygon[j];
          if ((y > point[1]) !== (previousY > point[1]) && point[0] < (previousX - x) * (point[1] - y) / (previousY - y) + x) result = !result;
        }
        return result;
      };
      const surfaces = window.matchPreview.snapshot().interactionSurfaces;
      const scale = document.querySelector('canvas').getBoundingClientRect().width / 1600;
      const detect = async () => {
        const found = [];
        for (const node of document.querySelectorAll('.character-stage, .nameplate, .clock, .match-title, .match-operation, .player-side, [data-name], [data-rank]')) {
          const rect = node.getBoundingClientRect();
          const source = getComputedStyle(node).backgroundImage.match(/url\(["']?(.*?)["']?\)/)?.[1];
          const mask = document.createElement('canvas');
          mask.width = Math.round(rect.width / scale); mask.height = Math.round(rect.height / scale);
          const context = mask.getContext('2d');
          if (source) {
            const image = new Image(); image.src = source; await image.decode();
            if (getComputedStyle(node).transform.startsWith('matrix(-1,')) { context.translate(mask.width, 0); context.scale(-1, 1); }
            context.drawImage(image, 0, 0, mask.width, mask.height);
          } else { context.fillStyle = '#fff'; context.fillRect(0, 0, mask.width, mask.height); }
          const pixels = context.getImageData(0, 0, mask.width, mask.height).data;
          for (const surface of surfaces) {
            let obstructed = false;
            for (let y = 0; y < mask.height && !obstructed; y++) for (let x = 0; x < mask.width && !obstructed; x++) {
              if (pixels[(y * mask.width + x) * 4 + 3] > 64 && inside([rect.left + (x + .5) * scale, rect.top + (y + .5) * scale], surface.polygon)) obstructed = true;
            }
            if (obstructed) found.push(`${node.className} obscures ${surface.name}`);
          }
        }
        return found;
      };
      const detectionControls = [];
      if (checkControls) for (const surface of surfaces) {
        const center = surface.polygon.reduce((sum, point) => [sum[0] + point[0] / surface.polygon.length, sum[1] + point[1] / surface.polygon.length], [0, 0]);
        const probe = document.createElement('div');
        probe.className = 'clock detector-probe';
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="white"/></svg>';
        Object.assign(probe.style, { position: 'fixed', left: `${center[0] - 10}px`, top: `${center[1] - 10}px`, width: '20px', height: '20px', filter: 'none', backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(svg)}")` });
        document.body.append(probe);
        try {
          const found = await detect();
          if (!found.includes(`${probe.className} obscures ${surface.name}`)) throw new Error(`Obstruction detector missed known-bad SVG on ${surface.name}`);
          detectionControls.push(surface.name);
        } finally { probe.remove(); }
      }
      return { obstructions: await detect(), detectionControls };
    }, label === 'desktop');
    if (label === 'desktop') detectionControls = obstructionCheck.detectionControls;
    assert.deepEqual(obstructionCheck.obstructions, [], `${label}: painted HUD must leave playing squares and stand tops visible`);
    assert.equal(geometry.snapshot.interactionSurfaces.length, 3);
    for (const binding of geometry.snapshot.standAlignment) {
      const edgeIndex = 2;
      assert.ok(Math.abs(binding.after[binding.playerEdge][edgeIndex] - geometry.snapshot.boardBounds[binding.playerEdge][edgeIndex]) < 1e-7, `${label}: ${binding.side} stand seating edge must align with the board`);
      assert.deepEqual(binding.members.map(member => member.name).sort(), geometry.snapshot.framedMeshes.filter(mesh => mesh.name.startsWith(`Stand_${binding.assetSide}_`)).map(mesh => mesh.name).sort(), 'Every stand member must move with its top');
      for (const member of binding.members) {
        assert.equal(member.after[0], member.before[0], 'Stand lateral placement stays unchanged');
        assert.equal(member.after[1], member.before[1], 'Stand member height stays unchanged');
        assert.ok(Math.abs(member.after[2] - member.before[2] - binding.offsetZ) < 1e-7, `${member.name}: full assembly receives the same seating-edge offset`);
      }
    }
    const stageScale = geometry.snapshot.viewport.width / 1600;
    for (const frame of geometry.playerFrames) {
      const horizontalMargin = (frame.side === 'sente' ? frame.card.left - geometry.canvas.left : geometry.canvas.right - frame.card.right) / stageScale;
      const verticalMargin = (frame.side === 'sente' ? geometry.canvas.bottom - frame.card.bottom : frame.card.top - geometry.canvas.top) / stageScale;
      assert.ok(Math.abs(horizontalMargin - 8) < .05 && Math.abs(verticalMargin - 8) < .05, `${label}: ${frame.side} card stays 8px inside its stage corner`);
      assert.ok(Math.abs((frame.card.right - frame.card.left) / stageScale - 412 * .95) < .05 && Math.abs((frame.card.bottom - frame.card.top) / stageScale - 240 * .95) < .05, `${label}: complete player card uses the approved equal 95% scale`);
    }
    const resignStyle = await page.locator('#resign').evaluate(button => {
      const style = getComputedStyle(button);
      const rect = button.getBoundingClientRect();
      const icon = button.querySelector('svg').getBoundingClientRect();
      const text = button.querySelector('span').getBoundingClientRect();
      return { direction: style.flexDirection, background: style.backgroundImage, rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }, horizontal: icon.right < text.left && Math.abs(icon.top + icon.height / 2 - text.top - text.height / 2) < 1 };
    });
    assert.equal(resignStyle.direction, 'row');
    assert.ok(resignStyle.horizontal, `${label}: resign icon and text share a horizontal row`);
    assert.ok(resignStyle.background.includes('98, 31, 48'), `${label}: resign uses red lacquer`);
    assert.ok(Math.abs((geometry.canvas.right - resignStyle.rect.right) / stageScale - 28) < .05 && Math.abs((resignStyle.rect.top + resignStyle.rect.bottom - geometry.canvas.top - geometry.canvas.bottom) / stageScale) < .05, `${label}: resign stays at right center`);

    assert.equal(await page.locator('.match-operation > *').count(), 1, 'Right-center operation contains only resign');
    assert.equal(await page.locator('.match-operation > #resign').count(), 1);
    assert.equal(await page.locator('.match-title').count(), 0, 'Match has no title overlay');
    for (const name of ['桜庭 こはる', '月城 しおん']) await page.getByRole('heading', { name }).waitFor({ state: 'visible' });
    assert.deepEqual(await page.locator('[data-time]').allTextContents(), ['10:00', '10:00']);
    assert.equal(await page.locator('.match-stage button:visible').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (label !== 'desktop') {
      assert.ok(Math.abs(geometry.actionFont - desktopFont) < .0001, `${label}: button font changed scale`);
      const normalized = geometry.cards.map(card => Object.fromEntries(Object.entries(card).map(([key, value]) => [key, (value - (key === 'left' || key === 'right' ? geometry.canvas.left : geometry.canvas.top)) / (key === 'left' || key === 'right' ? geometry.snapshot.viewport.width : geometry.snapshot.viewport.height)])));
      for (const [index, card] of normalized.entries()) for (const [key, value] of Object.entries(card)) assert.ok(Math.abs(value - reference[index][key]) < .003, `${label}: ${key} changed in fixed layout`);
    }
    const modal = await page.evaluate(() => {
      const dialog = document.querySelector('dialog');
      dialog.showModal();
      const stage = document.querySelector('.match-stage').getBoundingClientRect();
      const bounds = dialog.getBoundingClientRect();
      const result = { width: bounds.width / stage.width, height: bounds.height / stage.height, centerOffset: [bounds.left + bounds.width / 2 - stage.left - stage.width / 2, bounds.top + bounds.height / 2 - stage.top - stage.height / 2].map(value => value * devicePixelRatio), dpr: devicePixelRatio };
      dialog.close();
      return result;
    });
    assert.ok(modal.centerOffset.every(value => Math.abs(value) < .5 + modal.dpr / 64 + .001), `${label}: dialog must stay centered within half a physical pixel of the stage`);
    if (label === 'desktop') referenceModal = modal;
    else for (const key of ['width', 'height']) assert.ok(Math.abs(modal[key] - referenceModal[key]) < .001, `${label}: dialog changed scale`);
    if (!referenceOnly) {
      const current = await page.evaluate(() => window.matchPreview.snapshot());
      const pawn = current.placements.find(piece => piece.id === 'Pawn' && piece.side === 'sente' && piece.col === 4);
      const profile = manifest.shapeProfiles.Pawn;
      const camera = new PerspectiveCamera(current.camera.fov, current.viewport.width / current.viewport.height, .1, 2000);
      camera.position.fromArray(current.camera.position);
      camera.quaternion.fromArray(current.camera.quaternion);
      camera.updateMatrixWorld();
      const center = new Vector3(...pawn.position);
      center.y += (profile.baseThickness + profile.tipThickness) / 2;
      center.project(camera);
      await page.locator('canvas').click({ position: { x: (center.x + 1) * current.viewport.width / 2, y: (1 - center.y) * current.viewport.height / 2 } });
      assertOriginalCamera(await page.evaluate(() => window.matchPreview.snapshot()), `${label}: after selection`);
      assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected?.index), pawn.index, `${label}: canvas must receive pointer selection through the HTML overlay`);
      await page.locator('canvas').click({ position: { x: 5, y: 5 } });
      assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected), null);
      await page.screenshot({ path: `test-results/match-${label}.png`, fullPage: true, timeout: 120000 });
    }
    return geometry;
  }
  let reference, desktopFont, referenceModal, detectionControls;
  const desktop = await checkLayout('desktop', { referenceOnly: !!selectedLayout && selectedLayout !== 'desktop' });
  if (commonChecks) {
    const pawn = desktop.snapshot.placements.find(piece => piece.id === 'Pawn' && piece.side === 'sente' && piece.col === 4);
    await page.mouse.click(pawn.screen[0], pawn.screen[1] - 5);
    assert.deepEqual(await page.evaluate(() => window.matchPreview.snapshot().selected), { id: pawn.id, side: pawn.side, row: pawn.row, col: pawn.col, index: pawn.index });
    const oppositePawn = desktop.snapshot.placements.find(piece => piece.id === 'Pawn' && piece.side === 'gote' && piece.col === 4);
    await page.mouse.click((pawn.screen[0] + oppositePawn.screen[0]) / 2, (pawn.screen[1] + oppositePawn.screen[1]) / 2);
    assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected), null);
  }
  desktopFont = desktop.actionFont;
  reference = desktop.cards.map(card => Object.fromEntries(Object.entries(card).map(([key, value]) => [key, (value - (key === 'left' || key === 'right' ? desktop.canvas.left : desktop.canvas.top)) / (key === 'left' || key === 'right' ? desktop.snapshot.viewport.width : desktop.snapshot.viewport.height)])));
  async function checkViewport(label) {
    const { width, height, dpr } = layouts[label];
    if (dpr === 1) {
      await page.setViewportSize({ width, height });
    } else {
      await page.close();
      page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
      page.setDefaultNavigationTimeout(120000);
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (/portrait/i.test(request.url())) portraitRequests.push(request.url()); });
      await page.goto(server.resolvedUrls.local[0]);
      await page.waitForFunction(() => window.matchPreview?.intro.snapshot().status === 'complete', undefined, { timeout: 120000 });
    }
    await checkLayout(label);
  }
  for (const label of testedLayouts.filter(label => label !== 'desktop' && (selectedLayout || label !== 'retina'))) await checkViewport(label);
  await page.locator('#resign').focus();
  const focusedResign = await page.locator('#resign').evaluate(button => {
    const style = getComputedStyle(button);
    const rect = button.getBoundingClientRect();
    return { focused: document.activeElement === button, outline: parseFloat(style.outlineWidth), outlineStyle: style.outlineStyle, target: document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === button };
  });
  assert.ok(focusedResign.focused && focusedResign.outline > 0 && focusedResign.outlineStyle !== 'none', 'Keyboard focus must remain visible');
  assert.equal(focusedResign.target, true, 'Decoration must leave the resign action clickable');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('dialog').evaluate(node => node.open), true);
  assert.equal(await page.getByRole('button', { name: '戻る', exact: true }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog').evaluate(node => node.open), false);
  assert.equal(await page.evaluate(() => window.matchPreview.snapshot().state), 'preview');
  await page.locator('#resign').press('Enter');
  await page.getByRole('button', { name: '戻る', exact: true }).press('Enter');
  assert.equal(await page.evaluate(() => window.matchPreview.snapshot().state), 'preview');
  await page.locator('#resign').press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.matchPreview.snapshot().state === 'resigned');
  assert.equal(await page.locator('#resign').isDisabled(), true);
  assert.match(await page.locator('#match-status').textContent(), /プレビュー終了/);
  assert.deepEqual(errors, []);
  if (commonChecks) {
    const failed = await browser.newPage();
    await failed.route('**/models/environment/terrace.glb', route => route.abort());
    await failed.goto(server.resolvedUrls.local[0]);
    await failed.locator('[role="alert"]').waitFor({ timeout: 120000 });
    assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
    assert.equal(await failed.locator('#resign').isDisabled(), true);
    await failed.unroute('**/models/environment/terrace.glb');
    await failed.route('**/King.glb', route => route.abort());
    await failed.goto(server.resolvedUrls.local[0]);
    await failed.locator('[role="alert"]').waitFor({ timeout: 120000 });
    assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
    assert.equal(await failed.locator('#resign').isDisabled(), true);
    await failed.close();
  }
  if (!selectedLayout) await checkViewport('retina');
  await page.close();
  assert.deepEqual(errors, []);
  assert.deepEqual(portraitRequests, [], 'Match must not request portrait assets');
  const result = { ok: true, portraitRequests, frame, fonts, environment: desktop.snapshot.environment, scope: selectedLayout ? `layout:${selectedLayout}` : 'full', testedLayouts, baselineOnly: selectedLayout && selectedLayout !== 'desktop' ? ['desktop'] : [], commonChecks, viewports: testedLayouts.map(label => { const { width, height, dpr } = layouts[label]; return `${width}×${height} DPR${dpr}`; }), canvasPresentation: 'pixel-aligned origin, unscaled, buffer matches display and DPR', pointerSelection: selectedLayout ? [selectedLayout] : testedLayouts, interactionSurfaceObstruction: false, clockTextObstruction: false, clockTextDetectionControls, seatingEdges: desktop.snapshot.standAlignment.map(({ side, playerEdge, offsetZ }) => ({ side, playerEdge, offsetZ })), framing: { kind: 'fixed original camera', exactPose: 'scripts/fixtures/match-camera.json', playerFrames: { gote: 'top-right', sente: 'bottom-left' } }, detectionControls, dialog: { geometry: testedLayouts, keyboard: selectedLayout || 'landscape', checks: 'keyboard cancel, Escape and confirm' }, clocks: 'fixed demo', failure: commonChecks ? 'visible, action disabled' : 'skipped; run desktop/full for coverage', browserErrors: errors };
  await fs.writeFile(`test-results/match-verification${selectedLayout ? `-${selectedLayout}` : ''}.json`, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
