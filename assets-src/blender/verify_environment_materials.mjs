import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  await page.addScriptTag({ type: 'importmap', content: JSON.stringify({ imports: { three: '/node_modules/three/build/three.module.js' } }) });
  const evidence = await page.evaluate(async () => {
    const { GLTFLoader } = await import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js');
    const gltf = await new GLTFLoader().loadAsync('/models/blockout/shogi-blockout.glb');
    const names = ['Shogi_Warm_Wood', 'Shogi_Dark_Wood'];
    const meshes = [];
    gltf.scene.traverse(object => { if (object.isMesh) meshes.push(object); });
    if (meshes.some(mesh => mesh.name.startsWith('Piece_Blockout_') || mesh.name.startsWith('Floor_'))) throw Error('Authoring meshes included in runtime asset');
    return names.map(name => {
      const objects = meshes.filter(mesh => mesh.material.name === name);
      const material = objects[0].material;
      const textures = [material.map, material.roughnessMap, material.normalMap];
      return {
        name,
        meshes: objects.length,
        uv: objects.every(mesh => mesh.geometry.attributes.uv?.count === mesh.geometry.attributes.position.count),
        metallic: material.metalness,
        ao: Boolean(material.aoMap),
        maps: textures.map(texture => ({
          width: texture?.image?.width,
          height: texture?.image?.height,
          colorSpace: texture?.colorSpace,
        })),
        embedded: gltf.parser.json.images.every(image => image.bufferView !== undefined && !image.uri),
      };
    });
  });
  for (const [index, item] of evidence.entries()) {
    assert.equal(item.meshes, [5, 26][index], `${item.name} assignments`);
    assert.ok(item.uv, `${item.name} has UVs on every vertex`);
    assert.equal(item.metallic, 0);
    assert.equal(item.ao, false);
    assert.ok(item.embedded, 'All maps are embedded');
    for (const [mapIndex, map] of item.maps.entries()) {
      assert.equal(map.width, 512);
      assert.equal(map.height, 1024);
      assert.equal(map.colorSpace, mapIndex === 0 ? 'srgb' : '');
    }
  }
  console.log('PASS: browser Three.js decoded all six embedded PBR maps; color is sRGB, roughness/normal are non-color; 31 wood meshes have UVs, zero metallic and no baked AO.');
} finally {
  await browser?.close();
  await server.close();
}
