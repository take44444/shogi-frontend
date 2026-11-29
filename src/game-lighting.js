import * as THREE from 'three';
import { addPieceEnvironment } from './piece-lighting.js';

export const GAME_LIGHTING = {
  toneMapping: THREE.ACESFilmicToneMapping,
  exposure: 1.05,
  environmentIntensity: 0.24,
  hemisphere: { sky: 0xfff3df, ground: 0x624128, intensity: 0.85 },
  key: { color: 0xffefd6, intensity: 3.4, position: [-7, 12, 6] },
  fill: { color: 0xe8efff, intensity: 0.45, position: [8, 6, -6] },
  shadow: { mapSize: 2048, radius: 3, extent: 12, near: 0.5, far: 40, bias: -0.0004, normalBias: 0.025 },
};

export function setupGameLighting(renderer, scene, roots) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = GAME_LIGHTING.toneMapping;
  renderer.toneMappingExposure = GAME_LIGHTING.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  addPieceEnvironment(renderer, scene);
  scene.environmentIntensity = GAME_LIGHTING.environmentIntensity;
  const { hemisphere, key, fill, shadow } = GAME_LIGHTING;
  scene.add(new THREE.HemisphereLight(hemisphere.sky, hemisphere.ground, hemisphere.intensity));
  const light = new THREE.DirectionalLight(key.color, key.intensity);
  light.position.set(...key.position);
  light.castShadow = true;
  light.shadow.mapSize.set(shadow.mapSize, shadow.mapSize);
  Object.assign(light.shadow.camera, { left: -shadow.extent, right: shadow.extent, top: shadow.extent, bottom: -shadow.extent, near: shadow.near, far: shadow.far });
  light.shadow.radius = shadow.radius;
  light.shadow.bias = shadow.bias;
  light.shadow.normalBias = shadow.normalBias;
  scene.add(light);
  const bounce = new THREE.DirectionalLight(fill.color, fill.intensity);
  bounce.position.set(...fill.position);
  scene.add(bounce);
  for (const root of roots) root.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = !object.name.startsWith('Board_Grid_') && !object.name.startsWith('Floor_');
    object.receiveShadow = true;
  });
}
