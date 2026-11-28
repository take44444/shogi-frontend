import { expect, it } from 'vitest';
import manifest from '../public/assets/packs/development-v1/manifest.json';
import { parsePack } from '../src/assets/manifest';

const base = new URL(
  'https://dojo.example/assets/packs/development-v1/manifest.json',
);
it('resolves the shipped complete glTF pack and exact material names', () => {
  const pack = parsePack(manifest, base);
  expect(pack.board.uri).toBe(
    'https://dojo.example/assets/packs/development-v1/models.gltf',
  );
  expect(pack.pieces.dragon.node).toBe('Piece');
  expect(pack.materials.BoardFinish?.baseColor).toBe(
    'https://dojo.example/assets/packs/development-v1/finish.png',
  );
});
it('allows HTTPS CDN resources without binding a pack to one directory', () => {
  const pack = parsePack(
    {
      ...manifest,
      board: { ...manifest.board, uri: 'https://cdn.example/boards/board.glb' },
    },
    base,
  );
  expect(pack.board.uri).toBe('https://cdn.example/boards/board.glb');
});
it.each([
  { ...manifest, schemaVersion: 2 },
  { ...manifest, pieces: { pawn: manifest.pieces.pawn } },
  { ...manifest, board: { ...manifest.board, scale: -1 } },
  { ...manifest, board: { ...manifest.board, yaw: Infinity } },
  { ...manifest, board: { ...manifest.board, uri: 'javascript:alert(1)' } },
  {
    ...manifest,
    board: { ...manifest.board, uri: 'http://cdn.example/model.gltf' },
  },
  {
    ...manifest,
    board: {
      ...manifest.board,
      uri: 'https://user:password@cdn.example/model.gltf',
    },
  },
  {
    ...manifest,
    board: {
      ...manifest.board,
      grid: { ...manifest.board.grid, fileStep: [-1, 0, 0] },
    },
  },
  { ...manifest, limits: { maxTextureSize: 8192, maxTriangles: 100000 } },
  { ...manifest, limits: { maxTextureSize: 1024, maxTriangles: 100001 } },
])('rejects an unsafe or incomplete asset contract %#', (invalid) => {
  expect(() => parsePack(invalid, base)).toThrow();
});
