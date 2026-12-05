import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const html = `<!doctype html>
<html>
<style>
  html, body { margin: 0; background: #1d151b; }
  canvas { display: block; width: 100vw; height: 100vh; }
</style>
<body><script type="module">
import * as THREE from '/node_modules/.vite/deps/three.js';
import { GLTFLoader } from '/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js';
import { createGameRendering } from '/src/game-rendering.js';
import { createTerraceEnvironment } from '/src/terrace-environment.js';

const recipe = await fetch('/models/environment/terrace.json').then(response => response.json());
const environment = createTerraceEnvironment(await new GLTFLoader().loadAsync(recipe.asset));
const scene = new THREE.Scene();
scene.background = new THREE.Color('#1d151b');
scene.add(environment.root);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, .1, 300);
const renderer = new THREE.WebGLRenderer({ antialias: true });
document.body.append(renderer.domElement);
const rendering = createGameRendering(renderer, scene, camera, [], { theme: 'terrace' });
rendering.setSize(innerWidth, innerHeight, 1);
const views = {
  lantern: { position: [13, 31, -27], target: [0, 24, -48.872727] },
  railing: { position: [31, 24, -9], target: [14, 7, -48.872727] },
};
window.detailCapture = {
  view(name) {
    const view = views[name];
    camera.position.fromArray(view.position);
    camera.lookAt(...view.target);
    camera.updateProjectionMatrix();
    rendering.render();
    return { view: name, camera: view, rendering: rendering.snapshot(), asset: recipe.asset };
  },
};
window.detailCapture.view('lantern');
</script></body></html>`;

const server = await createServer({
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'error',
  optimizeDeps: { include: ['three', 'three/addons/loaders/GLTFLoader.js'] },
  plugins: [{
    name: 'terrace-detail-capture',
    configureServer(server) {
      server.middlewares.use('/terrace-details.html', (_request, response) => {
        response.setHeader('Content-Type', 'text/html');
        response.end(html);
      });
    },
  }],
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + 'terrace-details.html');
  if (errors.length) throw new Error(errors.join('\n'));
  await Promise.race([
    page.waitForFunction(() => window.detailCapture, undefined, { timeout: 120000 }),
    new Promise((_resolve, reject) => page.once('pageerror', reject)),
  ]);
  await fs.mkdir('test-results', { recursive: true });
  const evidence = [];
  for (const name of ['lantern', 'railing']) {
    evidence.push(await page.evaluate(name => window.detailCapture.view(name), name));
    await page.screenshot({ path: `test-results/terrace-${name}-detail.png`, timeout: 120000 });
  }
  assert.deepEqual(errors, []);
  await fs.writeFile('test-results/terrace-detail-capture.json', JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, images: ['terrace-lantern-detail.png', 'terrace-railing-detail.png'], browserErrors: errors }));
} finally {
  await browser?.close();
  await server.close();
}
