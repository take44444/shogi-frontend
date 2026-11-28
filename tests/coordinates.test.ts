import { OrthographicCamera } from 'three';
import { expect, it } from 'vitest';
import manifest from '../public/assets/packs/development-v1/manifest.json';
import { parsePack, type PackManifest } from '../src/assets/manifest';
import { squareSchema, type Side } from '../src/protocol/decode';
import { worldPosition } from '../src/scene/coordinates';

const grid = parsePack(
  manifest,
  new URL('https://dojo.example/assets/packs/development-v1/manifest.json'),
).board.grid;

function cameraFor(orientation: Side) {
  const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  camera.position.set(0, 30, 0);
  camera.up.set(0, 0, orientation === 'black' ? -1 : 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

it('places the moved pawn at 7f rather than the mirrored 3f in black view', () => {
  const projected = worldPosition(squareSchema.parse('7f'), grid).project(
    cameraFor('black'),
  );
  expect(projected.x).toBeCloseTo(-0.4);
  expect(projected.y).toBeCloseTo(-0.2);
});

it.each<Side>(['black', 'white'])(
  'projects every square into its visible file and rank in %s view',
  (orientation) => {
    const camera = cameraFor(orientation);
    const files = orientation === 'black' ? '987654321' : '123456789';
    const ranks = orientation === 'black' ? 'abcdefghi' : 'ihgfedcba';
    for (const [row, rank] of [...ranks].entries())
      for (const [column, file] of [...files].entries()) {
        const square = squareSchema.parse(`${file}${rank}`);
        const projected = worldPosition(square, grid).project(camera);
        expect(projected.x, `${square} column`).toBeCloseTo((column - 4) / 5);
        expect(projected.y, `${square} row`).toBeCloseTo((4 - row) / 5);
      }
  },
);

it('uses the asset grid center and spacing with +X toward file 1 and +Z toward rank i', () => {
  const custom: PackManifest['board']['grid'] = {
    center: [12, 0.5, -8],
    fileStep: [2, 0, 0],
    rankStep: [0, 0, 3],
  };
  expect(worldPosition(squareSchema.parse('5e'), custom).toArray()).toEqual([
    12, 0.5, -8,
  ]);
  expect(worldPosition(squareSchema.parse('1i'), custom).toArray()).toEqual([
    20, 0.5, 4,
  ]);
  expect(worldPosition(squareSchema.parse('9a'), custom).toArray()).toEqual([
    4, 0.5, -20,
  ]);
});
