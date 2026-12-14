import {
  AdditiveBlending, Color, CylinderGeometry, Group, InstancedMesh, Mesh,
  MeshBasicNodeMaterial, Object3D, OctahedronGeometry, ProjectorLight,
} from 'three/webgpu';
import { Fn, atan, cameraPosition, normalWorld, positionLocal, positionWorld, renderGroup, uniform, vec2, vec4 } from 'three/tsl';
import { CELL_DEPTH } from '../../src/placements.js';

const DESTINATION_COLOR = new Color(0xffb350);
const CAPTURE_COLOR = new Color(0xff6849);
const ROTATION_SPEED = -.42;
const HEIGHT = 2.55;
const RADIUS = .50;
const PARTICLES = 16;
const smooth = (from, to, value) => {
  const progress = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return progress * progress * (3 - 2 * progress);
};

function line(value, at, width = .03) {
  return value.sub(at).abs().smoothstep(width * .24, width).oneMinus();
}

function triangleEdge(p) {
  const diagonal = p.x.abs().mul(.866).add(p.y.mul(.5));
  return p.y.negate().max(diagonal);
}

function makeGobo(uv, rotation, reveal) {
  const p = uv.xy.sub(.5).mul(2).toVar();
  const radius = p.length().toVar();
  const angle = atan(p.y, p.x).toVar();
  const phase = angle.add(rotation).toVar();
  const center = radius.smoothstep(.025, .115).oneMinus().mul(.75);
  const corona = line(radius, .94, .018).mul(angle.mul(16).cos().smoothstep(.65, .9));
  const crystal = vec2(phase.cos(), phase.sin()).mul(radius).toVar();
  const prism = line(triangleEdge(crystal), .38, .040)
    .add(line(triangleEdge(crystal.negate()), .38, .040))
    .add(line(radius, .49, .021).mul(phase.mul(6).cos().smoothstep(.35, .60)))
    .add(line(radius, .80, .031).mul(phase.mul(6).sin().smoothstep(.86, .98)));
  const opening = radius.smoothstep(reveal.sub(.18), reveal.add(.04)).oneMinus();
  const softSpot = radius.smoothstep(.1, .92).oneMinus();
  return prism.add(center).add(corona.mul(.28)).add(softSpot.mul(.21))
    .mul(radius.smoothstep(.95, 1.02).oneMinus()).mul(opening).max(0);
}

export function createProjectors(scene, count) {
  const group = new Group();
  scene.add(group);
  const beamGeometry = new CylinderGeometry(.045, RADIUS, HEIGHT, 32, 1, true);
  beamGeometry.translate(0, HEIGHT / 2, 0);
  const dustGeometry = new OctahedronGeometry(1, 0);
  const angle = uniform(0).setGroup(renderGroup);
  const moment = uniform(0);
  const particle = new Object3D();
  const slots = Array.from({ length: count }, (_, index) => {
    const light = new ProjectorLight(0xffffff, 0, 4.5, Math.atan(RADIUS / HEIGHT), .06);
    const reveal = uniform(1.22).setGroup(renderGroup);
    light.colorNode = Fn(([uv]) => makeGobo(uv, angle, reveal));
    const captureSlot = index === 0;
    light.castShadow = captureSlot;
    light.shadow.mapSize.set(256, 256);
    light.shadow.camera.near = .4;
    light.shadow.bias = -.00055;
    light.shadow.normalBias = .012;
    light.shadow.autoUpdate = false;

    const strength = uniform(0);
    const color = uniform(new Color());
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    const h = positionLocal.y.div(HEIGHT).clamp().toVar();
    const face = normalWorld.dot(cameraPosition.sub(positionWorld).normalize()).abs().pow(1.7);
    const taper = h.smoothstep(0, .085).mul(h.smoothstep(.36, 1).oneMinus());
    const azimuth = atan(positionLocal.z, positionLocal.x);
    const strands = azimuth.mul(9).add(h.mul(5)).add(moment.mul(1.7)).cos().smoothstep(.70, .98);
    material.fragmentNode = vec4(color.mul(1.1), face.mul(taper).mul(strands.mul(.65).add(.35)).mul(strength));
    const beam = new Mesh(beamGeometry, material);
    beam.position.y = .035;

    const dustPower = uniform(0);
    const dustMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: AdditiveBlending });
    dustMaterial.fragmentNode = vec4(color.mul(2.35), dustPower);
    const dust = new InstancedMesh(dustGeometry, dustMaterial, PARTICLES);
    dust.frustumCulled = false;

    const root = new Group();
    root.add(light, light.target, beam, dust);
    group.add(root);
    return { root, light, color, reveal, strength, dustPower, dust, phase: index * 1.618, distance: 0 };
  });
  let active = 0;

  return {
    aim(selection, destinations) {
      const squares = destinations.toSorted((a, b) => Number(b.capture) - Number(a.capture));
      active = squares.length;
      for (const [index, slot] of slots.entries()) {
        const square = squares[index];
        slot.root.visible = Boolean(square);
        slot.light.intensity = 0;
        if (!square) continue;
        slot.root.position.set(square.col - 4, 0, (square.row - 4) * CELL_DEPTH);
        slot.light.position.set(.0001, HEIGHT, .0001);
        slot.light.target.position.set(0, 0, 0);
        slot.light.shadow.needsUpdate = true;
        slot.color.value.copy(square.capture ? CAPTURE_COLOR : DESTINATION_COLOR);
        slot.light.color.copy(slot.color.value);
        slot.distance = Math.hypot(square.row - selection.row, square.col - selection.col);
      }
    },
    animate(seconds, reducedMotion) {
      moment.value = reducedMotion ? .8 : seconds;
      angle.value = (moment.value * ROTATION_SPEED) % (2 * Math.PI);
      for (let index = 0; index < active; index++) {
        const slot = slots[index];
        const delay = .09 + slot.distance * .034;
        const age = reducedMotion ? 1.25 : Math.max(0, seconds - delay);
        const appearing = smooth(.015, .34, age);
        const burst = smooth(.025, .18, age) * (1 - smooth(.20, .88, age));
        const breath = reducedMotion ? 1 : .95 + .07 * Math.sin(moment.value * 1.8 + slot.phase);
        slot.reveal.value = .07 + 1.15 * smooth(0, .29, age);
        slot.light.intensity = 125 * appearing * breath + 65 * burst;
        slot.strength.value = .73 * appearing * (.47 + burst * .61);
        slot.dustPower.value = appearing * (.32 + burst * .60);
        for (let i = 0; i < PARTICLES; i++) {
          const phase = i * 2.39996 + slot.phase;
          const fraction = (i / PARTICLES + moment.value * .209) % 1;
          const spread = (.13 + (i % 7) * .042) * (1 - fraction * .76);
          const orbit = phase + moment.value * .56;
          particle.position.set(Math.cos(orbit) * spread, .055 + fraction * 2.13, Math.sin(orbit) * spread);
          const size = (.006 + (i % 4) * .0045) * Math.sin(fraction * Math.PI);
          particle.scale.set(size, size * 2.8, size);
          particle.rotation.set(0, orbit, phase);
          particle.updateMatrix();
          slot.dust.setMatrixAt(i, particle.matrix);
        }
        slot.dust.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
