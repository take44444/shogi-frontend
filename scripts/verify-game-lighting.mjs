import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const diagnosticModule = '/lighting-verification.js';
const server = await createServer({
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'error',
  plugins: [{
    name: 'lighting-verification',
    resolveId(id) { if (id === diagnosticModule) return id; },
    load(id) {
      if (id === diagnosticModule) return `export * as THREE from 'three'; export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; export { setupGameLighting } from '/src/game-lighting.js';`;
    },
  }],
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  const evidence = await page.evaluate(async () => {
    const { THREE, GLTFLoader, setupGameLighting } = await import('/lighting-verification.js');
    const loader = new GLTFLoader();
    const [blockout, asset] = await Promise.all([
      loader.loadAsync('/models/blockout/shogi-blockout.glb'),
      loader.loadAsync('/models/pieces/ichiji/Pawn.glb'),
    ]);
    const scene = new THREE.Scene();
    const board = blockout.scene.getObjectByName('Board_Blockout');
    const piece = asset.scene;
    scene.add(board, piece);
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(960, 640);
    setupGameLighting(renderer, scene, [board, piece]);
    const camera = new THREE.OrthographicCamera(-3.6, 3.6, 2.4, -2.4, 0.1, 50);
    const elevation = THREE.MathUtils.degToRad(65);
    camera.position.set(0, 15 * Math.sin(elevation), 15 * Math.cos(elevation));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const meshes = [];
    piece.traverse(object => { if (object.isMesh) meshes.push(object); });
    const gl = renderer.getContext();
    const pixels = () => {
      renderer.render(scene, camera);
      const buffer = new Uint8Array(960 * 640 * 4);
      gl.readPixels(0, 0, 960, 640, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
      return buffer;
    };
    const poses = [];
    for (const [name, x, flipped] of [['resting', -1.4, false], ['moved', 1.4, false], ['flipped', 1.4, true]]) {
      piece.position.set(x, 0, 0);
      piece.rotation.x = flipped ? Math.PI : 0;
      piece.updateMatrixWorld(true);
      piece.position.y += 0.025 - new THREE.Box3().setFromObject(piece).min.y;
      pixels();
      const image = canvas.toDataURL('image/png');
      for (const mesh of meshes) {
        mesh.material.colorWrite = false;
        mesh.material.depthWrite = false;
      }
      const shadow = pixels();
      const shadowImage = canvas.toDataURL('image/png');
      meshes.forEach(mesh => { mesh.castShadow = false; });
      const unshadowed = pixels();
      let count = 0;
      let sumX = 0;
      let sumY = 0;
      let maxDarkening = 0;
      for (let i = 0; i < shadow.length; i += 4) {
        const darkening = (unshadowed[i] + unshadowed[i + 1] + unshadowed[i + 2] - shadow[i] - shadow[i + 1] - shadow[i + 2]) / 3;
        maxDarkening = Math.max(maxDarkening, darkening);
        if (darkening < 8) continue;
        count++;
        sumX += i / 4 % 960;
        sumY += Math.floor(i / 4 / 960);
      }
      poses.push({ name, shadowPixels: count, centroid: [sumX / count, sumY / count], maxDarkening, image, shadowImage });
      for (const mesh of meshes) {
        mesh.castShadow = true;
        mesh.material.colorWrite = true;
        mesh.material.depthWrite = true;
      }
    }
    renderer.dispose();
    return poses;
  });
  await fs.mkdir('test-results', { recursive: true });
  for (const pose of evidence) {
    await fs.writeFile(`test-results/shadow-${pose.name}.png`, Buffer.from(pose.image.split(',')[1], 'base64'));
    await fs.writeFile(`test-results/shadow-only-${pose.name}.png`, Buffer.from(pose.shadowImage.split(',')[1], 'base64'));
    delete pose.image;
    delete pose.shadowImage;
    assert.ok(pose.shadowPixels > 150, `${pose.name}: real piece must darken the board`);
    assert.ok(pose.maxDarkening > 15, `${pose.name}: visible shadow contrast`);
  }
  assert.ok(evidence[1].centroid[0] - evidence[0].centroid[0] > 300, 'Shadow must follow the moved piece');
  assert.ok(Math.abs(evidence[2].centroid[0] - evidence[1].centroid[0]) < 40, 'Flipped piece shadow must remain at its current position');
  assert.deepEqual(errors, []);
  await fs.writeFile('test-results/game-lighting-verification.json', JSON.stringify({ ok: true, poses: evidence, browserErrors: errors }, null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, poses: evidence, browserErrors: errors }));
} finally {
  await browser?.close();
  await server.close();
}
