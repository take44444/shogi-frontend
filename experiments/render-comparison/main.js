import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { setupGameLighting, GAME_LIGHTING } from '/src/game-lighting.js';
import { shareCommonPieceMaterials } from '/src/piece-materials.js';
import { initialPlacements, promotionPairs, CELL_DEPTH } from '/src/placements.js';

const VARIANTS = {
  current: { label: 'A · 現行照明', lighting: 'current', ao: false },
  aligned: { label: 'B · Blender参照照明', lighting: 'aligned', ao: false },
  'aligned-ao': { label: 'C · 同じ照明＋実時間GTAO', lighting: 'aligned', ao: true },
};
const NATIVE = {
  worldLinear: [0.65, 0.67, 0.70].map(value => value * 0.34),
  key: { center: [-6, 10, 4], diameter: 6, power: 1900, colorLinear: [1, 0.973, 0.94] },
  fill: { center: [4, 10, 2], diameter: 7, power: 350, colorLinear: [0.88, 0.91, 1] },
  powerToIntensity: 1 / Math.PI,
  approximation: 'Each native disk is sampled by one center (weight 1/4) and six ring (weight 1/8) spot proxies. Ring radius is diskRadius*sqrt(2/3), matching the uniform disk second moment. All key samples have live 2048px PCF shadows. Fill samples have no shadows. Sum intensity=power/pi is a fixed radiometric-inspired convention, not a calibrated Cycles unit conversion. Seven samples leave discrete penumbra/highlight lobes. Within each cone these point proxies omit the disk emission cosine and finite-source specular integration. Raster omits indirect bounce and offscreen AO. No extra area or directional light is added.',
};
const AO = { radius: 0.32, thickness: 0.55, distanceExponent: 2, distanceFallOff: 1, scale: 1, samples: 16, screenSpaceRadius: false, blendIntensity: 0.65, denoiseRadius: 8, denoiseSamples: 32 };
const canvas = document.querySelector('canvas');
const status = document.querySelector('#status');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setClearColor(0x392c22);
const scene = new THREE.Scene();
const orthoWidth = 22.1675243378;
const camera = new THREE.OrthographicCamera(-orthoWidth / 2, orthoWidth / 2, orthoWidth * 9 / 32, -orthoWidth * 9 / 32, 0.1, 200);
camera.position.set(0, 19.5490875244, 10.1332845688);
camera.rotation.set(0.436332195997 - Math.PI / 2, 0, 0);
camera.updateMatrixWorld(true);
let variant = 'current';
let aoBypass = false;
let aoOnly = false;
let pose = { moved: false, flipped: false };
let pawn;
let pawnHome;
let currentEnvironment;
let alignedEnvironment;
let worldValidation;
const currentLights = new THREE.Group();
const alignedLights = new THREE.Group();
const pieces = new THREE.Group();
const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, target);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, 1, 1, undefined, AO, { radius: AO.denoiseRadius, samples: AO.denoiseSamples });
gtao.blendIntensity = AO.blendIntensity;
composer.addPass(gtao);
composer.addPass(new OutputPass());

function render() {
  scene.updateMatrixWorld(true);
  composer.render();
}

function setVariant(next) {
  if (!VARIANTS[next]) throw new Error(`Unknown variant ${next}`);
  variant = next;
  const aligned = VARIANTS[next].lighting === 'aligned';
  currentLights.visible = !aligned;
  alignedLights.visible = aligned;
  scene.environment = aligned ? alignedEnvironment : currentEnvironment;
  scene.environmentIntensity = aligned ? 1 : GAME_LIGHTING.environmentIntensity;
  renderer.toneMapping = aligned ? THREE.AgXToneMapping : GAME_LIGHTING.toneMapping;
  renderer.toneMappingExposure = aligned ? 1 : GAME_LIGHTING.exposure;
  gtao.enabled = VARIANTS[next].ao && !aoBypass;
  gtao.output = aoOnly ? GTAOPass.OUTPUT.Denoise : GTAOPass.OUTPUT.Default;
  document.querySelectorAll('[data-variant]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.variant === next)));
  status.textContent = VARIANTS[next].label + (aoBypass && VARIANTS[next].ao ? ' · AO無効' : '');
  render();
}

function addDiskProxies(recipe, shadows) {
  const center = new THREE.Vector3(...recipe.center);
  const direction = center.clone().negate().normalize();
  const u = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
  const v = direction.clone().cross(u).normalize();
  for (let sample = 0; sample < 7; sample++) {
    const weight = sample === 0 ? 0.25 : 0.125;
    const light = new THREE.SpotLight(new THREE.Color().setRGB(...recipe.colorLinear), recipe.power * NATIVE.powerToIntensity * weight, 0, Math.PI / 2 - 0.001, 0, 2);
    light.position.copy(center);
    if (sample) {
      const angle = (sample - 1) * Math.PI / 3;
      const radius = recipe.diameter / 2 * Math.sqrt(2 / 3);
      light.position.addScaledVector(u, radius * Math.cos(angle)).addScaledVector(v, radius * Math.sin(angle));
    }
    light.target.position.copy(light.position).add(direction);
    light.castShadow = shadows;
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.camera.near = 0.5;
    light.shadow.camera.far = 50;
    light.shadow.focus = 0.8;
    light.shadow.bias = -0.0003;
    light.shadow.normalBias = 0.008;
    light.shadow.radius = 1;
    alignedLights.add(light, light.target);
  }
}

function setPose(next) {
  pose = { ...pose, ...next };
  pawn.position.copy(pawnHome);
  if (pose.moved) { pawn.position.x += 1.6; pawn.position.z -= 1.2; }
  pawn.rotation.x = pose.flipped ? Math.PI : 0;
  pawn.updateMatrixWorld(true);
  pawn.position.y += 0.025 - new THREE.Box3().setFromObject(pawn).min.y;
  render();
}

function snapshot() {
  scene.updateMatrixWorld(true);
  return {
    variant, aoBypass, pose: { ...pose },
    camera: { projection: 'orthographic', position: camera.position.toArray(), rotation: camera.rotation.toArray().slice(0, 3), frustum: [camera.left, camera.right, camera.top, camera.bottom], near: camera.near, far: camera.far },
    worldValidation,
    shadowCoverage: VARIANTS[variant].lighting === 'aligned' ? (() => {
      const floorY = new THREE.Box3().setFromObject(scene.getObjectByName('Floor_Plank_Blockout_00')).max.y;
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -floorY);
      const ray = new THREE.Raycaster();
      const corners = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) {
        ray.setFromCamera(new THREE.Vector2(x, y), camera);
        corners.push(ray.ray.intersectPlane(plane, new THREE.Vector3()));
      }
      const maps = alignedLights.children.filter(light => light.isLight && light.castShadow).map(light => {
        const projected = corners.map(point => point.clone().project(light.shadow.camera));
        return { maxAbsXY: Math.max(...projected.flatMap(point => [Math.abs(point.x), Math.abs(point.y)])), minZ: Math.min(...projected.map(point => point.z)), maxZ: Math.max(...projected.map(point => point.z)), fov: light.shadow.camera.fov };
      });
      return { floorY, visibleFloorCorners: corners.map(point => point.toArray()), maps };
    })() : null,
    pawnBounds: (() => { const box = new THREE.Box3().setFromObject(pawn); const points = []; for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) points.push(new THREE.Vector3(x, y, z).project(camera)); return { minX: (Math.min(...points.map(p => p.x)) + 1) * canvas.width / 2, maxX: (Math.max(...points.map(p => p.x)) + 1) * canvas.width / 2, minY: (1 - Math.max(...points.map(p => p.y))) * canvas.height / 2, maxY: (1 - Math.min(...points.map(p => p.y))) * canvas.height / 2 }; })(),
    viewport: { width: canvas.width, height: canvas.height, pixelRatio: 1 },
    placements: pieces.children.map(piece => ({ id: piece.userData.id, position: piece.position.toArray(), rotation: piece.rotation.toArray().slice(0, 3).map(value => value || 0) })),
    lighting: VARIANTS[variant].lighting === 'current' ? GAME_LIGHTING : { ...NATIVE, environmentInputSize: [512, 256], proxies: alignedLights.children.filter(object => object.isLight).map(light => ({ position: light.position.toArray(), target: light.target.position.toArray(), intensity: light.intensity, colorLinear: light.color.toArray(), castShadow: light.castShadow, shadowMapSize: light.shadow.mapSize.toArray(), bias: light.shadow.bias, radius: light.shadow.radius, shadowCamera: { near: light.shadow.camera.near, far: light.shadow.camera.far, fov: light.shadow.camera.fov }, normalBias: light.shadow.normalBias, angle: light.angle, shadowFocus: light.shadow.focus })) },
    ao: { ...AO, enabled: gtao.enabled, perspectiveDefine: gtao.gtaoMaterial.defines.PERSPECTIVE_CAMERA },
    pipeline: 'One shared scene, camera, geometry and materials. RenderPass > optional GTAOPass > OutputPass. Linear half-float RGBA, MSAA4. OutputPass alone applies tone mapping and sRGB transfer.',
    materialCount: new Set(pieces.children.flatMap(root => { const materials = []; root.traverse(object => { if (object.isMesh) materials.push(object.material.uuid); }); return materials; })).size,
  };
}

async function initialize() {
  const loader = new GLTFLoader();
  const manifest = await fetch('/models/pieces/ichiji/manifest.json').then(response => response.json());
  const [blockout, templates] = await Promise.all([
    loader.loadAsync('/models/blockout/shogi-blockout.glb'),
    Promise.all(manifest.pieces.map(async piece => [piece.id, (await loader.loadAsync(`/models/pieces/ichiji/${piece.exportFile}`)).scene])),
  ]);
  const placeholders = [];
  blockout.scene.traverse(object => { if (object.name.startsWith('Piece_Blockout_')) placeholders.push(object); });
  placeholders.forEach(object => object.removeFromParent());
  shareCommonPieceMaterials(templates.map(([, root]) => root));
  setupGameLighting(renderer, scene, [blockout.scene, ...templates.map(([, root]) => root)]);
  currentEnvironment = scene.environment;
  [...scene.children].filter(object => object.isLight).forEach(light => currentLights.add(light));
  const data = new Float32Array(512 * 256 * 4);
  for (let pixel = 0; pixel < 512 * 256; pixel++) data.set([...NATIVE.worldLinear, 1], pixel * 4);
  const world = new THREE.DataTexture(data, 512, 256, THREE.RGBAFormat, THREE.FloatType);
  world.mapping = THREE.EquirectangularReflectionMapping;
  world.colorSpace = THREE.LinearSRGBColorSpace;
  world.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const alignedEnvironmentTarget = pmrem.fromEquirectangular(world);
  alignedEnvironment = alignedEnvironmentTarget.texture;
  const cubeSize = alignedEnvironmentTarget.height / 4;
  const diffuseFaceRadiance = Array.from({ length: 6 }, (_, face) => {
    const pixel = new Uint16Array(4);
    const x = 6 * 48 + face % 3 * 16 + 8;
    const y = 4 * (cubeSize - 16) + (face > 2 ? 16 : 0) + 8;
    renderer.readRenderTargetPixels(alignedEnvironmentTarget, x, y, 1, 1, pixel);
    return Array.from(pixel.slice(0, 3), THREE.DataUtils.fromHalfFloat);
  });
  worldValidation = { inputSize: [512, 256], cubeUVSize: [alignedEnvironmentTarget.width, alignedEnvironmentTarget.height], expectedLinear: NATIVE.worldLinear, diffuseFaceRadiance };
  pmrem.dispose();
  world.dispose();
  addDiskProxies(NATIVE.key, true);
  addDiskProxies(NATIVE.fill, false);
  const cache = new Map(templates);
  for (const placement of initialPlacements()) {
    const piece = cache.get(placement.id).clone(true);
    piece.position.set(placement.col - 4, 0.025, (placement.row - 4) * CELL_DEPTH);
    piece.rotation.y = placement.side === 'gote' ? Math.PI : 0;
    piece.userData.id = placement.id;
    pieces.add(piece);
    if (placement.id === 'Pawn' && placement.side === 'sente' && placement.col === 4) pawn = piece;
  }
  promotionPairs.forEach(([, id], index) => {
    const piece = cache.get(id).clone(true);
    piece.position.set(index - 2.5, 0.025, 0);
    piece.userData.id = id;
    pieces.add(piece);
  });
  pawnHome = pawn.position.clone();
  scene.add(blockout.scene, pieces, currentLights, alignedLights);
  const resize = () => {
    const width = Math.floor(Math.min(1600, window.innerWidth));
    const height = Math.floor(width * 9 / 16);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    setVariant(variant);
  };
  window.addEventListener('resize', resize);
  document.querySelectorAll('[data-variant]').forEach(button => button.addEventListener('click', () => setVariant(button.dataset.variant)));
  document.querySelector('#move').addEventListener('click', () => setPose({ moved: !pose.moved }));
  document.querySelector('#flip').addEventListener('click', () => setPose({ flipped: !pose.flipped }));
  document.querySelector('#reset').addEventListener('click', () => setPose({ moved: false, flipped: false }));
  document.querySelector('#bypass').addEventListener('change', event => { aoBypass = event.target.checked; setVariant(variant); });
  resize();
}

const ready = initialize().catch(error => { status.textContent = error.message; throw error; });
window.renderComparison = {
  ready, setVariant, setPose, resetPose: () => setPose({ moved: false, flipped: false }), snapshot,
  setAOBypass(value) { aoBypass = value; document.querySelector('#bypass').checked = value; setVariant(variant); },
  setAOOnly(value) { aoOnly = value; setVariant(variant); },
  pixels() { const gl = renderer.getContext(); const values = new Uint8Array(canvas.width * canvas.height * 4); gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, values); return values; },
};
