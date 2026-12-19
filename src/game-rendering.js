import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehShader } from 'three/addons/shaders/BokehShader.js';
import { MOVE_LIGHT_LAYER } from './move-light.js';
import { SANCTUARY_LIGHT_LAYER } from './sanctuary-environment.js';

const WORLD_COLOR = [0.82, 0.63, 0.45].map(value => value * 0.34);
const DISKS = [
  { center: [-6, 10, 4], diameter: 6, power: 1800, color: [1, 0.72, 0.40], shadows: true },
  { center: [4, 10, 2], diameter: 7, power: 280, color: [1, 0.82, 0.61], shadows: false },
];
const AO = { radius: 0.32, thickness: 0.55, distanceExponent: 2, distanceFallOff: 1, scale: 1, samples: 16, screenSpaceRadius: false, blendIntensity: 0.65, denoiseRadius: 8, denoiseSamples: 32 };
const INTRO_BOKEH = { aperture: 0.00072, maxBlur: 0.017 };

function includeShadows(bounds, lights, { boardBounds, supportY }) {
  const { min, max } = bounds;
  const area = bounds.clone();
  const ray = new THREE.Vector3();
  const corner = new THREE.Vector3();
  function project(light, y) {
    const shadow = new THREE.Box3();
    for (const x of [min.x, max.x]) for (const z of [min.z, max.z]) {
      corner.set(x, max.y, z);
      ray.subVectors(light.isDirectionalLight ? light.target.position : corner, light.position);
      shadow.expandByPoint(corner.addScaledVector(ray, (y - max.y) / ray.y).setY(y));
    }
    const margin = light.isDirectionalLight ? 1 : 0.2;
    return shadow.expandByVector(new THREE.Vector3(margin, 0, margin));
  }
  for (const light of lights) {
    const shadow = project(light, boardBounds.max.y);
    area.union(shadow);
    if (!boardBounds.containsBox(shadow)) area.union(project(light, supportY));
  }
  return area;
}

function setScissor(target, camera, bounds) {
  const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const { min, max } = bounds.clone().applyMatrix4(projection);
  const x = Math.floor((min.x + 1) * target.width / 2);
  const y = Math.floor((min.y + 1) * target.height / 2);
  const right = Math.ceil((max.x + 1) * target.width / 2);
  const top = Math.ceil((max.y + 1) * target.height / 2);
  target.scissor.set(x, y, right - x, top - y);
  target.scissorTest = true;
}

class GameGTAOPass extends GTAOPass {
  render(...args) {
    const { layers } = this.camera;
    const mask = layers.mask;
    layers.disable(MOVE_LIGHT_LAYER);
    layers.disable(SANCTUARY_LIGHT_LAYER);
    try {
      super.render(...args);
    } finally {
      layers.mask = mask;
    }
  }
}

export function createGameRendering(renderer, scene, camera, roots, surfaces) {
  const worldColor = WORLD_COLOR;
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

  const lights = new THREE.Group();
  for (const disk of DISKS) {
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
      light.shadow.autoUpdate = false;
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
  const shadowLights = [];
  scene.traverse(object => {
    if (object.isLight && object.castShadow) shadowLights.push(object);
  });
  for (const root of roots) root.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = !object.name.startsWith('Board_Grid_');
    object.receiveShadow = true;
  });

  renderer.setClearAlpha(1);
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  camera.layers.enable(MOVE_LIGHT_LAYER);
  camera.layers.enable(SANCTUARY_LIGHT_LAYER);
  composer.addPass(new RenderPass(scene, camera));
  const gtao = new GameGTAOPass(scene, camera, 1, 1, undefined, AO, { radius: AO.denoiseRadius, samples: AO.denoiseSamples });
  gtao.blendIntensity = AO.blendIntensity;
  composer.addPass(gtao);
  const output = new OutputPass();
  composer.addPass(output);
  let bokeh;
  let bloom;
  let previousColor;

  return {
    invalidateColor() {
      previousColor = undefined;
    },
    render({ updateShadows = true, updateMoveLightShadow = false, moveLightBloom, ambientOcclusionScale = 1, depthOfField, stableView, flightBounds } = {}) {
      if (depthOfField && !bokeh) {
        bokeh = new ShaderPass({
          ...BokehShader,
          defines: { ...BokehShader.defines, DEPTH_PACKING: 0 },
        }, 'tColor');
        bokeh.uniforms.tDepth.value = gtao.depthTexture;
        composer.addPass(bokeh);
      }
      if (bokeh) {
        bokeh.enabled = Boolean(depthOfField);
        if (depthOfField) {
          const { focusDistance, strength } = depthOfField;
          bokeh.uniforms.focus.value = focusDistance;
          bokeh.uniforms.aperture.value = INTRO_BOKEH.aperture * strength;
          bokeh.uniforms.maxblur.value = INTRO_BOKEH.maxBlur * strength;
          bokeh.uniforms.aspect.value = camera.aspect;
          bokeh.uniforms.nearClip.value = camera.near;
          bokeh.uniforms.farClip.value = camera.far;
        }
      }
      const bloomStrength = moveLightBloom?.strength ?? 0;
      if (bloomStrength && !bloom) {
        bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), bloomStrength, 0.48, 0);
        const highPass = bloom.materialHighPassFilter;
        highPass.uniforms.boardProjection = { value: camera.projectionMatrix };
        highPass.uniforms.boardView = { value: camera.matrixWorldInverse };
        highPass.uniforms.footprint = { value: moveLightBloom.footprint };
        highPass.uniforms.gobo = { value: moveLightBloom.texture };
        highPass.vertexShader = `
          uniform mat4 boardProjection;
          uniform mat4 boardView;
          uniform vec3 footprint;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec2 p = footprint.xy + (uv * 2.0 - 1.0) * footprint.z;
            gl_Position = boardProjection * boardView * vec4(p.x, 0.0, -p.y, 1.0);
          }
        `;
        highPass.fragmentShader = `
          uniform sampler2D gobo;
          varying vec2 vUv;
          void main() {
            gl_FragColor = texture2D(gobo, vUv);
          }
        `;
        composer.insertPass(bloom, composer.passes.indexOf(output));
      }
      if (bloom) {
        bloom.enabled = bloomStrength > 0;
        bloom.strength = bloomStrength;
      }
      gtao.gtaoMaterial.uniforms.radius.value = AO.radius * ambientOcclusionScale;
      gtao.gtaoMaterial.uniforms.thickness.value = AO.thickness * ambientOcclusionScale;
      scene.updateMatrixWorld(true);
      if (updateShadows) {
        for (const light of shadowLights) light.shadow.needsUpdate = true;
      }
      renderer.shadowMap.needsUpdate = updateShadows || updateMoveLightShadow;
      const color = composer.readBuffer;
      const partial = stableView && flightBounds && previousColor === color;
      previousColor = undefined;
      try {
        if (partial) {
          setScissor(color, camera, includeShadows(flightBounds, shadowLights, surfaces));
          for (const { shadow } of shadowLights) setScissor(shadow.map, shadow.camera, flightBounds);
        }
        composer.render();
        if (stableView) previousColor = color;
      } finally {
        if (partial) {
          color.scissorTest = false;
          for (const { shadow } of shadowLights) shadow.map.scissorTest = false;
        }
      }
    },
    prepareMoveLight(effect) {
      const size = renderer.getSize(new THREE.Vector2());
      composer.renderToScreen = false;
      try {
        composer.setSize(16, 16);
        this.render({
          updateShadows: false,
          updateMoveLightShadow: effect.needsShadowUpdate,
          moveLightBloom: effect.bloom,
        });
      } finally {
        composer.setSize(size.x, size.y);
        composer.renderToScreen = true;
      }
    },
    setSize(width, height, pixelRatio = 1) {
      previousColor = undefined;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width, height, false);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
    },
    ...(__MATCH_VERIFICATION__ && {
      snapshot() {
        const cubeSize = environment.height / 4;
        const diffuseFaceRadiance = Array.from({ length: 6 }, (_, face) => {
          const pixel = new Uint16Array(4);
          renderer.readRenderTargetPixels(environment, 6 * 48 + face % 3 * 16 + 8, 4 * (cubeSize - 16) + (face > 2 ? 16 : 0) + 8, 1, 1, pixel);
          return Array.from(pixel.slice(0, 3), THREE.DataUtils.fromHalfFloat);
        });
        return {
          passes: composer.passes.map(pass => {
            if (pass instanceof GTAOPass) return 'GTAOPass';
            if (pass instanceof RenderPass) return 'RenderPass';
            if (pass instanceof OutputPass) return 'OutputPass';
            if (pass instanceof UnrealBloomPass) return 'UnrealBloomPass';
            if (pass === bokeh) return 'BokehShader';
            return 'Unknown';
          }),
          outputSize: [gtao.width, gtao.height],
          samples: target.samples,
          halfFloat: target.texture.type === THREE.HalfFloatType,
          perspectiveAO: gtao.gtaoMaterial.defines.PERSPECTIVE_CAMERA === 1,
          world: { inputSize: [world.image.width, world.image.height], expectedLinear: worldColor, diffuseFaceRadiance },
        };
      },
    }),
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
