import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { chromium } from 'playwright';
import { createServer } from 'vite';

function warmSpecularDeltas(warm, unlit, diffuseOnly, unlitDiffuse) {
  return warm.map((probe, index) => probe.rgba.slice(0, 3).map((value, channel) =>
    value - unlit[index].rgba[channel] - diffuseOnly[index].rgba[channel] + unlitDiffuse[index].rgba[channel]));
}

const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
  page.setDefaultNavigationTimeout(120000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await fs.mkdir('test-results', { recursive: true });
  await page.goto(server.resolvedUrls.local[0] + 'room.html');
  await page.waitForFunction(() => window.environmentReview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0, await page.locator('#loading').textContent());
  await page.screenshot({ path: 'test-results/environment-wide.png', timeout: 120000 });
  const wide = await page.evaluate(() => window.environmentReview.snapshot());
  assert.equal(wide.view, 'room');
  assert.equal(wide.background, null, 'Room inspection keeps a plain background');
  assert.equal(wide.projection, 'perspective');
  assert.ok(Math.abs(wide.viewport.width / wide.viewport.height - 16 / 9) < .001);
  const { environment } = wide;
  const recipe = environment.recipe;
  const cm = recipe.centimetersToWorld;
  assert.equal(cm, 9.6 / 33);
  assert.equal(recipe.plankCm.width, 12);
  assert.equal(recipe.roomCm.railingHeight, 90);
  const mesh = name => environment.meshes.find(mesh => mesh.name === name);
  const floor = mesh('Terrace_Floor_Planks');
  assert.ok(Math.abs(floor.bounds.max[1] + 25 * cm) < .002, 'Floor must meet the board feet at -25 cm');
  assert.ok(Math.abs((floor.bounds.max[0] - floor.bounds.min[0]) / cm - 288) < .2);
  assert.ok(Math.abs((floor.bounds.max[2] - floor.bounds.min[2]) / cm - 336) < .2);
  assert.equal(environment.meshes.filter(mesh => mesh.name.startsWith('Terrace_Shoji_')).length, 4);
  for (let panel = 1; panel <= 4; panel++) {
    const door = mesh(`Terrace_Shoji_${panel}`);
    assert.ok(door.materials.some(material => material.name === 'Terrace_Shoji_Paper'), 'Shoji must use paper panels');
    assert.ok(!door.materials.some(material => /Gold/.test(material.name)), 'Shoji must have wood lattice without fusuma decoration');
    assert.ok(door.bounds.max[0] < -130 * cm, 'Doors must be on the left wall');
    assert.ok(Math.abs((door.bounds.max[1] - door.bounds.min[1]) / cm - 183) < 2);
  }
  const shojiSurfaces = await page.evaluate(async ({ asset, cm }) => {
    const THREE = await import('/node_modules/.vite/deps/three.js');
    const { GLTFLoader } = await import('/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js');
    const { scene } = await new GLTFLoader().loadAsync(asset);
    scene.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const surfaces = [];
    for (let panel = 0; panel < 4; panel++) {
      const door = scene.getObjectByName(`Terrace_Shoji_${panel + 1}`);
      for (const height of [-17, 58, 148]) for (const offset of [0, 7.5]) {
        ray.set(new THREE.Vector3(-130 * cm, height * cm, (126 - panel * 84 - offset) * cm), new THREE.Vector3(-1, 0, 0));
        const hit = ray.intersectObject(door, true)[0];
        const material = hit && (Array.isArray(hit.object.material) ? hit.object.material[hit.face.materialIndex] : hit.object.material);
        surfaces.push({ panel: panel + 1, height, offset, material: material?.name });
      }
    }
    return surfaces;
  }, { asset: environment.asset, cm });
  for (const surface of shojiSurfaces) assert.equal(surface.material, surface.offset === 0 ? 'Terrace_Dark_Wood' : 'Terrace_Shoji_Paper', 'Shoji must alternate wood lattice and paper across the full panel height: ' + JSON.stringify(surface));
  assert.ok(mesh('Terrace_Railing_Back').bounds.max[2] < -160 * cm);
  assert.ok(mesh('Terrace_Railing_Right').bounds.min[0] > 138 * cm);
  assert.equal(recipe.lanterns.length, 9);
  assert.equal(environment.pointLights.length, 12);
  assert.ok(environment.pointLights.every(light => light.intensity > 0 && !light.castShadow));
  assert.ok(!environment.meshes.some(mesh => /Lantern_(Pedestal|Plinth)_/.test(mesh.name)), 'Lanterns must use the existing railing posts or stand directly on the floor');
  const mounted = recipe.lanterns.filter(lamp => lamp.mount);
  assert.equal(mounted.length, 7);
  const expectedPosts = [[-96, 168], [0, 168], [96, 168], [144, 120], [144, 24], [144, -72], [144, -168]];
  const alongRailing = [];
  for (const [index, source] of mounted.entries()) {
    const [x, y] = expectedPosts[index];
    assert.ok(Math.abs(source.position[0] / cm - x) < .001 && Math.abs(-source.position[2] / cm - y) < .001, 'Mounted lanterns must retain their original railing anchors');
    assert.equal(source.mount.postIndex, 1 + (index < 3 ? index : index - 3) * 2);
    const lamp = mesh(source.name);
    assert.ok(Math.abs((lamp.bounds.min[0] + lamp.bounds.max[0]) / 2 - source.position[0]) < .001);
    assert.ok(Math.abs((lamp.bounds.min[2] + lamp.bounds.max[2]) / 2 - source.position[2]) < .001);
    assert.ok(Math.abs(lamp.bounds.min[1] / cm - 63) < .01, 'Mounted lantern bases must meet the flat post caps');
    alongRailing.push(index < 3 ? x + 144 : 288 + 168 - y);
  }
  for (let i = 1; i < alongRailing.length; i++) assert.ok(Math.abs(alongRailing[i] - alongRailing[i - 1] - 96) < .001, 'Lantern spacing must remain 96 cm around the railing corner');
  assert.ok(Math.abs(alongRailing.at(-1) - (recipe.roomCm.width + recipe.roomCm.depth)) < .001, 'The lantern sequence must continue to the end of the right railing');
  const supportSurfaces = await page.evaluate(async ({ asset, cm, mounted }) => {
    const THREE = await import('/node_modules/.vite/deps/three.js');
    const { GLTFLoader } = await import('/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js');
    const { scene } = await new GLTFLoader().loadAsync(asset);
    scene.updateMatrixWorld(true);
    return mounted.map(lamp => {
      const ray = new THREE.Raycaster(new THREE.Vector3(lamp.position[0], 100 * cm, lamp.position[2]), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(scene.getObjectByName(lamp.mount.railing), true)[0];
      return { name: lamp.name, topCm: hit?.point.y / cm };
    });
  }, { asset: environment.asset, cm, mounted });
  for (const support of supportSurfaces) assert.ok(Math.abs(support.topCm - 63) < .01, 'Actual railing geometry must have a flat cap instead of a finial beneath each lantern: ' + JSON.stringify(support));
  const railingGeometry = await page.evaluate(async ({ asset, cm, expectedPosts }) => {
    const THREE = await import('/node_modules/.vite/deps/three.js');
    const { GLTFLoader } = await import('/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js');
    const { scene } = await new GLTFLoader().loadAsync(asset);
    scene.updateMatrixWorld(true);
    const railings = ['Back', 'Right'].map(side => scene.getObjectByName(`Terrace_Railing_${side}`));
    const ray = new THREE.Raycaster();
    ray.far = 20 * cm;
    const surface = (side, x, y, height) => {
      ray.set(new THREE.Vector3((x - (side === 'Right' ? 10 : 0)) * cm, height * cm, (-y + (side === 'Back' ? 10 : 0)) * cm),
        new THREE.Vector3(side === 'Right' ? 1 : 0, 0, side === 'Back' ? -1 : 0));
      const hit = ray.intersectObjects(railings, true)[0];
      return hit && (Array.isArray(hit.object.material) ? hit.object.material[hit.face.materialIndex] : hit.object.material).name;
    };
    const posts = [];
    for (let index = 0; index <= 6; index++) posts.push({ side: 'Back', position: [-144 + index * 48, 168] });
    for (let index = 1; index <= 7; index++) posts.push({ side: 'Right', position: [144, 168 - index * 48] });
    const postSurfaces = posts.map(({ side, position: [x, y] }) => ({ side, position: [x, y],
      expected: expectedPosts.some(([px, py]) => px === x && py === y), material: surface(side, x, y, -5) ?? null }));
    const panels = [
      { side: 'Back', x: -48, y: 168 }, { side: 'Back', x: 48, y: 168 },
      { side: 'Right', x: 144, y: 72 }, { side: 'Right', x: 144, y: -24 }, { side: 'Right', x: 144, y: -120 },
    ];
    const ornamentSurfaces = panels.flatMap(({ side, x, y }) => [-24, 24].map(offset => ({ side, center: [x, y], offset,
      material: surface(side, x + (side === 'Back' ? offset : 0), y + (side === 'Right' ? offset : 0), 29 + 12 * Math.sin(Math.PI * (.5 + offset / 88))) ?? null })));
    return { postSurfaces, ornamentSurfaces };
  }, { asset: environment.asset, cm, expectedPosts });
  assert.equal(railingGeometry.postSurfaces.filter(post => post.material).length, 7, 'Only the seven lantern anchors may have structural posts');
  for (const post of railingGeometry.postSurfaces) assert.equal(post.material, post.expected ? 'Terrace_Lacquered_Wood' : null,
    'At 20 cm above the floor, actual GLB posts must exist only below mounted lanterns, including no corner or wall-start post: ' + JSON.stringify(post));
  for (const ornament of railingGeometry.ornamentSurfaces) assert.equal(ornament.material, 'Terrace_Aged_Gold',
    'Five full-width ornaments must span the 96 cm spaces between lamp posts: ' + JSON.stringify(ornament));
  await fs.writeFile('test-results/terrace-railing-geometry.json', JSON.stringify(railingGeometry, null, 2) + '\n');
  const entranceLamps = recipe.lanterns.filter(lamp => !lamp.mount);
  assert.equal(entranceLamps.length, 2);
  for (const [index, source] of entranceLamps.entries()) {
    assert.ok(Math.abs(source.position[0] / cm - (index ? 120 : -120)) < .001 && Math.abs(source.position[2] / cm - 144) < .001, 'Floor lanterns must form a balanced pair at the entrance corners');
    const lamp = mesh(source.name);
    assert.ok(Math.abs(lamp.bounds.min[1] - recipe.floorHeight) < .01, 'Entrance lanterns must sit on the real floor');
    assert.ok(lamp.bounds.min[0] > -144 * cm && lamp.bounds.max[0] < 144 * cm && lamp.bounds.max[2] < 168 * cm, 'Lantern bases must remain on the terrace');
    assert.ok(lamp.bounds.max[0] < -96 * cm || lamp.bounds.min[0] > 96 * cm, 'Lanterns must leave the central entrance clear');
  }
  for (const source of recipe.lanterns) assert.ok(Math.hypot(source.position[0], source.position[2]) > 130 * cm, 'Lanterns must leave the board and its nearby floor clear');
  const craftsmanship = await page.evaluate(async ({ asset, cm, mounted }) => {
    const THREE = await import('/node_modules/.vite/deps/three.js');
    const { GLTFLoader } = await import('/node_modules/.vite/deps/three_addons_loaders_GLTFLoader__js.js');
    const { scene } = await new GLTFLoader().loadAsync(asset);
    scene.updateMatrixWorld(true);
    const source = mounted[1];
    const lamp = scene.getObjectByName(source.name);
    const ray = new THREE.Raycaster();
    const roofHeight = (x, z) => {
      ray.set(new THREE.Vector3(source.position[0] + x * cm, 110 * cm, source.position[2] + z * cm), new THREE.Vector3(0, -1, 0));
      return ray.intersectObject(lamp, true)[0]?.point.y / cm - 63;
    };
    const materials = new Set();
    lamp.traverse(object => { if (object.isMesh) for (const material of [object.material].flat()) materials.add(material); });
    const paper = [...materials].find(material => material.name === 'Terrace_Lantern_Washi');
    let paperColorRange = 0;
    if (paper?.map) {
      const canvas = document.createElement('canvas');
      canvas.width = paper.map.image.width; canvas.height = paper.map.image.height;
      const context = canvas.getContext('2d');
      context.drawImage(paper.map.image, 0, 0);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let min = 255, max = 0;
      for (let i = 0; i < pixels.length; i += 4) { min = Math.min(min, pixels[i]); max = Math.max(max, pixels[i]); }
      paperColorRange = max - min;
    }
    return { roofHeights: [roofHeight(3, 0), roofHeight(7, 0), roofHeight(11, 0)], cornerHeight: roofHeight(11, 11),
      paperMaps: !!(paper?.map && paper?.emissiveMap && paper?.roughnessMap), paperColorRange,
      materials: [...materials].map(material => ({ name: material.name, metallic: material.metalness, roughnessMap: !!material.roughnessMap })) };
  }, { asset: environment.asset, cm, mounted });
  const [innerRoof, middleRoof, eaveRoof] = craftsmanship.roofHeights;
  assert.ok(innerRoof > middleRoof && middleRoof > eaveRoof, 'A lantern roof must slope outward');
  assert.ok(Math.abs(middleRoof - (innerRoof + eaveRoof) / 2) > .25, 'Actual exported roof must have curved slopes instead of flat hip planes or stacked blocks');
  assert.ok(craftsmanship.cornerHeight > eaveRoof + .35, 'Roof corners must rise above the middle of the eave');
  assert.ok(craftsmanship.paperMaps && craftsmanship.paperColorRange > 15, 'Washi grain must survive GLB export in base color, emission and roughness maps');
  assert.ok(craftsmanship.materials.some(material => material.name === 'Terrace_Aged_Gold' && material.metallic > .7 && material.roughnessMap), 'Gold must retain its metal and roughness textures');
  await fs.writeFile('test-results/terrace-craftsmanship.json', JSON.stringify(craftsmanship, null, 2) + '\n');
  assert.ok(floor.materials.some(material => material.textured && material.clearcoat > .25 && material.clearcoat < .3));
  assert.equal(recipe.floorMaterial.roughness, .38);
  assert.ok(environment.roughnessTextureEvidence.every(texture => texture.mean > .35 && texture.mean < .41), 'Actual loaded roughness texture must retain the satin .38 surface');
  assert.equal(wide.rendering.clearAlpha, 1);
  assert.equal(await page.locator('.environment-art, img').count(), 0);
  const stationary = await page.evaluate(() => window.environmentReview.snapshot());
  assert.deepEqual(stationary.camera, wide.camera);
  assert.deepEqual(stationary.fitCorners, wide.fitCorners);
  const warm = await page.evaluate(() => window.environmentReview.sampleFloor());
  const unlit = await page.evaluate(() => { window.environmentReview.setWarmLightsEnabled(false); return window.environmentReview.sampleFloor(); });
  assert.equal(warm.length, unlit.length);
  const changes = warm.map((probe, index) => ({ world: probe.world, delta: probe.rgba.slice(0, 3).map((value, channel) => value - unlit[index].rgba[channel]) }));
  const warmFloor = changes.filter(probe => probe.delta[0] > 4 && probe.delta[0] > probe.delta[2]);
  await page.screenshot({ path: 'test-results/environment-lights-off.png', timeout: 120000 });
  const diffuseOnly = await page.evaluate(() => { window.environmentReview.setWarmLightsEnabled(true); window.environmentReview.setFloorSpecularEnabled(false); return window.environmentReview.sampleFloor(); });
  const specularFloor = warm.filter((probe, index) => probe.rgba[0] - diffuseOnly[index].rgba[0] > 3);
  await page.screenshot({ path: 'test-results/environment-specular-off.png', timeout: 120000 });
  const unlitDiffuse = await page.evaluate(() => { window.environmentReview.setWarmLightsEnabled(false); return window.environmentReview.sampleFloor(); });
  await page.screenshot({ path: 'test-results/environment-lights-and-specular-off.png', timeout: 120000 });
  const control = await page.evaluate(() => window.environmentReview.sampleFloor());
  const maximumControlDelta = Math.max(...control.flatMap((probe, index) => probe.rgba.slice(0, 3).map((value, channel) => Math.abs(value - unlitDiffuse[index].rgba[channel]))));
  const interactions = warmSpecularDeltas(warm, unlit, diffuseOnly, unlitDiffuse);
  const warmSpecular = interactions.filter(([red, , blue]) => red > 2 && red > blue);
  const observations = { maximumControlDelta, maximumWarmSpecularDelta: Math.max(...interactions.map(([red]) => red)), floorProbes: warm.length, warmFloorProbes: warmFloor.length, specularFloorProbes: specularFloor.length, warmSpecularProbes: warmSpecular.length, maximumWarmDelta: Math.max(...changes.map(probe => probe.delta[0])), maximumSpecularDelta: Math.max(...warm.map((probe, index) => probe.rgba[0] - diffuseOnly[index].rgba[0])) };
  await fs.writeFile('test-results/environment-observations.json', JSON.stringify(observations, null, 2) + '\n');
  console.log(JSON.stringify(observations));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => window.matchPreview || document.querySelector('[role="alert"]'), undefined, { timeout: 120000 });
  await page.waitForFunction(() => document.querySelector('[role="alert"]') || window.matchPreview?.intro.snapshot().status === 'complete', undefined, { timeout: 60000 });
  assert.equal(await page.locator('[role="alert"]').count(), 0);
  const close = await page.evaluate(() => window.matchPreview.snapshot());
  assert.ok(Math.abs((close.boardBounds.max[0] - close.boardBounds.min[0]) / cm - 33) < .01, 'Actual loaded board width must establish the physical room scale');
  assert.equal(close.projection, 'perspective');
  assert.ok(Math.abs(close.elevation - 67) < 1e-6);
  assert.ok(close.framedMeshes.every(mesh => mesh.name.startsWith('Board_') || mesh.name.startsWith('Stand_')));
  assert.equal(close.environment.asset, '/models/environment/terrace.glb');
  await page.screenshot({ path: 'test-results/environment-close.png', timeout: 120000 });
  for (const source of recipe.lanterns) {
    const { intersectsCameraFrustum } = close.environment.meshes.find(mesh => mesh.name === source.name);
    assert.equal(intersectsCameraFrustum, false, 'Perimeter lanterns must remain outside the fixed gameplay view');
  }
  const reflectedFloor = await page.evaluate(() => window.matchPreview.sampleFloor());
  const closeWarm = await page.evaluate(() => { window.matchPreview.setFloorReflectionEnabled(false); return window.matchPreview.sampleFloor(); });
  const [eyeX, eyeY, eyeZ] = close.camera.position;
  const shojiBounds = close.environment.meshes.filter(mesh => mesh.name.startsWith('Terrace_Shoji_')).map(mesh => mesh.bounds);
  const shojiReflectionDeltas = reflectedFloor.flatMap(({ world: [x, y, z], rgba }, index) => {
    if (x >= -11.5 || z >= -5) return [];
    const hitsShoji = shojiBounds.some(({ min, max }) => {
      const step = (max[0] - x) / (x - eyeX);
      const height = y + (eyeY - y) * step;
      const depth = z + (z - eyeZ) * step;
      return step > 0 && height >= min[1] && height <= max[1] && depth >= min[2] && depth <= max[2];
    });
    return hitsShoji ? [rgba[1] - closeWarm[index].rgba[1]] : [];
  });
  const shojiReflectionPeak = Math.max(0, ...shojiReflectionDeltas);
  const closeUnlit = await page.evaluate(() => { window.matchPreview.setWarmLightsEnabled(false); return window.matchPreview.sampleFloor(); });
  const closeWarmFloor = closeWarm.filter((probe, index) => { const red = probe.rgba[0] - closeUnlit[index].rgba[0]; const blue = probe.rgba[2] - closeUnlit[index].rgba[2]; return red > 3 && red > blue; });
  const closeUnlitDiffuse = await page.evaluate(() => { window.matchPreview.setFloorSpecularEnabled(false); return window.matchPreview.sampleFloor(); });
  const closeDiffuseOnly = await page.evaluate(() => { window.matchPreview.setWarmLightsEnabled(true); return window.matchPreview.sampleFloor(); });
  const closeInteractions = warmSpecularDeltas(closeWarm, closeUnlit, closeDiffuseOnly, closeUnlitDiffuse);
  const closeWarmSpecular = closeWarm.map(({ world }, index) => ({ world, delta: closeInteractions[index] }))
    .filter(({ delta: [red, , blue] }) => red > 2 && red > blue);
  const leftWarmSpecular = closeWarmSpecular.filter(({ world: [x, , z] }) => x < -9 && z > -1 && z < 4);
  const rightWarmSpecular = closeWarmSpecular.filter(({ world: [x, , z] }) => x > 10 && z > -7 && z < -3);
  const closeWarmSpecularPeaks = [leftWarmSpecular, rightWarmSpecular].map(probes => Math.max(0, ...probes.map(({ delta: [red] }) => red)));
  const result = { ok: true, asset: environment.asset, roomCm: recipe.roomCm, plankCm: recipe.plankCm, floorBounds: floor.bounds, meshGroups: environment.meshes.length, lanterns: recipe.lanterns.length, actualWarmFloorPixels: warmFloor.length, actualSpecularFloorPixels: specularFloor.length, warmSpecularInteractionPixels: warmSpecular.length, floorProbes: warm.length, closeWarmFloorPixels: closeWarmFloor.length, closeWarmSpecularInteractionPixels: closeWarmSpecular.length, maximumWarmDelta: Math.max(...changes.map(probe => probe.delta[0])), views: ['stationary perspective room', 'fixed 67 degree perspective match'], browserErrors: errors };
  assert.deepEqual(errors, []);
  await fs.writeFile('test-results/environment-observations.json', JSON.stringify({ ...observations, closeWarmFloorProbes: closeWarmFloor.length, closeWarmSpecularProbes: closeWarmSpecular.length, closeWarmSpecularPeaks, shojiReflectionPeak }, null, 2) + '\n');
  assert.ok(maximumControlDelta <= 1, 'Static light-off control must not produce a false floor signal');
  assert.ok(warmFloor.length / warm.length >= .03 && observations.maximumWarmDelta > 10, 'Real warm point lights must visibly change at least 3% of sampled floor');
  assert.ok(specularFloor.length / warm.length >= .01 && observations.maximumSpecularDelta > 10, 'Polished floor must show a clear rendered specular reflection');
  assert.ok(warmSpecular.length > 0 && observations.maximumWarmSpecularDelta > 5, 'Warm point lights must contribute a clear visible floor specular highlight');
  assert.ok(closeWarmFloor.length > 2, 'Warm room lights must remain visible on the close gameplay floor');
  assert.ok(closeWarmSpecularPeaks.every(peak => peak > 20), 'Warm room lights must produce visible specular highlights on both sides of the close gameplay floor');
  assert.ok(shojiReflectionPeak > 12, 'Shoji paper must brighten the reflected floor at the upper left, away from the spotlight lanterns');
  await fs.writeFile('test-results/environment-verification.json', JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await server.close();
}
