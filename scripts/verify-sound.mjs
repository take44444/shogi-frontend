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
        window.voiceAttempts.push([new URL(this.src).pathname.split('/').pop(), this.volume]);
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
    const expected = mode === 'muted' ? [] : [['menu-greeting.mp3', .5]];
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
  assert.deepEqual(greeting, ['match-greeting.mp3', .5]);
  assert.match(thinking[0], /^match-thinking-[12]\.mp3$/);
  assert.equal(thinking[1], .5);
  assert.deepEqual(result, ['match-win.mp3', .5]);
  assert.deepEqual(extra, []);

  await page.evaluate(async () => {
    const { createMatchClock } = await import('/src/match-clock.js');
    const html = await fetch('/match.html').then(response => response.text());
    const stage = new DOMParser().parseFromString(html, 'text/html').querySelector('.match-stage');
    const clock = createMatchClock(stage);
    window.clockStage = stage;
    window.serverTime = 0;
    window.voiceAttempts = [];
    window.setClockSnapshot = ({ seq, turn, mainMs, state = 'running' }) => {
      clock.setSnapshot({
        seq, turn, serverNow: () => window.serverTime,
        time_control: { initial_main_ms: 12000, byoyomi_ms: 12000 },
        clock: {
          state, turn_started_at_ms: 0, deadline_at_ms: mainMs + 12000,
          main_remaining_ms: turn === 'black' ? [mainMs, 0] : [0, mainMs],
          byoyomi_remaining_ms: [5000, 5000],
        },
      });
    };
    setClockSnapshot({ seq: '1', turn: 'black', mainMs: 12000 });
  });
  const checkClock = async (at, side, display, cues) => {
    await page.evaluate(time => { window.serverTime = time; }, at);
    await page.clock.runFor(32);
    assert.equal(await page.evaluate(currentSide =>
      window.clockStage.querySelector(`[data-side=${currentSide}] [data-time]`).textContent, side), display);
    assert.deepEqual(await attempts(), Array(cues).fill(['count.mp3', 1]), `${side} at ${display}`);
  };
  await checkClock(2000, 'sente', '00:10', 0);
  await checkClock(13000, 'sente', '00:11', 0);
  for (let second = 10; second >= 1; second--) {
    await checkClock(24000 - second * 1000, 'sente', `00:${String(second).padStart(2, '0')}`, 11 - second);
  }
  await checkClock(24000, 'sente', '00:00', 10);
  const whiteTurn = { seq: '2', turn: 'white', mainMs: 0 };
  await page.evaluate(current => {
    window.serverTime = 2000;
    window.setClockSnapshot(current);
  }, whiteTurn);
  await checkClock(2000, 'gote', '00:10', 11);
  await checkClock(5000, 'gote', '00:07', 12);
  await page.evaluate(current => {
    window.serverTime = 4000;
    window.setClockSnapshot(current);
  }, whiteTurn);
  await checkClock(4000, 'gote', '00:08', 12);
  await checkClock(5000, 'gote', '00:07', 12);
  await sound.click();
  await checkClock(6000, 'gote', '00:06', 12);
  await sound.click();
  await checkClock(6000, 'gote', '00:06', 12);
  await checkClock(7000, 'gote', '00:05', 13);
  await page.evaluate(current => window.setClockSnapshot(current), { ...whiteTurn, seq: '3', state: 'stopped' });
  await checkClock(8000, 'gote', '00:05', 13);

  const levels = await page.evaluate(async () => {
    const { createRankedBoard } = await import('/src/ranked-board.js');
    const context = new OfflineAudioContext(1, 16000, 48000);
    Object.defineProperty(context, 'state', { value: 'running' });
    const clip = context.createBuffer(1, 16000, context.sampleRate);
    clip.getChannelData(0).fill(.25, 0, 960).fill(.5, 960);
    const decoded = Promise.withResolvers();
    let loading = false;
    window.AudioContext = class {
      constructor() {
        loading = true;
        context.decodeAudioData = async () => {
          decoded.resolve();
          return clip;
        };
        return context;
      }
    };
    window.Audio = class extends EventTarget {
      async play() {
        this.source = new AudioBufferSourceNode(context, { buffer: clip });
        this.source.connect(context.destination);
        this.source.start();
      }
      pause() { this.source.stop(); }
    };
    const board = createRankedBoard(document.createElement('main'), () => {}, () => {}, () => {});
    board.setPosition({ board: [], hands: [], legal_moves: ['9g9f', '8g8f'], turn: 'black' }, 'black', true);
    board.setReady(true);
    if (loading) await decoded.promise;
    const first = context.suspend(0);
    const retrigger = context.suspend(.128);
    const mute = context.suspend(.256);
    const rendering = context.startRendering();
    await first;
    board.hoverSquare({ row: 6, col: 0 });
    await context.resume();
    await retrigger;
    board.hoverSquare({ row: 6, col: 1 });
    await context.resume();
    await mute;
    document.querySelector('.sound-toggle').click();
    await context.resume();
    const samples = (await rendering).getChannelData(0);
    return [127, 128, 135, 147, 160, 260].map(ms => samples[ms * 48]);
  });
  const [before, start, fading, after, sustained, muted] = levels;
  assert.equal(before, .5);
  assert.equal(start, .75, 'the next hover must start immediately without cutting off the previous one');
  assert.ok(fading > .25 && fading < .75, 'the previous hover must fade out');
  assert.deepEqual([after, sustained, muted], [.25, .5, 0]);
  console.log('Menu bubble, voice timing, server-clock byoyomi cues, and rapid hover playback verified.');
} finally {
  await browser?.close();
  await server.close();
}
