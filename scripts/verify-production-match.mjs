import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { openRankedMatch } from './fixtures/ranked-match.mjs';

const outDir = await mkdtemp(join(tmpdir(), 'shogi-match-build-'));
let browser;
let server;
try {
  const bundle = await build({ build: { outDir, emptyOutDir: true }, logLevel: 'error' });
  for (const chunk of bundle.output.filter(item => item.type === 'chunk')) {
    for (const field of ['matchPreview', 'framedMeshes', 'diffuseFaceRadiance']) {
      assert.ok(!chunk.code.includes(field), `${chunk.fileName} contains verification field ${field}`);
    }
  }
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(120000);
  await openRankedMatch(page, server.resolvedUrls.local[0]);
  await page.locator('#resign:enabled').click();
  await page.getByRole('button', { name: '投了する', exact: true }).click();
  await page.getByText('あなたの負け（投了）', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => 'matchPreview' in window), false);
  console.log('本番ビルドで検証 API を公開せず、対局開始と投了を確認しました。');
} finally {
  await browser?.close();
  await server?.close();
  await rm(outDir, { recursive: true, force: true });
}
