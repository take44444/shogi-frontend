import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  await fs.mkdir('test-results', { recursive: true });
  async function checkLayout(label) {
    await page.waitForFunction(() => window.matchPreview && Math.abs(window.matchPreview.snapshot().viewport.width - document.querySelector('canvas').getBoundingClientRect().width) < 1);
    const geometry = await page.evaluate(() => {
      const snapshot = window.matchPreview.snapshot();
      const canvas = document.querySelector('canvas').getBoundingClientRect();
      const rect = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      return { snapshot, actionFont: parseFloat(getComputedStyle(document.querySelector('#resign')).fontSize) / document.querySelector('.match-stage').offsetWidth, canvas: rect(document.querySelector('canvas')), cards: [...document.querySelectorAll('.player-card, .match-operation, .match-title, #resign')].map(rect), meshes: snapshot.framedMeshes.map(mesh => ({ name: mesh.name, left: Math.min(...mesh.corners.map(([x]) => canvas.left + (x + 1) * canvas.width / 2)), right: Math.max(...mesh.corners.map(([x]) => canvas.left + (x + 1) * canvas.width / 2)), top: Math.min(...mesh.corners.map(([, y]) => canvas.top + (1 - y) * canvas.height / 2)), bottom: Math.max(...mesh.corners.map(([, y]) => canvas.top + (1 - y) * canvas.height / 2)) })) };
    });
    assert.ok(Math.abs(geometry.snapshot.viewport.width / geometry.snapshot.viewport.height - 16 / 9) < .01);
    assert.equal(geometry.snapshot.projection, 'orthographic');
    assert.ok(Math.abs(geometry.snapshot.elevation - 67) < 1e-6);
    assert.equal(geometry.snapshot.placements.length, 40);
    assert.ok(geometry.snapshot.fitCorners.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1));
    for (const card of geometry.cards) for (const mesh of geometry.meshes) {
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
    await page.screenshot({ path: `test-results/match-${label}.png`, fullPage: true, timeout: 120000 });
    return geometry;
  }
  let reference, desktopFont, referenceModal;
  const desktop = await checkLayout('desktop');
  desktopFont = desktop.actionFont;
  reference = desktop.cards.map(card => Object.fromEntries(Object.entries(card).map(([key, value]) => [key, (value - (key === 'left' || key === 'right' ? desktop.canvas.left : desktop.canvas.top)) / (key === 'left' || key === 'right' ? desktop.snapshot.viewport.width : desktop.snapshot.viewport.height)])));
  assert.ok(desktop.cards[1].left > desktop.canvas.right / 2 && desktop.cards[1].top < 100);
  assert.ok(desktop.cards[2].left < 100 && desktop.cards[2].bottom > 800);
  await page.setViewportSize({ width: 1200, height: 800 });
  await checkLayout('medium');
  await page.setViewportSize({ width: 640, height: 980 });
  await checkLayout('narrow');
  await page.setViewportSize({ width: 390, height: 844 });
  await checkLayout('mobile');
  await page.setViewportSize({ width: 844, height: 390 });
  await checkLayout('landscape');
  await page.locator('#resign').focus();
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
  await failed.route('**/King.glb', route => route.abort());
  await failed.goto(server.resolvedUrls.local[0]);
  await failed.locator('[role="alert"]').waitFor({ timeout: 120000 });
  assert.match(await failed.locator('[role="alert"]').textContent(), /表示できませんでした/);
  assert.equal(await failed.locator('#resign').isDisabled(), true);
  const result = { ok: true, viewports: ['1600×900', '1200×800', '640×980', '390×844', '844×390'], cardMeshOverlap: false, dialog: 'keyboard cancel, Escape and confirm', clocks: 'fixed demo', failure: 'visible, action disabled', browserErrors: errors };
  await fs.writeFile('test-results/match-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
