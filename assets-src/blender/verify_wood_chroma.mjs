import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const reference = JSON.parse(await fs.readFile(new URL('./wood-chroma-reference.json', import.meta.url)));
const manifest = JSON.parse(await fs.readFile('public/models/pieces/ichiji/manifest.json'));
const assets = ['/models/blockout/shogi-blockout.glb', '/models/environment/terrace.glb',
  ...manifest.pieces.map(piece => '/models/pieces/ichiji/' + piece.exportFile)];
const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0] + 'assets-src/blender/wood-chroma-reference.json');
  await page.addScriptTag({ type: 'importmap', content: JSON.stringify({ imports: { three: '/node_modules/three/build/three.module.js' } }) });
  const actual = await page.evaluate(async assets => {
    const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader(), materials = {};
    const pixels = new Map();
    async function texture(map) {
      if (!map) return null;
      if (!pixels.has(map.image)) {
        const canvas = document.createElement('canvas');
        canvas.width = map.image.width; canvas.height = map.image.height;
        const context = canvas.getContext('2d');
        context.drawImage(map.image, 0, 0);
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map(value => value.toString(16).padStart(2, '0')).join('');
        pixels.set(map.image, { width: canvas.width, height: canvas.height, rgbaSha256: hash });
      }
      return pixels.get(map.image);
    }
    for (const asset of assets) {
      const gltf = await loader.loadAsync(asset), found = new Set();
      gltf.scene.traverse(object => { if (object.isMesh) for (const material of Array.isArray(object.material) ? object.material : [object.material]) found.add(material); });
      for (const material of found) {
        const properties = {};
        for (const key of ['roughness', 'metalness', 'envMapIntensity', 'specularIntensity', 'clearcoat', 'clearcoatRoughness']) if (material[key] !== undefined) properties[key] = material[key];
        const item = { properties, color: material.color?.toArray(), normalScale: material.normalScale?.toArray(),
          colorMap: await texture(material.map), roughnessMap: await texture(material.roughnessMap), normalMap: await texture(material.normalMap) };
        if (materials[material.name] && JSON.stringify(materials[material.name]) !== JSON.stringify(item)) throw Error('Inconsistent shared material ' + material.name);
        materials[material.name] = item;
      }
    }
    return materials;
  }, assets);
  function verify(materials) {
    for (const [name, expected] of Object.entries(reference.materials)) assert.deepEqual(materials[name], expected, name + ' differs from selected prototype');
  }
  verify(actual);
  for (const [name, role] of [['Shogi_Warm_Wood', 'colorMap'], ['Carved_Pawn', 'colorMap'], ['Honey_Wood', 'normalMap'], ['Honey_Wood', 'roughnessMap']]) {
    const corrupted = structuredClone(actual);
    corrupted[name][role].rgbaSha256 = 'changed';
    assert.throws(() => verify(corrupted), { code: 'ERR_ASSERTION' }, name + ' negative control');
  }
  const missing = structuredClone(actual); delete missing.Carved_Tokin;
  assert.throws(() => verify(missing), { code: 'ERR_ASSERTION' }, 'Missing material negative control');
  await fs.mkdir('test-results', { recursive: true });
  await fs.writeFile('test-results/wood-chroma.json', JSON.stringify({ ok: true, source: reference.source, materials: actual, negativeControls: 5 }, null, 2) + '\n');
  console.log('PASS: 29 browser-decoded materials match selected STRONG prototype; all basecolor, roughness, normal pixels and PBR properties match; 5 negative controls rejected.');
} finally {
  await browser?.close();
  await server.close();
}
