import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const expectedAO = { radius: 0.32, thickness: 0.55, distanceExponent: 2, distanceFallOff: 1, scale: 1, samples: 16, screenSpaceRadius: false, blendIntensity: 0.65, denoiseRadius: 8, denoiseSamples: 32 };
const expectedDisks = [
  { center: [-6, 10, 4], diameter: 6, power: 1800, color: [1, 0.72, 0.40] },
  { center: [4, 10, 2], diameter: 7, power: 280, color: [1, 0.82, 0.61] },
];
const diagnosticModule = '/lighting-verification.js';
const server = await createServer({
  mode: 'verification',
  server: { host: '127.0.0.1', port: 0 },
  logLevel: 'error',
  plugins: [{
    name: 'lighting-verification',
    resolveId(id) { if (id === diagnosticModule) return id; },
    load(id) {
      if (id === diagnosticModule) return `export * as THREE from 'three'; export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; export { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'; export { createGameRendering } from '/src/game-rendering.js';`;
    },
  }],
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0] + '/lighting-verification.js');
  const evidence = await page.evaluate(async () => {
    const { THREE, GLTFLoader, GTAOPass, createGameRendering } = await import('/lighting-verification.js');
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
    const camera = new THREE.PerspectiveCamera(30, 640 / 426, 0.1, 50);
    const elevation = THREE.MathUtils.degToRad(67);
    const distance = 2.4 / Math.tan(THREE.MathUtils.degToRad(15));
    camera.position.set(0, distance * Math.sin(elevation), distance * Math.cos(elevation));
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const boardBounds = new THREE.Box3().setFromObject(board);
    const rendering = createGameRendering(renderer, scene, camera, [board, piece], { boardBounds, supportY: boardBounds.min.y });
    rendering.setSize(640, 426);
    let gtao;
    const renderAO = GTAOPass.prototype.render;
    GTAOPass.prototype.render = function (...args) { gtao = this; return renderAO.apply(this, args); };
    const meshes = [];
    piece.traverse(object => { if (object.isMesh) meshes.push(object); });
    const gl = renderer.getContext();
    const pixels = options => {
      rendering.render(options);
      const buffer = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, buffer);
      return buffer;
    };
    function difference(dark, light, exclude) {
      let count = 0, sumX = 0, sumY = 0, maxDarkening = 0, energy = 0;
      for (let i = 0; i < dark.length; i += 4) {
        const x = i / 4 % canvas.width, y = Math.floor(i / 4 / canvas.width);
        if (exclude && x >= exclude[0] && x <= exclude[2] && y >= exclude[1] && y <= exclude[3]) continue;
        const darkening = (light[i] + light[i + 1] + light[i + 2] - dark[i] - dark[i + 1] - dark[i + 2]) / 3;
        maxDarkening = Math.max(maxDarkening, darkening);
        if (darkening < 2) continue;
        count++; sumX += x; sumY += y; energy += darkening;
      }
      return { pixels: count, centroid: count ? [sumX / count, sumY / count] : null, maxDarkening, energy };
    }
    const poses = [];
    for (const [name, x, lift, flipped] of [['resting', -1.4, 0, false], ['lifted', -1.4, 1, false], ['moved', 1.4, 0, false], ['flipped', 1.4, 0, true]]) {
      piece.position.set(x, 0, 0);
      piece.rotation.x = flipped ? Math.PI : 0;
      piece.updateMatrixWorld(true);
      piece.position.y += 0.025 + lift - new THREE.Box3().setFromObject(piece).min.y;
      const imagePixels = pixels();
      const box = new THREE.Box3().setFromObject(piece), corners = [];
      for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z).project(camera));
      const exclude = [Math.min(...corners.map(v => (v.x + 1) * canvas.width / 2)), Math.min(...corners.map(v => (v.y + 1) * canvas.height / 2)), Math.max(...corners.map(v => (v.x + 1) * canvas.width / 2)), Math.max(...corners.map(v => (v.y + 1) * canvas.height / 2))];
      gtao.enabled = false;
      const withoutAO = pixels();
      const ao = difference(imagePixels, withoutAO, exclude);
      for (const mesh of meshes) { mesh.material.colorWrite = false; mesh.material.depthWrite = false; }
      const shadowPixels = pixels();
      meshes.forEach(mesh => { mesh.castShadow = false; });
      const unshadowed = pixels();
      const shadow = difference(shadowPixels, unshadowed);
      for (const mesh of meshes) { mesh.castShadow = true; mesh.material.colorWrite = true; mesh.material.depthWrite = true; }
      gtao.enabled = true;
      poses.push({ name, ao, shadow });
    }
    const start = pixels({ stableView: true });
    const flightBounds = new THREE.Box3().setFromObject(piece);
    piece.position.x -= 1;
    piece.position.y += 0.55;
    flightBounds.expandByObject(piece);
    function clipped() {
      const [, , width, height] = gl.getParameter(gl.SCISSOR_BOX);
      const viewport = gl.getParameter(gl.VIEWPORT);
      return gl.isEnabled(gl.SCISSOR_TEST) && (width < viewport[2] || height < viewport[3]);
    }
    const flight = { colorClipped: false, shadowClipped: false };
    board.onBeforeRender = () => { flight.colorClipped ||= clipped(); };
    board.onBeforeShadow = () => { flight.shadowClipped ||= clipped(); };
    const moving = pixels({ stableView: true, flightBounds });
    delete board.onBeforeRender;
    delete board.onBeforeShadow;
    const sharp = pixels();
    flight.changed = difference(start, moving).pixels;
    flight.matchesFullFrame = moving.every((channel, index) => channel === sharp[index]);
    const pipeline = rendering.snapshot();
    const focused = pixels({ depthOfField: { focusDistance: distance, strength: 1 } });
    const defocused = pixels({ depthOfField: { focusDistance: distance + 30, strength: 1 } });
    const depthOfField = {
      focused: difference(focused, sharp).energy,
      defocused: difference(defocused, sharp).energy,
      restored: pixels().every((channel, index) => channel === sharp[index]),
    };
    const actualAO = Object.fromEntries(['radius', 'thickness', 'distanceExponent', 'distanceFallOff', 'scale'].map(key => [key, gtao.gtaoMaterial.uniforms[key].value]));
    Object.assign(actualAO, { samples: gtao.gtaoMaterial.defines.SAMPLES, screenSpaceRadius: Boolean(gtao.gtaoMaterial.defines.SCREEN_SPACE_RADIUS), blendIntensity: gtao.blendIntensity, denoiseRadius: gtao.pdMaterial.uniforms.radius.value, denoiseSamples: gtao.pdSamples });
    const lights = [];
    scene.traverse(object => { if (object.isLight) lights.push({ type: object.type, intensity: object.intensity, position: object.position.toArray(), target: object.target.position.toArray(), color: object.color.toArray(), shadows: object.castShadow, mapSize: object.shadow.mapSize.toArray(), bias: object.shadow.bias, normalBias: object.shadow.normalBias, near: object.shadow.camera.near, focus: object.shadow.focus }); });
    const bakedMaps = meshes.some(mesh => mesh.material.aoMap || mesh.material.lightMap);
    rendering.setSize(320, 213, 2);
    const resized = rendering.snapshot().outputSize;
    const disposal = { gtaoMaterial: false, blendMaterial: false };
    for (const key of Object.keys(disposal)) gtao[key].addEventListener('dispose', () => { disposal[key] = true; });
    rendering.dispose();
    renderer.dispose();
    GTAOPass.prototype.render = renderAO;
    return { poses, pipeline, flight, depthOfField, actualAO, lights, bakedMaps, resized, disposal, agx: renderer.toneMapping === THREE.AgXToneMapping, exposure: renderer.toneMappingExposure, environmentIntensity: scene.environmentIntensity };
  });
  const { poses, pipeline } = evidence;
  assert.ok(evidence.flight.colorClipped && evidence.flight.shadowClipped, 'A short move must limit both color and shadow draws');
  assert.ok(evidence.flight.changed > 100, 'The lifted pawn must visibly move');
  assert.ok(evidence.flight.matchesFullFrame, 'The moving pawn and its shadows must match a full redraw');
  assert.deepEqual(evidence.actualAO, expectedAO, 'Actual shader settings must match the adopted pipeline');
  assert.deepEqual(pipeline.passes, ['RenderPass', 'GTAOPass', 'OutputPass']);
  assert.ok(pipeline.perspectiveAO && pipeline.halfFloat);
  assert.equal(pipeline.samples, 4);
  assert.deepEqual(evidence.resized, [640, 426], 'Composer and G-buffer must follow device pixel ratio');
  assert.equal(evidence.lights.length, 14);
  assert.equal(evidence.lights.filter(light => light.shadows).length, 7);
  assert.ok(evidence.lights.every(light => light.type === 'SpotLight' && light.mapSize.every(size => size === 2048) && light.near === 0.5 && light.focus === 0.8 && light.bias === -0.0003 && light.normalBias === 0.008));
  for (const [diskIndex, disk] of expectedDisks.entries()) {
    const samples = evidence.lights.slice(diskIndex * 7, diskIndex * 7 + 7);
    assert.deepEqual(samples[0].position, disk.center);
    assert.ok(Math.abs(samples.reduce((sum, light) => sum + light.intensity, 0) - disk.power / Math.PI) < 1e-10);
    for (const [index, light] of samples.entries()) {
      assert.deepEqual(light.color, disk.color);
      const offset = light.position.map((value, axis) => value - disk.center[axis]);
      const radius = Math.hypot(...offset);
      assert.ok(Math.abs(radius - (index ? disk.diameter / 2 * Math.sqrt(2 / 3) : 0)) < 1e-12);
      assert.ok(Math.abs(offset.reduce((sum, value, axis) => sum + value * disk.center[axis], 0)) < 1e-12);
    }
  }
  assert.ok(evidence.agx);
  assert.equal(evidence.exposure, 1);
  assert.equal(evidence.environmentIntensity, 1);
  assert.deepEqual(evidence.disposal, { gtaoMaterial: true, blendMaterial: true });
  assert.equal(evidence.bakedMaps, false);
  assert.ok(evidence.depthOfField.defocused > 1000, 'Out-of-focus geometry visibly blurs');
  assert.ok(evidence.depthOfField.focused < evidence.depthOfField.defocused * 0.4, 'The board retains more detail near the focal plane');
  assert.equal(evidence.depthOfField.restored, true, 'The match renders sharply once the depth-of-field pass is disabled');
  assert.deepEqual(pipeline.world.expectedLinear, [0.82, 0.63, 0.45].map(value => value * 0.34));
  assert.deepEqual(pipeline.world.inputSize, [512, 256]);
  for (const face of pipeline.world.diffuseFaceRadiance) face.forEach((value, channel) => assert.ok(Math.abs(value - pipeline.world.expectedLinear[channel]) < 0.002, 'PMREM diffuse radiance must preserve the constant world'));
  for (const pose of poses) {
    assert.ok(pose.shadow.pixels > 100, `${pose.name}: real geometry must cast a live shadow`);
    assert.ok(pose.shadow.maxDarkening > 15, `${pose.name}: visible shadow contrast`);
  }
  for (const pose of [poses[0], poses[2], poses[3]]) assert.ok(pose.ao.pixels > 10, `${pose.name}: GTAO must darken board contact outside the piece silhouette`);
  assert.ok(poses[1].ao.energy < poses[0].ao.energy * 0.25, 'Contact AO must release when the piece lifts');
  assert.ok(poses[2].shadow.centroid[0] - poses[0].shadow.centroid[0] > 180, 'Shadow must follow the moved piece');
  assert.ok(poses[2].ao.centroid[0] - poses[0].ao.centroid[0] > 180, 'Contact AO must follow the moved piece');
  assert.ok(Math.abs(poses[3].shadow.centroid[0] - poses[2].shadow.centroid[0]) < 40, 'Flipped shadow stays at the current position');
  assert.deepEqual(errors, []);
  const result = { ok: true, ...evidence, browserErrors: errors };
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
