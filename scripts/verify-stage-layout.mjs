import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

export async function assertStagePresentation(page, label, { rendered = true } = {}) {
  const presentation = await page.locator('canvas').evaluate(canvas => {
    const rect = canvas.getBoundingClientRect();
    const shell = document.querySelector('.stage-shell').getBoundingClientRect();
    const style = getComputedStyle(canvas);
    return {
      origin: [rect.left, rect.top],
      center: [rect.left + rect.width / 2, rect.top + rect.height / 2],
      shellCenter: [shell.left + shell.width / 2, shell.top + shell.height / 2],
      display: [rect.width, rect.height],
      css: [parseFloat(style.width), parseFloat(style.height)],
      buffer: [canvas.width, canvas.height],
      dpr: devicePixelRatio,
      transform: getComputedStyle(document.querySelector('.match-surface')).transform,
    };
  });
  const tolerance = presentation.dpr / 64 + .001;
  for (const coordinate of presentation.origin) {
    const physical = coordinate * presentation.dpr;
    assert.ok(Math.abs(physical - Math.round(physical)) < tolerance, `${label}: canvas origin must align with physical pixels, got ${presentation.origin} at DPR ${presentation.dpr}`);
  }
  assert.ok(presentation.center.every((coordinate, index) => Math.abs(coordinate - presentation.shellCenter[index]) * presentation.dpr < .5 + tolerance), `${label}: canvas must stay centered within half a physical pixel`);
  assert.equal(presentation.transform, 'none', `${label}: surface must not transform the rendered canvas`);
  assert.ok(presentation.display.every((size, index) => Math.abs(size - presentation.css[index]) < .02), `${label}: CSS must not stretch the rendered canvas`);
  if (rendered) assert.deepEqual(presentation.buffer, presentation.display.map(size => Math.floor(size * Math.min(presentation.dpr, 2))), `${label}: canvas buffer must match displayed size and DPR`);
  return presentation;
}

export async function verifyStageLayouts(browser, baseURL, path) {
  const results = [];
  for (const dpr of [1, 2, 1.25]) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 912 }, deviceScaleFactor: dpr });
    await page.route('**/models/**', route => route.abort());
    await page.goto(new URL(path, baseURL).href);
    await page.waitForFunction(() => document.querySelector('.match-surface').style.getPropertyValue('--stage-scale'));
    results.push(await assertStagePresentation(page, `${path} 1920×912 DPR${dpr}`, { rendered: false }));
    await page.setViewportSize({ width: 844, height: 650 });
    await page.evaluate(() => {
      const shell = document.querySelector('.stage-shell');
      shell.style.left = '.3px';
      shell.style.top = '37.3px';
      window.dispatchEvent(new Event('resize'));
    });
    results.push(await assertStagePresentation(page, `${path} 844×650 offset shell DPR${dpr}`, { rendered: false }));
    await page.close();
  }
  console.log(JSON.stringify({ stageLayout: path, ok: true, presentations: results }));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
    await verifyStageLayouts(browser, server.resolvedUrls.local[0], process.argv.includes('--intro') ? '/intro.html' : '/');
  } finally {
    await browser?.close();
    await server.close();
  }
}
