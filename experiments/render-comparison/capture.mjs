import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(root, 'test-results/render-comparison');
const clipFilter = process.env.COMPARISON_CLIP;
if (clipFilter && !['promotion', 'capture'].includes(clipFilter)) throw new Error('COMPARISON_CLIP must be promotion or capture');
await fs.mkdir(output, { recursive: true });
const evidenceFile = clipFilter ? `evidence-${clipFilter}.json` : 'evidence.json';
const controlsOnly = process.env.COMPARISON_CONTROLS_ONLY === '1';
const evidence = controlsOnly ? JSON.parse(await fs.readFile(path.join(output, evidenceFile), 'utf8')) : { snapshots: {}, browserErrors: [], shaderErrors: [], controls: {}, comparisons: [] };
delete evidence.ok;
await fs.writeFile(path.join(output, evidenceFile), JSON.stringify(evidence, null, 2) + '\n');
const server = await createServer({ root, server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 800 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(120000);
  page.on('pageerror', error => evidence.browserErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') evidence.shaderErrors.push(message.text()); });
  await page.goto(`${server.resolvedUrls.local[0]}experiments/render-comparison/`);
  await page.evaluate(() => window.renderComparison.ready);
  const initial = await page.evaluate(() => window.renderComparison.snapshot());
  assert.equal(initial.timeline.playback, 'paused');
  assert.equal(initial.timeline.time, 0);
  assert.equal(await page.locator('[data-variant]').count(), 2);
  assert.equal(initial.placements.length, 46);
  evidence.worldValidation = initial.worldValidation;
  for (const face of initial.worldValidation.diffuseFaceRadiance) face.forEach((value, index) => {
    assert.ok(Math.abs(value - initial.worldValidation.expectedLinear[index]) < 0.002, 'Constant world must survive PMREM');
  });
  for (const map of initial.shadowCoverage.maps) assert.ok(map.maxAbsXY < 1 && map.minZ > -1 && map.maxZ < 1, 'Key shadows must cover the visible floor');

  const capture = async name => {
    evidence.snapshots[name] = await page.evaluate(() => window.renderComparison.snapshot());
    await page.locator('canvas').screenshot({ path: path.join(output, `${name}.png`), animations: 'disabled' });
  };
  const allTimes = { promotion: [0, 1, 2.5, 4, 5], capture: [0, 1, 1.6, 3.2, 5] };
  const times = clipFilter ? { [clipFilter]: allTimes[clipFilter] } : allTimes;
  if (!controlsOnly) {
    for (const [clipId, samples] of Object.entries(times)) {
      await page.evaluate(id => window.renderComparison.setClip(id), clipId);
      for (const time of samples) {
        console.log(`Checking ${clipId} at ${time}s`);
        await page.evaluate(time => { window.renderComparison.setVariant('aligned'); window.renderComparison.seek(time); }, time);
        const name = `${clipId}-${String(time).replace('.', '_')}`;
        await capture(`${name}-B`);
        await page.evaluate(() => { window.basePixels = window.renderComparison.pixels(); });
        await page.evaluate(() => window.renderComparison.setVariant('aligned-ao'));
        await capture(`${name}-C`);
        const b = evidence.snapshots[`${name}-B`];
        const c = evidence.snapshots[`${name}-C`];
        for (const key of ['camera', 'timeline', 'placements', 'animated', 'lighting', 'viewport']) assert.deepEqual(c[key], b[key], `B/C must share ${key}`);
        assert.equal(c.ao.perspectiveDefine, 0);
        const difference = await page.evaluate(() => {
          const base = window.basePixels;
          const ao = window.renderComparison.pixels();
          const { width, height } = window.renderComparison.snapshot().viewport;
          const box = window.renderComparison.snapshot().animated.pawn.screenBounds;
          let darkened = 0, untouched = 0, localDarkened = 0;
          for (let i = 0; i < ao.length; i += 4) {
            const delta = (base[i] + base[i + 1] + base[i + 2] - ao[i] - ao[i + 1] - ao[i + 2]) / 3;
            const x = i / 4 % width, y = height - 1 - Math.floor(i / 4 / width);
            if (delta > 2) {
              darkened++;
              if (x >= box.minX - 24 && x <= box.maxX + 24 && y >= box.minY - 24 && y <= box.maxY + 24) localDarkened++;
            }
            if (Math.abs(delta) < 1) untouched++;
          }
          window.motionPixels ||= {};
          window.motionPixels[`${window.renderComparison.snapshot().timeline.clipId}:${window.renderComparison.snapshot().timeline.time}`] = ao;
          return { darkened, untouched, localDarkened, total: width * height };
        });
        evidence.comparisons.push({ clipId, time, difference });
        assert.ok(difference.darkened > 300, 'AO must visibly affect geometry');
        assert.ok(difference.untouched > difference.total / 2, 'AO must preserve most image pixels');
        if (time === 0 || time === 5) assert.ok(difference.localDarkened > 5, 'AO must affect contact near the animated pawn');
        if (time === 0 || time === samples[2] || time === 5) {
          await page.evaluate(() => window.renderComparison.setAOBypass(true));
          const changed = await page.evaluate(() => {
            const actual = window.renderComparison.pixels();
            return actual.reduce((count, value, i) => count + Number(value !== window.basePixels[i]), 0);
          });
          assert.equal(changed, 0, 'C with bypass must equal B byte for byte at every checked pose');
          await page.evaluate(() => window.renderComparison.setAOBypass(false));
        }
        await fs.writeFile(path.join(output, evidenceFile), JSON.stringify(evidence, null, 2) + '\n');
      }
    }

    const shadingClip = clipFilter || 'promotion';
    const shadingTime = shadingClip === 'promotion' ? 2.5 : 3.2;
    evidence.controls.liveShading = await page.evaluate(({ beforeBounds, afterBounds, clipId, time }) => {
      const before = window.motionPixels[`${clipId}:0`];
      const after = window.motionPixels[`${clipId}:${time}`];
      const { width, height } = window.renderComparison.snapshot().viewport;
      let changedOutsideGeometry = 0;
      for (let i = 0; i < after.length; i += 4) {
        const x = i / 4 % width, y = height - 1 - Math.floor(i / 4 / width);
        if ([...beforeBounds, ...afterBounds].some(box => x >= box.minX - 2 && x <= box.maxX + 2 && y >= box.minY - 2 && y <= box.maxY + 2)) continue;
        if (Math.abs(after[i] - before[i]) + Math.abs(after[i + 1] - before[i + 1]) + Math.abs(after[i + 2] - before[i + 2]) > 6) changedOutsideGeometry++;
      }
      return { changedOutsideGeometry };
    }, { clipId: shadingClip, time: shadingTime, beforeBounds: Object.values(evidence.snapshots[`${shadingClip}-0-C`].animated).map(actor => actor.screenBounds), afterBounds: Object.values(evidence.snapshots[`${shadingClip}-${String(shadingTime).replace('.', '_')}-C`].animated).map(actor => actor.screenBounds) });
    assert.ok(evidence.controls.liveShading.changedOutsideGeometry > 10, 'Motion must update shading beyond the pawn geometry');

    evidence.controls.geometry = {};
    await page.evaluate(() => window.renderComparison.setVariant('aligned'));
    for (const clipId of Object.keys(times)) {
      await page.evaluate(id => window.renderComparison.setClip(id), clipId);
      const samples = await page.evaluate(() => {
        const results = [];
        const times = Array.from({ length: 11 }, (_, index) => index * 0.5);
        if (window.renderComparison.snapshot().timeline.clipId === 'capture') times.push(0.85, 0.9, 0.95);
        for (const time of times.sort((a, b) => a - b)) {
          window.renderComparison.seek(time);
          results.push(window.renderComparison.snapshot());
        }
        return results;
      });
      for (const sample of samples) for (const actor of Object.values(sample.animated)) {
        if (actor.visible) assert.ok(actor.bounds.min[1] >= sample.contactY - 0.00001, `${clipId} at ${sample.timeline.time}s must clear board`);
      }
      if (clipId === 'capture') for (const sample of samples) {
        const { pawn, captured } = sample.animated;
        assert.ok([0, 1, 2].some(axis => pawn.bounds.max[axis] < captured.bounds.min[axis] || captured.bounds.max[axis] < pawn.bounds.min[axis]), `Capture actors must not intersect at ${sample.timeline.time}s`);
      }
      for (let index = 1; index < samples.length; index++) {
        for (const actor of Object.keys(samples[index].animated)) {
          const before = samples[index - 1].animated[actor];
          const after = samples[index].animated[actor];
          assert.ok(Math.hypot(...after.position.map((value, axis) => value - before.position[axis])) < 1.1, 'Motion must move through intermediate poses');
          assert.ok(Math.max(...after.rotation.map((value, axis) => Math.abs(value - before.rotation[axis]))) < 1.1, 'Rotation must move through intermediate poses');
        }
      }
      evidence.controls.geometry[clipId] = samples.map(sample => ({ time: sample.timeline.time, animated: sample.animated }));
      await page.evaluate(() => { window.renderComparison.seek(2.5); window.renderComparison.seek(0); });
      const reset = await page.evaluate(() => window.renderComparison.snapshot());
      assert.deepEqual(reset.placements, evidence.snapshots[`${clipId}-0-C`].placements, 'Seeking back must restore exact transforms and visibility');
    }
  }
  await page.evaluate(() => window.renderComparison.setClip('promotion'));
  assert.deepEqual((await page.evaluate(() => window.renderComparison.snapshot())).placements, initial.placements, 'Changing clip must restore base46');

  evidence.controls.validation = await page.evaluate(() => {
    const api = window.renderComparison;
    const invalid = [NaN, Infinity, -Infinity, '1', null];
    let rejected = 0;
    for (const value of invalid) for (const method of ['seek', 'setRate']) {
      try { api[method](value); } catch { rejected++; }
    }
    for (const [method, value] of [['setClip', 'missing'], ['setVariant', '__proto__']]) {
      try { api[method](value); } catch { rejected++; }
    }
    api.seek(-5); const lower = api.snapshot().timeline.time;
    api.seek(50); const upper = api.snapshot().timeline.time;
    api.setRate(0); const rateLower = api.snapshot().timeline.rate;
    api.setRate(50); const rateUpper = api.snapshot().timeline.rate;
    api.setRate(1); api.seek(0);
    return { rejected, lower, upper, rateLower, rateUpper };
  });
  assert.deepEqual(evidence.controls.validation, { rejected: 12, lower: 0, upper: 5, rateLower: 0.1, rateUpper: 2 });
  await page.locator('#rate').selectOption('0.25');
  await page.locator('#play').click();
  await page.waitForFunction(() => window.renderComparison.snapshot().timeline.time > 0.05);
  await page.locator('#play').dispatchEvent('click');
  const paused = await page.evaluate(() => window.renderComparison.snapshot().timeline);
  await page.waitForTimeout(250);
  assert.deepEqual(await page.evaluate(() => window.renderComparison.snapshot().timeline), paused, 'Pause must freeze time');
  assert.equal(paused.rate, 0.25);
  assert.equal(paused.playback, 'paused');
  assert.ok(paused.time > 0 && paused.time < 5, 'Pause button must stop playback before the clip ends');
  await page.locator('#scrub').fill('2.5');
  const scrubbed = await page.evaluate(() => window.renderComparison.snapshot());
  assert.equal(scrubbed.timeline.time, 2.5);
  assert.equal(scrubbed.timeline.playback, 'paused');
  await page.locator('[data-variant="aligned-ao"]').click();
  assert.deepEqual((await page.evaluate(() => window.renderComparison.snapshot())).timeline, scrubbed.timeline, 'Switching B/C must preserve time');
  await page.locator('#restart').click();
  assert.equal((await page.evaluate(() => window.renderComparison.snapshot())).timeline.time, 0);
  await page.locator('#clip').selectOption('capture');
  assert.equal((await page.evaluate(() => window.renderComparison.snapshot())).timeline.clipId, 'capture');
  await page.evaluate(() => { window.renderComparison.seek(4.99); window.renderComparison.setRate(2); window.renderComparison.play(); window.renderComparison.play(); });
  await page.waitForFunction(() => window.renderComparison.snapshot().timeline.playback === 'paused');
  assert.equal((await page.evaluate(() => window.renderComparison.snapshot())).timeline.time, 5);
  evidence.controls.playback = { advancedAndPaused: paused, scrubbed: scrubbed.timeline, ended: await page.evaluate(() => window.renderComparison.snapshot().timeline) };
  await page.evaluate(() => { window.renderComparison.setClip('promotion'); window.renderComparison.setRate(1); window.renderComparison.setVariant('aligned-ao'); window.renderComparison.seek(2.5); });
  await page.screenshot({ path: path.join(output, 'comparison-ui.png') });
  await page.evaluate(() => window.renderComparison.setAOOnly(true));
  await capture('ao-only');
  await fs.copyFile(path.join(root, 'assets-src/blender/pieces/ichiji/game-camera.png'), path.join(output, 'native-reference.png'));
  assert.deepEqual(evidence.browserErrors, []);
  assert.deepEqual(evidence.shaderErrors, []);

  const sheet = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const cards = [];
  for (const clip of Object.keys(times)) for (const time of [0, clip === 'promotion' ? 2.5 : 3.2, 5]) {
    const name = `${clip}-${String(time).replace('.', '_')}-C`;
    cards.push(`<figure><figcaption>${clip} · ${time}s · C</figcaption><img src="data:image/png;base64,${(await fs.readFile(path.join(output, `${name}.png`))).toString('base64')}"></figure>`);
  }
  await sheet.setContent(`<style>body{margin:0;background:#30251d;color:#fff6e8;font:18px system-ui;display:grid;grid-template-columns:repeat(3,1fr)}figure{margin:8px}img{width:100%}figcaption{padding:8px}</style>${cards.join('')}`);
  await sheet.screenshot({ path: path.join(output, 'motion-contact-sheet.png'), fullPage: true });
  evidence.ok = true;
  console.log(JSON.stringify({ ok: true, output, controls: evidence.controls.playback, comparisons: evidence.comparisons.length }));
} finally {
  await fs.writeFile(path.join(output, evidenceFile), JSON.stringify(evidence, null, 2) + '\n');
  await browser?.close();
  await server.close();
}
