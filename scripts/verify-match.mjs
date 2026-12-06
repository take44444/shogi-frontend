import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { PerspectiveCamera, Vector3 } from 'three';
import { initialPlacements, CELL_DEPTH } from '../src/placements.js';

const manifest = JSON.parse(await fs.readFile('public/models/pieces/ichiji/manifest.json', 'utf8'));
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  page.setDefaultNavigationTimeout(120000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('[role="alert"]') || window.matchPreview?.intro.snapshot().status === 'complete', undefined, { timeout: 60000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  assert.equal(await page.locator('.environment-art').count(), 0);
  const portraits = await page.locator('.portrait img').evaluateAll(async images => Promise.all(images.map(async image => {
    await image.decode();
    return { side: image.closest('[data-side]').dataset.side, source: image.getAttribute('src'), width: image.naturalWidth, height: image.naturalHeight, fit: getComputedStyle(image).objectFit, position: getComputedStyle(image).objectPosition };
  })));
  assert.deepEqual(portraits.map(({ side, source }) => ({ side, source })), [
    { side: 'gote', source: '/artwork/shion-portrait-v1.png' },
    { side: 'sente', source: '/artwork/koharu-portrait-v1.png' },
  ]);
  assert.ok(portraits.every(image => image.width > 0 && image.height > 0 && image.fit === 'cover' && image.position === '50% 50%'), 'Both portraits must decode and cover their slots');
  assert.equal(await page.getByText('人物画・仮', { exact: true }).count(), 0);
  assert.equal(await page.locator('.portrait span, .portrait small, [aria-label="人物画像の仮置き"]').count(), 0);
  const frame = await page.locator('.player-card').first().evaluate(async card => {
    const style = getComputedStyle(card, '::after');
    const source = new URL(style.backgroundImage.slice(5, -2));
    const image = new Image();
    image.src = source.href;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const visiblePixels = Array.from({ length: pixels.length / 4 }, (_, index) => pixels[index * 4 + 3]).filter(alpha => alpha > 0).length;
    return { source: source.pathname, width: image.naturalWidth, height: image.naturalHeight, visiblePixels, pointerEvents: style.pointerEvents };
  });
  assert.equal(frame.source, '/artwork/player-frame.svg');
  assert.ok(frame.width > 0 && frame.height > 0 && frame.visiblePixels > 0, 'Local decorative SVG must decode and render');
  assert.equal(frame.pointerEvents, 'none', 'Player decoration must not intercept input');
  await fs.mkdir('test-results', { recursive: true });
  async function checkLayout(label) {
    console.log(`Checking match layout: ${label}`);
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
      const decorations = [...document.querySelectorAll('.player-card, .portrait, .match-title')].map(node => {
        const root = node.getBoundingClientRect();
        const style = getComputedStyle(node, node.matches('.match-title') ? '::before' : '::after');
        const base = getComputedStyle(node);
        const scale = canvas.width / 1600;
        const left = root.left + (parseFloat(base.borderLeftWidth) + parseFloat(style.left)) * scale;
        const top = root.top + (parseFloat(base.borderTopWidth) + parseFloat(style.top)) * scale;
        return { left, top, right: left + parseFloat(style.width) * scale, bottom: top + parseFloat(style.height) * scale };
      });
      return { decorations, portraits: [...document.querySelectorAll('.portrait')].map(slot => ({ slot: rect(slot), image: rect(slot.querySelector('img')), card: rect(slot.closest('.player-card')) })), snapshot, actionFont: parseFloat(getComputedStyle(document.querySelector('#resign')).fontSize) / document.querySelector('.match-stage').offsetWidth, canvas: rect(document.querySelector('canvas')), cards: [...document.querySelectorAll('.player-card, .match-operation, .match-title, #resign')].map(rect), meshes: snapshot.framedMeshes.map(mesh => ({ name: mesh.name, left: Math.min(...mesh.corners.map(([x]) => canvas.left + (x + 1) * canvas.width / 2)), right: Math.max(...mesh.corners.map(([x]) => canvas.left + (x + 1) * canvas.width / 2)), top: Math.min(...mesh.corners.map(([, y]) => canvas.top + (1 - y) * canvas.height / 2)), bottom: Math.max(...mesh.corners.map(([, y]) => canvas.top + (1 - y) * canvas.height / 2)) })) };
    });
    const presentation = await page.locator('canvas').evaluate(canvas => {
      const style = getComputedStyle(canvas);
      const rect = canvas.getBoundingClientRect();
      return { display: [rect.width, rect.height], css: [parseFloat(style.width), parseFloat(style.height)], buffer: [canvas.width, canvas.height], expectedBuffer: [Math.floor(rect.width * devicePixelRatio), Math.floor(rect.height * devicePixelRatio)] };
    });
    assert.ok(presentation.display.every((size, index) => Math.abs(size - presentation.css[index]) < .02), `${label}: CSS must not stretch the rendered canvas. Display ${presentation.display}, CSS ${presentation.css}`);
    assert.deepEqual(presentation.buffer, presentation.expectedBuffer, `${label}: canvas buffer must match displayed size and DPR`);
    assert.ok(Math.abs(geometry.snapshot.viewport.width / geometry.snapshot.viewport.height - 16 / 9) < .01);
    assert.equal(geometry.snapshot.rendering.transparent, false);
    assert.equal(geometry.snapshot.rendering.clearAlpha, 1);
    assert.deepEqual(geometry.snapshot.visibleFloorMeshes, []);
    assert.deepEqual(geometry.snapshot.environment.floorMeshes, ['Terrace_Floor_Planks']);
    assert.equal(geometry.snapshot.environment.asset, '/models/environment/terrace.glb');
    assert.ok(geometry.snapshot.environment.meshes.some(mesh => mesh.name === 'Terrace_Floor_Planks' && mesh.materials.some(material => material.textured && material.clearcoat > 0)));
    for (const { slot, image, card } of geometry.portraits) {
      assert.ok(slot.left >= card.left && slot.right <= card.right && slot.top >= card.top && slot.bottom <= card.bottom, `${label}: portrait must stay inside its player card`);
      const scale = geometry.snapshot.viewport.width / 1600;
      assert.ok(Math.abs((card.right - card.left) / scale - 232) < .01, `${label}: player card width changed`);
      assert.ok(Math.abs((slot.right - slot.left) / scale - 212) < .01 && Math.abs((slot.bottom - slot.top) / scale - 130) < .01, `${label}: portrait slot dimensions changed`);
      assert.ok(Math.abs((slot.left - card.left) / scale - 10) < .01 && Math.abs((slot.top - card.top) / scale - 10) < .01, `${label}: portrait slot position changed`);
      assert.ok(image.left >= slot.left && image.right <= slot.right && image.top >= slot.top && image.bottom <= slot.bottom, `${label}: portrait image must stay inside its slot`);
    }
    assert.equal(geometry.snapshot.projection, 'perspective');
    assert.ok(Math.abs(geometry.snapshot.elevation - 67) < 1e-6);
    assert.equal(geometry.snapshot.placements.length, 40);
    assert.equal(new Set(geometry.snapshot.loadedIds).size, 15);
    assert.deepEqual(geometry.snapshot.sharedResources, { commonMaterials: 2, commonTextures: 6 });
    assert.equal(geometry.snapshot.placeholders, 0);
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
    for (const mesh of geometry.snapshot.framedMeshes) {
      assert.ok(mesh.corners.every(([x, y, z]) => Math.abs(x) < 0.985 && Math.abs(y) < 0.985 && Math.abs(z) < 1), `${mesh.name} must have clearance from the frame edge`);
    }

    assert.ok(geometry.snapshot.fitCorners.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1));
    for (const card of [...geometry.cards, ...geometry.decorations]) for (const mesh of geometry.meshes) {
      assert.ok(card.right <= mesh.left || card.left >= mesh.right || card.bottom <= mesh.top || card.top >= mesh.bottom, `${label}: player card overlaps ${mesh.name}`);
    }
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
      const result = { width: bounds.width / stage.width, height: bounds.height / stage.height, x: (bounds.left + bounds.width / 2 - stage.left) / stage.width, y: (bounds.top + bounds.height / 2 - stage.top) / stage.height };
      dialog.close();
      return result;
    });
    assert.ok(Math.abs(modal.x - .5) < .001 && Math.abs(modal.y - .5) < .001, `${label}: dialog is not centered on the stage`);
    if (label === 'desktop') referenceModal = modal;
    else for (const key of ['width', 'height']) assert.ok(Math.abs(modal[key] - referenceModal[key]) < .001, `${label}: dialog changed scale`);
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
    assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected?.index), pawn.index, `${label}: canvas must receive pointer selection through the HTML overlay`);
    await page.locator('canvas').click({ position: { x: 5, y: 5 } });
    assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected), null);
    await page.screenshot({ path: `test-results/match-${label}.png`, fullPage: true, timeout: 120000 });
    return geometry;
  }
  let reference, desktopFont, referenceModal;
  const desktop = await checkLayout('desktop');
  const pawn = desktop.snapshot.placements.find(piece => piece.id === 'Pawn' && piece.side === 'sente' && piece.col === 4);
  await page.mouse.click(pawn.screen[0], pawn.screen[1] - 5);
  assert.deepEqual(await page.evaluate(() => window.matchPreview.snapshot().selected), { id: pawn.id, side: pawn.side, row: pawn.row, col: pawn.col, index: pawn.index });
  const oppositePawn = desktop.snapshot.placements.find(piece => piece.id === 'Pawn' && piece.side === 'gote' && piece.col === 4);
  await page.mouse.click((pawn.screen[0] + oppositePawn.screen[0]) / 2, (pawn.screen[1] + oppositePawn.screen[1]) / 2);
  assert.equal(await page.evaluate(() => window.matchPreview.snapshot().selected), null);

  desktopFont = desktop.actionFont;
  reference = desktop.cards.map(card => Object.fromEntries(Object.entries(card).map(([key, value]) => [key, (value - (key === 'left' || key === 'right' ? desktop.canvas.left : desktop.canvas.top)) / (key === 'left' || key === 'right' ? desktop.snapshot.viewport.width : desktop.snapshot.viewport.height)])));
  assert.ok(desktop.cards[1].left > desktop.canvas.right / 2 && desktop.cards[1].top < 100);
  assert.ok(desktop.cards[2].left < 100 && desktop.cards[2].bottom > 800);
  await page.setViewportSize({ width: 1920, height: 912 });
  await checkLayout('fractional');
  await page.setViewportSize({ width: 1200, height: 800 });
  await checkLayout('medium');
  await page.setViewportSize({ width: 640, height: 980 });
  await checkLayout('narrow');
  await page.setViewportSize({ width: 390, height: 844 });
  await checkLayout('mobile');
  await page.setViewportSize({ width: 844, height: 390 });
  await checkLayout('landscape');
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
  const failed = await browser.newPage();
  await failed.route('**/models/environment/terrace.glb', route => route.abort());
  await failed.goto(server.resolvedUrls.local[0]);
  await failed.locator('[role="alert"]').waitFor({ timeout: 120000 });
  assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
  assert.equal(await failed.locator('#resign').isDisabled(), true);
  await failed.unroute('**/models/environment/terrace.glb');
  for (const portrait of portraits) {
    const pattern = '**' + portrait.source;
    await failed.route(pattern, route => route.abort());
    await failed.goto(server.resolvedUrls.local[0]);
    await failed.locator('[role="alert"]').waitFor({ timeout: 120000 });
    assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
    assert.equal(await failed.locator('#resign').isDisabled(), true);
    assert.equal(await failed.evaluate(() => Boolean(window.matchPreview)), false);
    await failed.unroute(pattern);
  }
  await failed.route('**/King.glb', route => route.abort());
  await failed.goto(server.resolvedUrls.local[0]);
  await failed.locator('[role="alert"]').waitFor({ timeout: 120000 });
  assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
  assert.equal(await failed.locator('#resign').isDisabled(), true);
  await failed.close();
  await page.close();
  page = await browser.newPage({ viewport: { width: 844, height: 650 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  page.setDefaultNavigationTimeout(120000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview?.intro.snapshot().status === 'complete', undefined, { timeout: 120000 });
  await checkLayout('retina');
  assert.deepEqual(errors, []);
  const result = { ok: true, portraits, frame, visibleFloorMeshes: desktop.snapshot.visibleFloorMeshes, environment: desktop.snapshot.environment, viewports: ['1600×900', '1920×912', '1200×800', '640×980', '390×844', '844×390', '844×650 DPR2'], canvasPresentation: 'unscaled, buffer matches display and DPR, pointer selection at each size', cardMeshOverlap: false, dialog: 'keyboard cancel, Escape and confirm', clocks: 'fixed demo', failure: 'visible, action disabled', browserErrors: errors };
  await fs.writeFile('test-results/match-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
