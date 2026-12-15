import * as THREE from 'three';
import { CELL_DEPTH } from './placements.js';

export const MOVE_LIGHT_LAYER = 2;

const GOLD = new THREE.Color(0xffb350);
const VERMILION = new THREE.Color(0xff6849);
const HEIGHT = 2.55;
const RADIUS = 0.50;
const BEAM_BASE_Y = 0.035;
const PROJECTOR_HEIGHT = 11;
const PROJECTOR_RESOLUTION = 1024;
const PROJECTOR_SCALE = PROJECTOR_HEIGHT / HEIGHT;
const REFERENCE_INTENSITY = 125;
const PARTICLES = 16;
const ROTATION_SPEED = -0.42;
const OPENING_DURATION = 1.2;
const MAX_OPENING_FRAME_STEP = 0.12;

export function createMoveLights(renderer, scene) {
  const gobo = new THREE.WebGLRenderTarget(PROJECTOR_RESOLUTION, PROJECTOR_RESOLUTION, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
  const goboScene = new THREE.Scene();
  goboScene.background = new THREE.Color(0);
  const goboCamera = new THREE.OrthographicCamera();
  const footprint = new THREE.Box2();
  const goboPoint = new THREE.Vector2();
  const bloom = { strength: 0, bounds: new THREE.Box3() };

  const light = new THREE.SpotLight(0xffffff, 0, 4.5 * PROJECTOR_SCALE, Math.PI / 4, 0.06);
  light.visible = false;
  light.map = gobo.texture;
  light.shadow.autoUpdate = false;
  light.shadow.mapSize.set(PROJECTOR_RESOLUTION, PROJECTOR_RESOLUTION);
  light.shadow.camera.up.set(0, 0, -1);
  light.shadow.bias = -0.0003;
  light.shadow.normalBias = 0.004;
  scene.add(light, light.target);

  const patternGeometry = new THREE.PlaneGeometry(2 * RADIUS, 2 * RADIUS);
  const patternMaterial = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: GOLD },
      rotation: { value: 0 },
      reveal: { value: 0.07 },
      strength: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 color;
      uniform float rotation;
      uniform float reveal;
      uniform float strength;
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
        gl_FragColor = vec4(color * (strength * mask), 1.0);
      }
    `,
  });
  const beamGeometry = new THREE.CylinderGeometry(0.045, RADIUS, HEIGHT, 32, 1, true);
  beamGeometry.translate(0, HEIGHT / 2, 0);
  const beamMaterial = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: GOLD },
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
  const dustMaterial = new THREE.MeshBasicMaterial({
    opacity: 0,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dustGeometry = new THREE.OctahedronGeometry(1, 0);
  const dustMatrices = new THREE.InstancedBufferAttribute(new Float32Array(PARTICLES * 16), 16).setUsage(THREE.DynamicDrawUsage);
  const particle = new THREE.Object3D();
  const slots = [];

  function addSlot() {
    const root = new THREE.Group();
    const pattern = new THREE.Mesh(patternGeometry, patternMaterial.clone());
    goboScene.add(pattern);

    const beam = new THREE.Mesh(beamGeometry, beamMaterial.clone());
    beam.position.y = BEAM_BASE_Y;
    beam.layers.set(MOVE_LIGHT_LAYER);

    const dust = new THREE.InstancedMesh(dustGeometry, dustMaterial.clone(), PARTICLES);
    dust.instanceMatrix = dustMatrices;
    dust.frustumCulled = false;
    dust.layers.set(MOVE_LIGHT_LAYER);

    root.add(beam, dust);
    scene.add(root);
    const slot = { root, pattern, beamUniforms: beam.material.uniforms, dustMaterial: dust.material, delay: 0 };
    slots.push(slot);
    return slot;
  }

  let activeSlots = 0;
  let elapsed = 0;
  let previousFrame = null;

  return {
    bloom,
    aim(squares, selection) {
      activeSlots = squares.length;
      elapsed = 0;
      previousFrame = null;
      bloom.strength = 0;
      bloom.bounds.makeEmpty();
      light.visible = activeSlots > 0;
      light.intensity = 0;
      light.castShadow = squares.some(square => square.capture);
      light.shadow.needsUpdate = light.castShadow;
      footprint.makeEmpty();
      for (const [index, square] of squares.entries()) {
        const slot = slots[index] ?? addSlot();
        const { root, pattern, beamUniforms, dustMaterial } = slot;
        const color = square.capture ? VERMILION : GOLD;
        root.position.set(square.col - 4, 0, (square.row - 4) * CELL_DEPTH);
        root.visible = true;
        pattern.position.set(root.position.x, -root.position.z, 0);
        pattern.visible = true;
        pattern.material.uniforms.color.value.copy(color);
        footprint.expandByPoint(goboPoint.set(pattern.position.x, pattern.position.y));
        beamUniforms.color.value.copy(color);
        beamUniforms.strength.value = 0;
        dustMaterial.color.copy(color).multiplyScalar(2.35);
        dustMaterial.opacity = 0;
        slot.delay = 0.09 + Math.hypot(square.row - selection.row, square.col - selection.col) * 0.034;
      }
      for (let index = activeSlots; index < slots.length; index++) {
        slots[index].root.visible = false;
        slots[index].pattern.visible = false;
      }
      if (light.visible) {
        bloom.bounds.min.set(footprint.min.x - RADIUS, 0, -footprint.max.y - RADIUS);
        bloom.bounds.max.set(footprint.max.x + RADIUS, BEAM_BASE_Y + HEIGHT, -footprint.min.y + RADIUS);
        const center = footprint.getCenter(goboPoint);
        light.position.set(center.x, PROJECTOR_HEIGHT, -center.y);
        light.target.position.set(center.x, 0, -center.y);
        goboCamera.position.set(center.x, center.y, 1);

        const radius = footprint.getSize(goboPoint).length() / 2 + RADIUS;
        light.angle = Math.atan(radius / PROJECTOR_HEIGHT) / (1 - light.penumbra);
        const halfWidth = PROJECTOR_HEIGHT * Math.tan(light.angle);
        goboCamera.left = goboCamera.bottom = -halfWidth;
        goboCamera.right = goboCamera.top = halfWidth;
        goboCamera.updateProjectionMatrix();
      }
    },
    get needsShadowUpdate() { return light.visible && light.shadow.needsUpdate; },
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
      const breath = reducedMotion ? 1 : 0.95 + 0.07 * Math.sin(moment * 1.8);
      const rotation = (moment * ROTATION_SPEED) % (2 * Math.PI);

      bloom.strength = 0;
      for (let index = 0; index < activeSlots; index++) {
        const slot = slots[index];
        const age = reducedMotion ? 1.25 : Math.max(0, elapsed - slot.delay);
        const appearing = THREE.MathUtils.smoothstep(age, 0.015, 0.34);
        const burst = THREE.MathUtils.smoothstep(age, 0.025, 0.18) * (1 - THREE.MathUtils.smoothstep(age, 0.20, 0.88));
        const patternUniforms = slot.pattern.material.uniforms;
        patternUniforms.rotation.value = rotation;
        patternUniforms.reveal.value = 0.07 + 1.15 * THREE.MathUtils.smoothstep(age, 0, 0.29);
        patternUniforms.strength.value = appearing * breath + 65 / REFERENCE_INTENSITY * burst;
        slot.beamUniforms.moment.value = moment;
        slot.beamUniforms.strength.value = 0.73 * appearing * (0.47 + burst * 0.61);
        slot.dustMaterial.opacity = appearing * (0.32 + burst * 0.60);
        bloom.strength = Math.max(bloom.strength, 0.84 * appearing);
      }
      const previousTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(gobo);
      renderer.render(goboScene, goboCamera);
      renderer.setRenderTarget(previousTarget);
      light.intensity = REFERENCE_INTENSITY * PROJECTOR_SCALE ** 2;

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
        particle.matrix.toArray(dustMatrices.array, i * 16);
      }
      dustMatrices.needsUpdate = true;
    },
  };
}
