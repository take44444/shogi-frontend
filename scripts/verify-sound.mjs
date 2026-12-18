import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }),
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  let page;
  const origin = server.resolvedUrls.local[0];
  const attempts = () => page.evaluate(() => window.voiceAttempts);
  for (const mode of ['blocked', 'muted', 'enabled-before-cue']) {
    await page?.close();
    page = await browser.newPage({ viewport: { width: 640, height: 360 } });
    const sound = page.getByRole('button', { name: 'サウンド' });
    const bubble = page.locator('.menu-greeting-bubble');
    await page.route('**/live2dcubismcore.min.js', route => route.abort());
    await page.route('**/users/*/ratings', route => route.fulfill({ json: {} }));
    await page.route('**/matchmaking/me', route => route.fulfill({ json: { state: 'idle' } }));
    await page.route(url => url.pathname === '/me', route => route.fulfill({ json: { id: 'alice', display_name: '灯里' } }));
    await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
    await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'));
    await page.addInitScript(() => {
      window.voiceAttempts = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this.loop) return play.call(this);
        window.voiceAttempts.push(new URL(this.src).pathname.split('/').pop());
        return Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError'));
      };
    });
    await page.goto(origin);
    await page.getByText('灯里', { exact: true }).waitFor();
    if (mode !== 'blocked') await sound.click();
    await page.clock.fastForward(2999 - await page.evaluate(() => performance.now()));
    assert.equal(await bubble.evaluate(node => node.hidden), true);
    assert.deepEqual(await attempts(), []);
    if (mode === 'enabled-before-cue') await sound.click();
    await page.clock.fastForward(1);
    assert.equal(await bubble.evaluate(node => node.hidden), false);
    const expected = mode === 'muted' ? [] : ['menu-greeting.mp3'];
    assert.deepEqual(await attempts(), expected);
    await bubble.waitFor();
    if (mode === 'muted') await sound.click();
    await page.mouse.click(2, 2);
    await page.keyboard.press('Shift');
    assert.deepEqual(await attempts(), expected);
  }

  await page.evaluate(async () => {
    const { createMatchVoice } = await import('/src/match-voice.js');
    window.voice = createMatchVoice('ticket');
    window.voiceAttempts = [];
    voice.greet();
    window.beginTurn = seq => {
      const now = performance.now();
      voice.watchTurn({
        seq, turn: 'black', serverNow: () => performance.now(),
        clock: { state: 'running', turn_started_at_ms: now, deadline_at_ms: now + 90000 },
      }, 'black');
    };
    beginTurn('1');
  });
  await page.keyboard.press('Shift');
  await page.clock.fastForward(60000);
  await page.mouse.click(2, 2);
  const sound = page.getByRole('button', { name: 'サウンド' });
  await sound.click();
  await sound.evaluate(button => {
    setTimeout(() => button.click(), 59999);
    beginTurn('2');
  });
  await page.clock.fastForward(61000);
  assert.equal(await sound.getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => voice.conclude(true));
  await page.keyboard.press('Shift');
  const [greeting, thinking, result, ...extra] = await attempts();
  assert.equal(greeting, 'match-greeting.mp3');
  assert.match(thinking, /^match-thinking-[12]\.mp3$/);
  assert.equal(result, 'match-win.mp3');
  assert.deepEqual(extra, []);
  console.log('Menu bubble at 3s, muted cues, and blocked menu and match voice timing verified.');
} finally {
  await browser?.close();
  await server.close();
}
