import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Box3, Vector3 } from '../../node_modules/three/build/three.module.js';
import { GLTFLoader } from '../../node_modules/three/examples/jsm/loaders/GLTFLoader.js';

const path = process.argv[2] ?? fileURLToPath(new URL('../../public/models/blockout/shogi-blockout.glb', import.meta.url));
const data = fs.readFileSync(path);
const loader = new GLTFLoader();
// Geometry checks do not decode images. The browser material check loads the complete GLB.
loader.register(parser => ({
  name: 'StructureOnly',
  beforeRoot() {
    for (const mesh of parser.json.meshes) {
      for (const primitive of mesh.primitives) delete primitive.material;
    }
  },
}));
const gltf = await loader.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
const scene = gltf.scene;
scene.updateMatrixWorld(true);
const unitPerCm = 9.6 / 33;
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-4, `${label}: ${actual} != ${expected}`);
const bounds = object => new Box3().setFromObject(object);
const objects = [];
scene.traverse(object => objects.push(object));
const find = name => {
  const object = scene.getObjectByName(name);
  assert.ok(object, `Missing ${name}`);
  return object;
};

const board = bounds(find('Board_Blockout'));
const size = board.getSize(new Vector3());
near(size.x, 33 * unitPerCm, 'Board width');
near(size.z, 36 * unitPerCm, 'Board depth');
near(size.y, 15 * unitPerCm, 'Board thickness');
near(board.max.y, 0, 'Board top');
const floorY = -25 * unitPerCm;
const feet = objects.filter(object => object.name.startsWith('Board_Foot_Blockout'));
assert.equal(feet.length, 4, 'Four board feet');
for (const foot of feet) {
  const box = bounds(foot);
  near(box.min.y, floorY, `${foot.name} floor contact`);
  near(box.max.y, board.min.y, `${foot.name} body contact`);
  assert.ok(box.min.x > board.min.x && box.max.x < board.max.x, 'Foot inside board width');
  assert.ok(box.min.z > board.min.z && box.max.z < board.max.z, 'Foot inside board depth');
  const heights = new Map();
  const center = box.getCenter(new Vector3());
  const position = foot.geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const vertex = new Vector3().fromBufferAttribute(position, i).applyMatrix4(foot.matrixWorld);
    const t = (vertex.y - box.min.y) / (box.max.y - box.min.y);
    const radius = Math.hypot(vertex.x - center.x, vertex.z - center.z);
    const key = Number(t.toFixed(4));
    heights.set(key, Math.max(heights.get(key) ?? 0, radius));
  }
  const rings = [...heights];
  const peak = (lo, hi) => Math.max(...rings.filter(([height]) => height >= lo && height <= hi).map(([, radius]) => radius));
  const lower = peak(0.1, 0.4);
  const upper = peak(0.65, 0.95);
  const neck = Math.min(...rings.filter(([height]) => height >= 0.4 && height <= 0.65).map(([, radius]) => radius));
  assert.ok(Number.isFinite(lower + upper + neck), 'Foot has upper, lower and neck sections');
  assert.ok(neck < Math.min(lower, upper) * 0.75, 'Foot has two bulges separated by a narrow neck');
}
const floor = objects.filter(object => object.name.startsWith('Floor_Plank_Blockout_'));
assert.equal(floor.length, 32, 'Floor covers the game camera');
for (let i = 0; i < 32; i++) {
  const plank = bounds(find(`Floor_Plank_Blockout_${String(i).padStart(2, '0')}`));
  near(plank.max.y, floorY, 'Floor surface');
  near(plank.min.y, floorY - 0.16, 'Floor plank bottom');
  near(plank.max.x - plank.min.x, 0.78, 'Floor plank width');
  near(plank.max.z - plank.min.z, 22, 'Floor plank length');
  near((plank.min.x + plank.max.x) / 2, (i - 15.5) * 0.8, 'Floor plank pitch');
}
const underlay = bounds(find('Floor_Underlay_Blockout'));
near(underlay.min.x, -32 * 0.8 / 2, 'Underlay left edge');
near(underlay.max.x, 32 * 0.8 / 2, 'Underlay right edge');
near(underlay.min.z, -11, 'Underlay front edge');
near(underlay.max.z, 11, 'Underlay back edge');
near(underlay.max.y, floorY - 0.16, 'Underlay meets plank bottoms');
near(underlay.max.y - underlay.min.y, 0.08, 'Underlay thickness');
for (const side of ['Black', 'White']) {
  const top = bounds(find(`Stand_${side}_Top_Blockout`));
  const dimensions = top.getSize(new Vector3());
  near(dimensions.x, 12 * unitPerCm, 'Stand width');
  near(dimensions.z, 12 * unitPerCm, 'Stand depth');
  near(dimensions.y, unitPerCm, 'Stand tabletop thickness');
  near(top.max.y, -1.5 * unitPerCm, 'Stand top below board');
  near(top.max.y - floorY, 23.5 * unitPerCm, 'Stand overall height');
  assert.ok(!top.intersectsBox(board), 'Stand does not overlap board');
  const legs = objects.filter(object => object.name.startsWith(`Stand_${side}_Leg_Blockout`));
  assert.equal(legs.length, 4, 'Four stand legs');
  for (const leg of legs) {
    near(bounds(leg).min.y, floorY, 'Stand leg floor contact');
    const legBox = bounds(leg);
    near(legBox.max.y, top.min.y, 'Stand leg top contact');
    const widths = new Map();
    const position = leg.geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      const vertex = new Vector3().fromBufferAttribute(position, i).applyMatrix4(leg.matrixWorld);
      const t = (vertex.y - legBox.min.y) / (legBox.max.y - legBox.min.y);
      const key = Number(t.toFixed(4));
      const range = widths.get(key) ?? [Infinity, -Infinity];
      widths.set(key, [Math.min(range[0], vertex.x), Math.max(range[1], vertex.x)]);
    }
    const ringWidth = t => {
      const range = widths.get(t);
      assert.ok(range, `Leg profile ring ${t}`);
      return range[1] - range[0];
    };
    near(ringWidth(0), 1.4 * unitPerCm, 'Flared leg foot width');
    near(ringWidth(1), 1.1 * unitPerCm, 'Leg upper width');
    assert.ok(ringWidth(0.55) < ringWidth(1) * 0.85, 'Leg has a tapered waist');
  }
  for (const member of ['Apron', 'Stretcher']) {
    const members = objects.filter(object => object.name.startsWith(`Stand_${side}_${member}_`));
    assert.equal(members.length, 4, `Four stand ${member} members`);
    for (const object of members) {
      const box = bounds(object);
      const alongX = box.max.x - box.min.x > box.max.z - box.min.z;
      const axis = alongX ? 'x' : 'z';
      const position = object.geometry.attributes.position;
      const endVertices = [[], []];
      for (let i = 0; i < position.count; i++) {
        const vertex = new Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
        if (Math.abs(vertex[axis] - box.min[axis]) < 0.02 * unitPerCm) endVertices[0].push(vertex);
        if (Math.abs(vertex[axis] - box.max[axis]) < 0.02 * unitPerCm) endVertices[1].push(vertex);
      }
      const connectedLegs = endVertices.map(vertices => {
        assert.ok(vertices.length > 0, `${object.name} has both endpoints`);
        return legs.filter(leg => vertices.some(vertex => bounds(leg).containsPoint(vertex)));
      });
      assert.ok(connectedLegs.every(matches => matches.length === 1), `${object.name} endpoints meet legs`);
      assert.notEqual(connectedLegs[0][0], connectedLegs[1][0], `${object.name} connects distinct legs`);
      const centerHeights = [];
      for (let i = 0; i < position.count; i++) {
        const vertex = new Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
        if (Math.abs(vertex[axis] - (box.min[axis] + box.max[axis]) / 2) < 0.02 * unitPerCm) centerHeights.push(vertex.y);
      }
      const endsMin = Math.min(...endVertices.flat().map(vertex => vertex.y));
      assert.ok(Math.min(...centerHeights) > endsMin + 0.1 * unitPerCm, `${object.name} has a raised center profile`);
      if (member === 'Apron') near(box.max.y, top.min.y, 'Apron attaches below tabletop');
    }
  }
}
assert.equal(objects.filter(object => object.name.startsWith('Piece_Blockout_')).length, 40);
assert.equal(objects.filter(object => object.name.startsWith('Board_Grid_')).length, 20);
assert.ok(!objects.some(object => ['Camera', 'Cube', 'Light'].includes(object.name)), 'Original scene excluded');
assert.ok(!objects.some(object => object.isLight || object.isCamera), 'Preview helpers excluded');
console.log('PASS: GLB loaded in Three.js; board 33x36x15 cm equivalent, overall 25 cm, four shaped feet, yagura stands 12 cm square / 23.5 cm high with shaped legs and connected aprons/stretchers, shared floor, 40 pieces.');
