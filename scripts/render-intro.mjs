import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const directory = await mkdtemp(join(tmpdir(), 'shogi-intro-'));
const server = await createServer({ mode: 'verification', server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=gl', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  await page.route('**/capture.html', route => route.fulfill({
    contentType: 'text/html',
    body: '<body style="margin:0"><div style="height:100vh"><canvas></canvas></div></body>',
  }));
  await page.goto(server.resolvedUrls.local[0] + 'capture.html');
  const duration = await page.evaluate(async () => {
    const { createGameScene } = await import('/src/game-scene.js');
    const canvas = document.querySelector('canvas');
    const { intro } = await createGameScene(canvas);
    const gl = canvas.getContext('webgl2');
    window.capture = async progress => {
      intro.seek(progress);
      await new Promise(requestAnimationFrame);
      if (gl.getError() || gl.isContextLost()) throw new Error('導入の描画に失敗しました');
      return canvas.toDataURL().split(',')[1];
    };
    return intro.snapshot().duration;
  });

  const frames = Math.round(duration * 60 / 1000);
  for (let i = 0; i < frames; i++) {
    const data = await page.evaluate(t => window.capture(t), i / (frames - 1));
    await writeFile(join(directory, i + '.png'), Buffer.from(data, 'base64'));
    if (i % 30 === 0) console.log(`導入を描画中 ${i + 1}/${frames}`);
  }

  const movie = join(directory, 'match-intro.mp4');
  execFileSync('ffmpeg', [
    '-framerate', `${frames * 1000}/${duration}`, '-i', join(directory, '%d.png'),
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709',
    '-color_trc', 'bt709', '-movflags', '+faststart', movie,
  ], { stdio: 'inherit' });
  await copyFile(movie, 'public/match-intro.mp4');
} finally {
  await browser?.close();
  await server.close();
  await rm(directory, { recursive: true, force: true });
}
