import * as THREE from 'three';
import recipe from '../assets-src/blender/terrace/terrace.json';

export function createTerraceEnvironment(asset) {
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
  for (const material of floorMaterials) material.color.setRGB(0.24, 0.22, 0.85);
  const roughnessTextureEvidence = floorMaterials.map(material => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const context = canvas.getContext('2d');
    context.drawImage(material.roughnessMap.image, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    const values = Array.from({ length: 256 }, (_, index) => pixels[index * 4 + 1] / 255 * material.roughness);
    return { material: material.name, mean: values.reduce((a, b) => a + b, 0) / values.length, min: Math.min(...values), max: Math.max(...values) };
  });
  const floorReflection = floorMaterials.map(material => ({ material, clearcoat: material.clearcoat, specularIntensity: material.specularIntensity }));
  const lights = new THREE.Group();
  lights.name = 'Terrace_Warm_Lights';
  for (const source of [...recipe.lanterns, ...recipe.doorLights]) {
    const light = new THREE.PointLight(source.color, source.intensity, source.distance, source.decay);
    light.position.fromArray(source.position);
    lights.add(light);
  }
  root.add(lights);
  const lightIntensities = lights.children.map(light => light.intensity);
  return {
    root,
    floorMeshes,
    lanterns: recipe.lanterns,
    camera: recipe.roomCamera,
    setWarmLightsEnabled(enabled) { lights.children.forEach((light, index) => { light.intensity = enabled ? lightIntensities[index] : 0; }); },
    setFloorSpecularEnabled(enabled) {
      for (const source of floorReflection) {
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
      return { asset: recipe.asset, recipe, bounds: bounds(root), meshes, floorMeshes: floorMeshes.map(mesh => mesh.name), roughnessTextureEvidence, warmLightsEnabled: lights.children.every(light => light.intensity > 0), pointLights: lights.children.map(light => ({ position: light.position.toArray(), intensity: light.intensity, color: light.color.toArray(), castShadow: light.castShadow })) };
    },
  };
}
