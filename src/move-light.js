import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CELL_DEPTH } from './placements.js';

export const MOVE_LIGHT_LAYER = 2;

const COLOR = new THREE.Color(0xffb350);
const HEIGHT = 2.55;
const RADIUS = 0.50;
const PARTICLES = 16;
const ROTATION_SPEED = -0.42;
const OPENING_DURATION = 1.2;
const MAX_OPENING_FRAME_STEP = 0.12;

export function createMoveLight(renderer, scene) {
  const root = new THREE.Group();
  scene.add(root);

  const gobo = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, depthBuffer: false });
  const goboMaterial = new THREE.ShaderMaterial({
    uniforms: { rotation: { value: 0 }, reveal: { value: 0.07 } },
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float rotation;
      uniform float reveal;
      varying vec2 vUv;

      float line(float value, float at, float width) {
        return 1.0 - smoothstep(width * .24, width, abs(value - at));
      }

      float triangleEdge(vec2 p) {
        return max(-p.y, abs(p.x) * .866 + p.y * .5);
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float radius = length(p);
        float angle = atan(p.y, p.x);
        float phase = angle + rotation;
        float center = (1.0 - smoothstep(.025, .115, radius)) * .75;
        float corona = line(radius, .94, .018) * smoothstep(.65, .9, cos(angle * 16.0));
        vec2 crystal = vec2(cos(phase), sin(phase)) * radius;
        float prism = line(triangleEdge(crystal), .38, .040)
          + line(triangleEdge(-crystal), .38, .040)
          + line(radius, .49, .021) * smoothstep(.35, .60, cos(phase * 6.0))
          + line(radius, .80, .031) * smoothstep(.86, .98, sin(phase * 6.0));
        float opening = 1.0 - smoothstep(reveal - .18, reveal + .04, radius);
        float softSpot = 1.0 - smoothstep(.1, .92, radius);
        float mask = (prism + center + corona * .28 + softSpot * .21)
          * (1.0 - smoothstep(.95, 1.02, radius)) * opening;
        gl_FragColor = vec4(vec3(mask), 1.0);
      }
    `,
  });
  const goboQuad = new FullScreenQuad(goboMaterial);
  const light = new THREE.SpotLight(COLOR, 0, 4.5, Math.atan(RADIUS / HEIGHT), 0.06);
  light.position.set(0.0001, HEIGHT, 0.0001);
  light.map = gobo.texture;

  const beamGeometry = new THREE.CylinderGeometry(0.045, RADIUS, HEIGHT, 32, 1, true);
  beamGeometry.translate(0, HEIGHT / 2, 0);
  const beamMaterial = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: COLOR },
      height: { value: HEIGHT },
      moment: { value: 0 },
      strength: { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying vec3 localPosition;
      varying vec3 worldPosition;
      varying vec3 worldNormal;
      void main() {
        localPosition = position;
        worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        worldNormal = mat3(modelMatrix) * normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPosition, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 color;
      uniform float height;
      uniform float moment;
      uniform float strength;
      varying vec3 localPosition;
      varying vec3 worldPosition;
      varying vec3 worldNormal;
      void main() {
        float h = clamp(localPosition.y / height, 0.0, 1.0);
        float face = pow(abs(dot(normalize(worldNormal), normalize(cameraPosition - worldPosition))), 1.7);
        float taper = smoothstep(0.0, .085, h) * (1.0 - smoothstep(.36, 1.0, h));
        float azimuth = atan(localPosition.z, localPosition.x);
        float strands = smoothstep(.70, .98, cos(azimuth * 9.0 + h * 5.0 + moment * 1.7));
        gl_FragColor = vec4(color * 1.1, face * taper * (strands * .65 + .35) * strength);
      }
    `,
  });
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  beam.position.y = 0.035;
  beam.layers.set(MOVE_LIGHT_LAYER);

  const dustMaterial = new THREE.MeshBasicMaterial({
    color: COLOR.clone().multiplyScalar(2.35),
    opacity: 0,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dust = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1, 0), dustMaterial, PARTICLES);
  dust.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  dust.frustumCulled = false;
  dust.layers.set(MOVE_LIGHT_LAYER);
  const particle = new THREE.Object3D();
  root.add(light, light.target, beam, dust);

  let elapsed = 0;
  let previousFrame = null;
  let delay = 0;
  let appearing = 0;

  return {
    aim(square, selection) {
      root.position.set(square.col - 4, 0, (square.row - 4) * CELL_DEPTH);
      root.visible = true;
      light.intensity = 0;
      beamMaterial.uniforms.strength.value = 0;
      dustMaterial.opacity = 0;
      delay = 0.09 + Math.hypot(square.row - selection.row, square.col - selection.col) * 0.034;
      elapsed = 0;
      appearing = 0;
      previousFrame = null;
    },
    clear() { root.visible = false; },
    get bloomStrength() { return 0.84 * appearing; },
    animate(now, reducedMotion) {
      if (reducedMotion) previousFrame = null;
      else {
        if (previousFrame !== null) {
          const frameSeconds = Math.max(0, now - previousFrame) / 1000;
          elapsed += elapsed < OPENING_DURATION ? Math.min(frameSeconds, MAX_OPENING_FRAME_STEP) : frameSeconds;
        }
        previousFrame = now;
      }

      const moment = reducedMotion ? 0.8 : elapsed;
      const age = reducedMotion ? 1.25 : Math.max(0, elapsed - delay);
      appearing = THREE.MathUtils.smoothstep(age, 0.015, 0.34);
      const burst = THREE.MathUtils.smoothstep(age, 0.025, 0.18) * (1 - THREE.MathUtils.smoothstep(age, 0.20, 0.88));
      const breath = reducedMotion ? 1 : 0.95 + 0.07 * Math.sin(moment * 1.8);
      goboMaterial.uniforms.rotation.value = (moment * ROTATION_SPEED) % (2 * Math.PI);
      goboMaterial.uniforms.reveal.value = 0.07 + 1.15 * THREE.MathUtils.smoothstep(age, 0, 0.29);
      light.intensity = 125 * appearing * breath + 65 * burst;
      beamMaterial.uniforms.moment.value = moment;
      beamMaterial.uniforms.strength.value = 0.73 * appearing * (0.47 + burst * 0.61);
      dustMaterial.opacity = appearing * (0.32 + burst * 0.60);

      for (let i = 0; i < PARTICLES; i++) {
        const phase = i * 2.39996;
        const fraction = (i / PARTICLES + moment * 0.209) % 1;
        const spread = (0.13 + (i % 7) * 0.042) * (1 - fraction * 0.76);
        const orbit = phase + moment * 0.56;
        particle.position.set(Math.cos(orbit) * spread, 0.055 + fraction * 2.13, Math.sin(orbit) * spread);
        const size = (0.006 + (i % 4) * 0.0045) * Math.sin(fraction * Math.PI);
        particle.scale.set(size, size * 2.8, size);
        particle.rotation.set(0, orbit, phase);
        particle.updateMatrix();
        dust.setMatrixAt(i, particle.matrix);
      }
      dust.instanceMatrix.needsUpdate = true;

      const previousTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(gobo);
      goboQuad.render(renderer);
      renderer.setRenderTarget(previousTarget);
    },
  };
}
