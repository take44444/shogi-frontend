import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const origin = process.env.SHOGI_ORIGIN ?? 'http://localhost:5174';
const output = resolve(process.env.SHOGI_SMOKE_OUTPUT ?? 'test-results/smoke');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
});
const errors = [];
const evidence = [];
const watch = (page) =>
  page.on('pageerror', (error) => errors.push(error.message));
const packUrl = (id) => `/assets/packs/${id}-v1/manifest.json`;
async function packReady(page, id) {
  await expect(page.getByTestId('renderer')).toHaveAttribute(
    'data-pack',
    `${id === 'jade' ? 'jade' : 'development'}@1`,
  );
  await expect(page.getByTestId('asset-status')).toHaveAttribute(
    'data-phase',
    'ready',
  );
  await expect(page.getByTestId('board')).toHaveClass(/rendered/);
}
async function demoContext(init) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1080 },
  });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  watch(page);
  await page.goto(`${origin}/demo`);
  return { context, page };
}
try {
  const { context, page } = await demoContext();
  const requests = [];
  page.on('request', (request) =>
    requests.push(new URL(request.url()).pathname),
  );
  await packReady(page, 'development');
  await page.screenshot({ path: `${output}/desktop.png`, fullPage: true });
  const before = await page.getByTestId('board').screenshot();
  const seq = await page.getByTestId('board').getAttribute('data-seq');
  await page.getByTestId('appearance').selectOption(packUrl('jade'));
  await packReady(page, 'jade');
  const jade = await page.getByTestId('board').screenshot();
  assert.notDeepEqual(
    jade,
    before,
    'Replacement must change actual board pixels',
  );
  assert.equal(await page.getByTestId('board').getAttribute('data-seq'), seq);
  const baseline = await page
    .getByTestId('renderer')
    .evaluate((el) => ({
      geometries: Number(el.dataset.geometries),
      textures: Number(el.dataset.textures),
    }));
  await page.route('**/development-v1/manifest.json', (route) =>
    route.fulfill({ status: 503, body: 'unavailable' }),
  );
  await page.getByTestId('appearance').selectOption(packUrl('development'));
  await expect(page.getByTestId('asset-status')).toHaveAttribute(
    'data-phase',
    'error',
  );
  await expect(page.getByTestId('renderer')).toHaveAttribute(
    'data-pack',
    'jade@1',
  );
  assert.deepEqual(
    await page.getByTestId('board').screenshot(),
    jade,
    'Failed load must retain prior board',
  );
  await page.unroute('**/development-v1/manifest.json');
  let held;
  await page.route('**/development-v1/models.gltf', (route) => {
    held = route;
  });
  await page.getByTestId('appearance').selectOption(packUrl('jade'));
  await packReady(page, 'jade');
  await page.getByTestId('appearance').selectOption(packUrl('development'));
  await expect.poll(() => Boolean(held)).toBe(true);
  await page.getByTestId('appearance').selectOption(packUrl('jade'));
  await packReady(page, 'jade');
  const model = await readFile(
    new URL(
      '../public/assets/packs/development-v1/models.gltf',
      import.meta.url,
    ),
    'utf8',
  );
  await held
    .fulfill({ status: 200, contentType: 'model/gltf+json', body: model })
    .catch(() => {});
  await page.unroute('**/development-v1/models.gltf');
  for (let i = 0; i < 6; i++) {
    const id = i % 2 === 0 ? 'development' : 'jade';
    await page.getByTestId('appearance').selectOption(packUrl(id));
    await packReady(page, id);
  }
  const after = await page
    .getByTestId('renderer')
    .evaluate((el) => ({
      geometries: Number(el.dataset.geometries),
      textures: Number(el.dataset.textures),
    }));
  assert.ok(
    after.geometries <= baseline.geometries &&
      after.textures <= baseline.textures,
    `Owned GPU resources grew: ${JSON.stringify({ baseline, after })}`,
  );
  await page.getByTestId('appearance').selectOption('flat');
  await expect(page.getByTestId('board')).not.toHaveClass(/rendered/);
  await page.getByTestId('demo-step').click();
  await expect(page.getByTestId('board')).toHaveAttribute('data-seq', '1');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${output}/mobile.png`, fullPage: true });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  evidence.push({
    check:
      'glTF replacement, failed swap, cancellation, repeated disposal, responsive DOM',
    baseline,
    after,
    requests,
  });
  await context.close();
  const forced = await demoContext(() => {
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: { requestAdapter: async () => null },
    });
  });
  await packReady(forced.page, 'development');
  await expect(forced.page.getByTestId('renderer')).toHaveAttribute(
    'data-renderer',
    'webgl',
  );
  await forced.page.screenshot({ path: `${output}/webgl.png`, fullPage: true });
  await forced.page
    .locator('.board-visual canvas')
    .evaluate((canvas) =>
      canvas
        .getContext('webgl2')
        ?.getExtension('WEBGL_lose_context')
        ?.loseContext(),
    );
  await expect(forced.page.getByTestId('renderer')).toHaveAttribute(
    'data-renderer',
    'dom',
  );
  await expect(forced.page.getByTestId('board')).not.toHaveClass(/rendered/);
  await forced.page
    .getByRole('button', { name: '立体表示を再試行', exact: true })
    .click();
  await packReady(forced.page, 'development');
  for (let i = 0; i < 2; i++) {
    await forced.page
      .locator('.board-visual canvas')
      .evaluate((canvas) =>
        canvas
          .getContext('webgl2')
          ?.getExtension('WEBGL_lose_context')
          ?.loseContext(),
      );
    await expect(forced.page.getByTestId('renderer')).toHaveAttribute(
      'data-renderer',
      'dom',
    );
    await forced.page
      .getByRole('button', { name: '立体表示を再試行', exact: true })
      .click();
    await packReady(forced.page, 'development');
  }
  assert.equal(
    await forced.page.getByTestId('board').getAttribute('data-seq'),
    '0',
  );
  await forced.context.close();
  const fallback = await demoContext(() => {
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: undefined,
    });
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      if (kind === 'webgl2' || kind === 'webgl' || kind === 'webgpu')
        return null;
      return original.call(this, kind, ...rest);
    };
  });
  await expect(fallback.page.getByTestId('renderer')).toHaveAttribute(
    'data-renderer',
    'dom',
  );
  await expect(fallback.page.getByTestId('board')).not.toHaveClass(/rendered/);
  await fallback.page.getByRole('gridcell').first().focus();
  await fallback.page.keyboard.press('ArrowRight');
  await expect(fallback.page.locator('[data-square="8a"]')).toBeFocused();
  await fallback.page.screenshot({
    path: `${output}/fallback.png`,
    fullPage: true,
  });
  await fallback.context.close();
  const fixture = JSON.parse(
    await readFile(
      new URL('../tests/fixtures/snapshot.json', import.meta.url),
      'utf8',
    ),
  );
  fixture.board = fixture.board
    .filter((piece) => !(piece.file === 5 && piece.rank === 7))
    .map((piece) =>
      piece.file === 7 && piece.rank === 7 ? { ...piece, rank: 4 } : piece,
    );
  fixture.hands = [{ player: 'black', piece: 'pawn', count: 1 }];
  fixture.legal_moves = ['7d7c', '7d7c+', 'P*5e'];
  async function interaction(run) {
    const context = await browser.newContext();
    await context.route('**/api/me', (route) =>
      route.fulfill({
        json: { id: 'alice', display_name: 'Alice', created_at: 1 },
      }),
    );
    await context.route('**/api/matchmaking/me', (route) =>
      route.fulfill({
        json: {
          state: 'playing',
          ticket: {
            ticket_id: 'c3514a9d-42ef-4c9b-a603-79aa0936b508',
            state: 'playing',
            game_id: 'fixture-game',
            side: 'black',
          },
        },
      }),
    );
    const commands = [];
    const sockets = [];
    await context.routeWebSocket('**/ws/games/**', (socket) => {
      sockets.push(socket);
      socket.send(JSON.stringify(fixture));
      socket.onMessage((raw) => commands.push(JSON.parse(String(raw))));
    });
    const page = await context.newPage();
    watch(page);
    await page.goto(origin);
    await expect(page.getByTestId('connection')).toHaveText('接続済み');
    await run(page, commands, sockets);
    await context.close();
  }
  await interaction(async (page, commands) => {
    await page.locator('[data-square="7d"]').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('[data-square="7c"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
    assert.equal(
      await page.evaluate(() =>
        Boolean(
          document.querySelector('dialog')?.contains(document.activeElement),
        ),
      ),
      true,
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.locator('[data-square="7c"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: '成る', exact: true }).click();
    await expect.poll(() => commands[0]?.usi).toBe('7d7c+');
  });
  await interaction(async (page, commands) => {
    await page
      .getByRole('button', { name: '先手 歩 1枚を打つ', exact: true })
      .click();
    await page.locator('[data-square="5e"]').click();
    await expect.poll(() => commands[0]?.usi).toBe('P*5e');
  });
  await interaction(async (page, commands, sockets) => {
    await page.getByTestId('resign').click();
    await page.getByRole('button', { name: '対局に戻る', exact: true }).click();
    assert.equal(commands.length, 0);
    await page.getByTestId('resign').click();
    await page.getByRole('button', { name: '投了する', exact: true }).click();
    await expect.poll(() => commands[0]?.type).toBe('resign');
    sockets.at(-1).close({ code: 1012, reason: 'smoke interruption' });
    await expect(page.getByTestId('connection')).toHaveText('再接続中');
  });
  evidence.push({
    check:
      'keyboard moves, promotion modal focus, drops, resignation confirmation, disconnect labels',
    transport: 'controlled protocol fixture, not real backend evidence',
  });
  assert.deepEqual(errors, []);
  await writeFile(
    `${output}/results.json`,
    JSON.stringify({ ok: true, evidence, errors }, null, 2),
  );
  console.log(`Smoke passed. Evidence: ${output}`);
} finally {
  await browser.close();
}
