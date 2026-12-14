import * as THREE from 'three';
import recipe from '../assets-src/blender/terrace/terrace.json';
import { createFloorReflection, REFLECTION_FIXTURE_LAYER } from './floor-reflection.js';

const AMBER_FLOOR_FINISH = { tint: [1.13, 1.88, 1.78], roughnessScale: 0.87, clearcoat: 0.42, clearcoatRoughness: 0.26 };
const TERRACE_SPOTLIGHTS = [
  { position: [-17.5, 9, -3.7], aim: [-10.7, 1.2], color: [1, 0.26, 0.11], intensity: 103.4, fixture: { rotation: -0.34, scale: 0.53 } },
  { position: [19.3, 9, -13.7], aim: [11.8, -4.9], color: [1, 0.32, 0.15], intensity: 128.8, fixture: { rotation: 0.42, scale: 0.52 } },
];
const FIXTURE_PAPER_BRIGHTNESS = 2.6;

function createSpotlightFixtures(root, lights) {
  const lantern = recipe.lanterns.find(({ name }) => name === 'Terrace_Floor_Lantern_1');
  const template = root.getObjectByName(lantern.name);
  template.updateWorldMatrix(true, false);
  const centered = template.matrixWorld.clone().premultiply(new THREE.Matrix4().makeTranslation(...lantern.position.map(value => -value)));
  return TERRACE_SPOTLIGHTS.map((source, index) => {
    const color = new THREE.Color().setRGB(...source.color);
    const light = new THREE.SpotLight(color, source.intensity, 0, 0.145, 0.75);
    light.position.fromArray(source.position);
    light.target.position.set(source.aim[0], recipe.floorHeight, source.aim[1]);
    lights.add(light, light.target);

    const fixture = new THREE.Group();
    fixture.name = `Terrace_Spotlight_Lantern_${index + 1}`;
    fixture.rotation.y = source.fixture.rotation;
    fixture.scale.setScalar(source.fixture.scale);
    light.add(fixture);
    const body = template.clone(true);
    body.name = `${fixture.name}_Body`;
    body.matrix.copy(centered);
    body.matrixAutoUpdate = false;
    fixture.add(body);

    const paper = [];
    const materials = new Map();
    const paint = original => {
      if (!materials.has(original)) {
        const isPaper = original.name.includes('Washi');
        const material = new THREE.MeshBasicMaterial({
          map: isPaper ? original.emissiveMap ?? original.map : original.map,
          color: isPaper ? color.clone().multiplyScalar(FIXTURE_PAPER_BRIGHTNESS) : new THREE.Color().setRGB(0.20, 0.11, 0.045),
          side: original.side,
        });
        materials.set(original, material);
        if (isPaper) paper.push(material);
      }
      return materials.get(original);
    };
    body.traverse(object => {
      if (!object.isMesh) return;
      object.material = Array.isArray(object.material) ? object.material.map(paint) : paint(object.material);
      object.layers.set(REFLECTION_FIXTURE_LAYER);
      object.castShadow = false;
      object.receiveShadow = false;
    });
    return { light, intensity: source.intensity, paper };
  });
}

export function createTerraceEnvironment(asset, { amberFinish = false } = {}) {
  const root = asset.scene;
  root.name = 'Terrace_Environment';
  const floorMeshes = [];
  root.traverse(object => {
    if (!object.isMesh) return;
    object.receiveShadow = true;
    object.castShadow = !object.name.startsWith('Terrace_Floor_');
    if (object.name === 'Terrace_Floor_Planks') floorMeshes.push(object);
  });
  const floorMaterials = [...new Set(floorMeshes.flatMap(mesh => Array.isArray(mesh.material) ? mesh.material : [mesh.material]))];
  for (const material of floorMaterials) {
    if (amberFinish) {
      material.color.setRGB(...AMBER_FLOOR_FINISH.tint);
      material.roughness *= AMBER_FLOOR_FINISH.roughnessScale;
      material.clearcoat = AMBER_FLOOR_FINISH.clearcoat;
      material.clearcoatRoughness = AMBER_FLOOR_FINISH.clearcoatRoughness;
    } else {
      material.color.setRGB(0.24, 0.22, 0.85);
    }
  }
  const roughnessTextureEvidence = floorMaterials.map(material => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const context = canvas.getContext('2d');
    context.drawImage(material.roughnessMap.image, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    const values = Array.from({ length: 256 }, (_, index) => pixels[index * 4 + 1] / 255 * material.roughness);
    return { material: material.name, mean: values.reduce((a, b) => a + b, 0) / values.length, min: Math.min(...values), max: Math.max(...values) };
  });
  const floorSpecular = floorMaterials.map(material => ({ material, clearcoat: material.clearcoat, specularIntensity: material.specularIntensity }));
  const floorReflection = amberFinish ? createFloorReflection(floorMeshes, floorMaterials) : null;
  const lights = new THREE.Group();
  lights.name = 'Terrace_Warm_Lights';
  const pointLights = [...recipe.lanterns, ...recipe.doorLights].map(source => {
    const light = new THREE.PointLight(source.color, source.intensity, source.distance, source.decay);
    light.position.fromArray(source.position);
    return light;
  });
  lights.add(...pointLights);
  const spotlightFixtures = amberFinish ? createSpotlightFixtures(root, lights) : [];
  root.add(lights);
  const pointLightIntensities = pointLights.map(light => light.intensity);
  return {
    root,
    floorMeshes,
    floorReflection,
    lanterns: recipe.lanterns,
    camera: recipe.roomCamera,
    setWarmLightsEnabled(enabled) {
      pointLights.forEach((light, index) => { light.intensity = enabled ? pointLightIntensities[index] : 0; });
      for (const { light, intensity, paper } of spotlightFixtures) {
        light.intensity = enabled ? intensity : 0;
        for (const material of paper) material.color.copy(light.color).multiplyScalar(enabled ? FIXTURE_PAPER_BRIGHTNESS : 0);
      }
    },
    setFloorSpecularEnabled(enabled) {
      for (const source of floorSpecular) {
        source.material.clearcoat = enabled ? source.clearcoat : 0;
        source.material.specularIntensity = enabled ? source.specularIntensity : 0;
        source.material.needsUpdate = true;
      }
    },
    snapshot(camera) {
      root.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const bounds = object => {
        const box = new THREE.Box3().setFromObject(object);
        return { min: box.min.toArray(), max: box.max.toArray() };
      };
      const meshes = recipe.meshGroups.map(name => {
        const object = root.getObjectByName(name);
        if (!object) throw new Error(`Missing terrace object: ${name}`);
        const materials = new Set();
        object.traverse(child => {
          if (child.isMesh) for (const material of Array.isArray(child.material) ? child.material : [child.material]) materials.add(material);
        });
        const box = new THREE.Box3().setFromObject(object);
        const world = { min: box.min.toArray(), max: box.max.toArray() };
        return { name, bounds: world, intersectsCameraFrustum: frustum.intersectsBox(box), materials: [...materials].map(material => ({ name: material.name, type: material.type, roughness: material.roughness, clearcoat: material.clearcoat, textured: Boolean(material.map && material.normalMap && material.roughnessMap) })) };
      });
      return { asset: recipe.asset, recipe, bounds: bounds(root), meshes, floorMeshes: floorMeshes.map(mesh => mesh.name), roughnessTextureEvidence, warmLightsEnabled: pointLights.every(light => light.intensity > 0) && spotlightFixtures.every(({ light }) => light.intensity > 0), pointLights: pointLights.map(light => ({ position: light.position.toArray(), intensity: light.intensity, color: light.color.toArray(), castShadow: light.castShadow })) };
    },
  };
}
