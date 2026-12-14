import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

const CAPTURE_WIDTH = 640;
const CAPTURE_HEIGHT = 360;
const REFLECTION_STRENGTH = 0.17;
const BLUR_RADIUS = 2.1;

export const REFLECTION_FIXTURE_LAYER = 1;

export function createFloorReflection(floorMeshes, floorMaterials) {
  const mirror = new Reflector(new THREE.PlaneGeometry(1, 1), {
    textureWidth: CAPTURE_WIDTH,
    textureHeight: CAPTURE_HEIGHT,
    multisample: 0,
    clipBias: 0.0001,
  });
  mirror.camera.layers.enable(REFLECTION_FIXTURE_LAYER);
  mirror.position.y = new THREE.Box3().setFromObject(floorMeshes[0]).max.y;
  mirror.rotation.x = -Math.PI / 2;
  mirror.updateMatrixWorld(true);
  const worldToMirror = mirror.matrixWorld.clone().invert();
  const mirrorProjection = mirror.material.uniforms.textureMatrix.value;
  const target = mirror.getRenderTarget();
  target.texture.colorSpace = THREE.LinearSRGBColorSpace;
  const uniforms = {
    floorReflectionMap: { value: target.texture },
    floorReflectionProjection: { value: new THREE.Matrix4() },
    floorReflectionStrength: { value: REFLECTION_STRENGTH },
    floorReflectionBlur: { value: new THREE.Vector2(0.90 * BLUR_RADIUS / CAPTURE_WIDTH, 1.22 * BLUR_RADIUS / CAPTURE_HEIGHT) },
  };

  for (const material of floorMaterials) {
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform mat4 floorReflectionProjection;
          varying vec4 floorReflectionUv;`)
        .replace('#include <project_vertex>', `#include <project_vertex>
          floorReflectionUv = floorReflectionProjection * modelMatrix * vec4(transformed, 1.0);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>
          uniform sampler2D floorReflectionMap;
          uniform vec2 floorReflectionBlur;
          uniform float floorReflectionStrength;
          varying vec4 floorReflectionUv;`)
        .replace('#include <opaque_fragment>', `
          if (floorReflectionStrength > 0.0) {
            vec2 uv = floorReflectionUv.xy / floorReflectionUv.w;
            vec3 reflected = vec3(0.0);
            float weights[5] = float[5](1.0, 4.0, 6.0, 4.0, 1.0);
            for (int y = 0; y < 5; ++y) {
              for (int x = 0; x < 5; ++x) {
                vec2 offset = (vec2(float(x), float(y)) - 2.0) * floorReflectionBlur * 0.55;
                reflected += texture2D(floorReflectionMap, uv + offset).rgb * (weights[x] * weights[y] / 256.0);
              }
            }
            float varnish = 0.65 + 0.75 * roughnessFactor;
            outgoingLight = mix(outgoingLight, reflected, floorReflectionStrength * varnish);
          }
          #include <opaque_fragment>`);
    };
  }

  return {
    setEnabled(enabled) { uniforms.floorReflectionStrength.value = enabled ? REFLECTION_STRENGTH : 0; },
    setSize(width, height) {
      const scale = Math.min(1, width / CAPTURE_WIDTH, height / CAPTURE_HEIGHT);
      target.setSize(Math.max(1, Math.floor(CAPTURE_WIDTH * scale)), Math.max(1, Math.floor(CAPTURE_HEIGHT * scale)));
    },
    render(renderer, scene, camera) {
      if (uniforms.floorReflectionStrength.value === 0) return;
      const visibility = floorMeshes.map(mesh => mesh.visible);
      for (const mesh of floorMeshes) mesh.visible = false;
      try {
        mirror.onBeforeRender(renderer, scene, camera);
        uniforms.floorReflectionProjection.value.multiplyMatrices(mirrorProjection, worldToMirror);
      } finally {
        floorMeshes.forEach((mesh, index) => { mesh.visible = visibility[index]; });
      }
    },
    dispose() {
      mirror.dispose();
      mirror.geometry.dispose();
    },
  };
}
