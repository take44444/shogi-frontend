import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { PerspectiveCamera, Vector3 } from 'three';
import pose from './fixtures/match-camera.json' with { type: 'json' };
import { CELL_DEPTH } from '../src/placements.js';

const origin = process.argv[2];
assert.ok(origin, '検証用ログインと対局画面を配信するオリジンを指定してください');

async function clickSquare(page, square, side) {
  const viewport = await page.locator('canvas').boundingBox();
  const camera = new PerspectiveCamera(pose.fov, viewport.width / viewport.height, 0.1, 2000);
  camera.position.fromArray(pose.position);
  camera.quaternion.fromArray(pose.quaternion);
  camera.updateMatrixWorld();
  const orientation = side === 'black' ? 1 : -1;
  const point = new Vector3((5 - Number(square[0])) * orientation, 0.12,
    (square.charCodeAt(1) - 'e'.charCodeAt(0)) * CELL_DEPTH * orientation).project(camera);
  await page.locator('canvas').click({ position: {
    x: (point.x + 1) * viewport.width / 2,
    y: (1 - point.y) * viewport.height / 2,
  } });
}

const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const errors = [];
  const names = ['Alice', 'Bob'];
  const clients = await Promise.all(names.map(async (name, index) => {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(60000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(new URL('/auth/google/start', origin).href);
    const profileResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/me'
      && response.request().method() === 'GET' && response.ok());
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForURL(new URL('/', origin).href);
    const profile = await (await profileResponse).json();
    if (profile.display_name === null) {
      const dialog = page.getByRole('dialog', { name: 'ニックネームを設定' });
      await dialog.getByRole('textbox', { name: 'ニックネーム' }).fill(name);
      await dialog.getByRole('button', { name: '保存して続ける' }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    names[index] = profile.display_name ?? name;
    await page.locator('[data-player-name]').filter({ hasText: names[index] }).waitFor();
    return page;
  }));
  await Promise.all(clients.map(page => page.getByRole('button', { name: 'ランクマッチ', exact: true }).click()));
  const sides = await Promise.all(clients.map(async (page, index) => {
    await page.waitForURL('**/match.html?ticket_id=*');
    await page.locator('.versus').waitFor({ state: 'attached' });
    assert.deepEqual(await page.locator('.versus-name').allTextContents(), [names[index], names[1 - index]]);
    const labels = await page.locator('.versus-side').allTextContents();
    await page.locator('#resign:enabled').waitFor().catch(async error => {
      throw new Error(await page.locator('main').innerText(), { cause: error });
    });
    const side = await page.evaluate(async () => (await (await fetch('/matchmaking/me')).json()).ticket.side);
    assert.deepEqual(labels, side === 'black' ? ['先手', '後手'] : ['後手', '先手']);
    assert.equal(await page.locator('.versus').count(), 0);
    return side;
  }));
  assert.deepEqual([...sides].sort(), ['black', 'white']);
  const black = clients[sides.indexOf('black')];
  const white = clients[sides.indexOf('white')];
  async function move(page, side, from, to, promote = false) {
    await clickSquare(page, from, side);
    await clickSquare(page, to, side);
    if (promote) await page.getByRole('button', { name: '成る', exact: true }).click();
    const next = side === 'black' ? 'gote' : 'sente';
    await Promise.all(clients.map(client => client.locator(`[data-side="${next}"][data-active=true]`).waitFor()));
  }
  await move(black, 'black', '7g', '7f');
  await move(white, 'white', '3c', '3d');
  await move(black, 'black', '8h', '2b', true);
  await white.reload();
  await white.waitForFunction(() => !document.querySelector('#resign').disabled);
  await move(white, 'white', '3a', '2b');
  await black.getByRole('button', { name: '角行1枚' }).click();
  await clickSquare(black, '5e', 'black');
  await Promise.all(clients.map(page => page.waitForFunction(() =>
    document.querySelector('[data-side=gote]').dataset.active === 'true')));
  await white.locator('#resign').click();
  await white.getByRole('button', { name: '投了する' }).click();
  await black.getByText(/あなたの勝ち/).first().waitFor();
  await white.getByText(/あなたの負け/).first().waitFor();
  assert.deepEqual(errors, []);
  console.log('ランクマッチで両者が自動準備完了。先後の着手、取りと成り、持ち駒打ち、再接続、投了の結果を両画面で確認しました。');
} finally {
  await browser.close();
}
