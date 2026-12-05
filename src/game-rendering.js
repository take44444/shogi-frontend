import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const NEUTRAL_DISKS = [
  { center: [-6, 10, 4], diameter: 6, power: 1900, color: [1, 0.973, 0.94], shadows: true },
  { center: [4, 10, 2], diameter: 7, power: 350, color: [0.88, 0.91, 1], shadows: false },
];
export const RENDERING_PROFILES = {
  neutral: {
    world: [0.65, 0.67, 0.70].map(value => value * 0.34),
    disks: NEUTRAL_DISKS,
    transparent: false,
  },
  'sakura-terrace': {
    world: [0.76, 0.64, 0.60].map(value => value * 0.34),
    disks: [
      { center: [-6, 10, 4], diameter: 6, power: 1900, color: [1, 0.78, 0.54], shadows: true },
      { center: [4, 10, 2], diameter: 7, power: 350, color: [0.80, 0.86, 1], shadows: false },
    ],
    transparent: true,
  },
};
const AO = { radius: 0.32, thickness: 0.55, distanceExponent: 2, distanceFallOff: 1, scale: 1, samples: 16, screenSpaceRadius: false, blendIntensity: 0.65, denoiseRadius: 8, denoiseSamples: 32 };

export function createGameRendering(renderer, scene, camera, roots, { theme = 'neutral' } = {}) {
  const profile = RENDERING_PROFILES[theme];
  if (!profile) throw new Error(`Unknown rendering theme: ${theme}`);
  const worldColor = profile.world;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const data = new Float32Array(512 * 256 * 4);
  for (let pixel = 0; pixel < 512 * 256; pixel++) data.set([...worldColor, 1], pixel * 4);
  const world = new THREE.DataTexture(data, 512, 256, THREE.RGBAFormat, THREE.FloatType);
  world.mapping = THREE.EquirectangularReflectionMapping;
  world.colorSpace = THREE.LinearSRGBColorSpace;
  world.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environment = pmrem.fromEquirectangular(world);
  pmrem.dispose();
  world.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 1;

  const cubeSize = environment.height / 4;
  const diffuseFaceRadiance = Array.from({ length: 6 }, (_, face) => {
    const pixel = new Uint16Array(4);
    renderer.readRenderTargetPixels(environment, 6 * 48 + face % 3 * 16 + 8, 4 * (cubeSize - 16) + (face > 2 ? 16 : 0) + 8, 1, 1, pixel);
    return Array.from(pixel.slice(0, 3), THREE.DataUtils.fromHalfFloat);
  });
  const worldValidation = { inputSize: [512, 256], cubeUVSize: [environment.width, environment.height], expectedLinear: worldColor, diffuseFaceRadiance };

  const lights = new THREE.Group();
  for (const disk of profile.disks) {
    const center = new THREE.Vector3(...disk.center);
    const direction = center.clone().negate().normalize();
    const u = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
    const v = direction.clone().cross(u).normalize();
    for (let sample = 0; sample < 7; sample++) {
      const weight = sample === 0 ? 0.25 : 0.125;
      const light = new THREE.SpotLight(new THREE.Color().setRGB(...disk.color), disk.power * (1 / Math.PI) * weight, 0, Math.PI / 2 - 0.001, 0, 2);
      light.position.copy(center);
      if (sample) {
        const angle = (sample - 1) * Math.PI / 3;
        const radius = disk.diameter / 2 * Math.sqrt(2 / 3);
        light.position.addScaledVector(u, radius * Math.cos(angle)).addScaledVector(v, radius * Math.sin(angle));
      }
      light.target.position.copy(light.position).add(direction);
      light.castShadow = disk.shadows;
      light.shadow.mapSize.set(2048, 2048);
      light.shadow.camera.near = 0.5;
      light.shadow.camera.far = 50;
      light.shadow.focus = 0.8;
      light.shadow.bias = -0.0003;
      light.shadow.normalBias = 0.008;
      light.shadow.radius = 1;
      lights.add(light, light.target);
    }
  }
  scene.add(lights);
  for (const root of roots) root.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = !object.name.startsWith('Board_Grid_') && !object.name.startsWith('Floor_');
    object.receiveShadow = true;
  });

  if (profile.transparent) renderer.setClearAlpha(0);
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GTAOPass(scene, camera, 1, 1, undefined, AO, { radius: AO.denoiseRadius, samples: AO.denoiseSamples });
  gtao.blendIntensity = AO.blendIntensity;
  composer.addPass(gtao);
  composer.addPass(new OutputPass());

  return {
    render() {
      scene.updateMatrixWorld(true);
      renderer.shadowMap.needsUpdate = true;
      composer.render();
    },
    setSize(width, height, pixelRatio = 1) {
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
    },
    snapshot() {
      return {
        theme,
        transparent: profile.transparent,
        clearAlpha: renderer.getClearAlpha(),
        passes: composer.passes.map(pass => pass instanceof GTAOPass ? 'GTAOPass' : pass instanceof RenderPass ? 'RenderPass' : pass instanceof OutputPass ? 'OutputPass' : 'Unknown'),
        outputSize: [gtao.width, gtao.height],
        samples: target.samples,
        halfFloat: target.texture.type === THREE.HalfFloatType,
        orthographicAO: gtao.gtaoMaterial.defines.PERSPECTIVE_CAMERA === 0,
        ao: { ...AO },
        world: worldValidation,
      };
    },
    dispose() {
      lights.removeFromParent();
      lights.children.forEach(light => { if (light.isLight) light.dispose(); });
      scene.environment = null;
      environment.dispose();
      composer.passes.forEach(pass => pass.dispose());
      gtao.gtaoMaterial.dispose();
      gtao.blendMaterial.dispose();
      gtao.depthTexture.dispose();
      composer.dispose();
    },
  };
}
