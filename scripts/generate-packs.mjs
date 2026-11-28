import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { BoxGeometry, ExtrudeGeometry, Shape } from 'three';

const kinds = [
  'pawn',
  'lance',
  'knight',
  'silver',
  'gold',
  'bishop',
  'rook',
  'king',
  'promoted_pawn',
  'promoted_lance',
  'promoted_knight',
  'promoted_silver',
  'horse',
  'dragon',
];
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const name = Buffer.from(type);
  const header = Buffer.alloc(4);
  header.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([header, name, data, crc]);
}
function png(jade) {
  const rows = [];
  for (let y = 0; y < 64; y++) {
    const row = Buffer.alloc(64 * 3 + 1);
    for (let x = 0; x < 64; x++) {
      const grain = Math.round(
        Math.sin(x * 0.7 + Math.sin(y * 0.12)) * 7 +
          Math.sin(x * 2.1 + y * 0.03) * 3,
      );
      const color = jade
        ? [88 + grain, 134 + grain, 124 + grain]
        : [194 + grain, 155 + grain, 90 + grain];
      for (let c = 0; c < 3; c++) row[1 + x * 3 + c] = color[c];
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(64);
  ihdr.writeUInt32BE(64, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
for (const jade of [false, true]) {
  const directory = `public/assets/packs/${jade ? 'jade-v1' : 'development-v1'}`;
  mkdirSync(directory, { recursive: true });
  const board = new BoxGeometry(10, 0.24, 10);
  board.translate(0, -0.12, 0);
  const shape = new Shape();
  shape.moveTo(0, 0.46);
  shape.lineTo(0.33, 0.28);
  shape.lineTo(jade ? 0.43 : 0.4, -0.42);
  shape.lineTo(jade ? -0.43 : -0.4, -0.42);
  shape.lineTo(-0.33, 0.28);
  shape.closePath();
  const piece = new ExtrudeGeometry(shape, {
    depth: jade ? 0.2 : 0.14,
    bevelEnabled: false,
  });
  piece.rotateX(-Math.PI / 2);
  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  let offset = 0;
  function attribute(array, type) {
    const buffer = Buffer.from(
      array.buffer,
      array.byteOffset,
      array.byteLength,
    );
    const view = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: buffer.length,
    });
    chunks.push(buffer);
    offset += buffer.length;
    const itemSize = type === 'VEC3' ? 3 : 2;
    const values = Array.from(array);
    const min = Array.from({ length: itemSize }, (_, i) =>
      Math.min(...values.filter((_, index) => index % itemSize === i)),
    );
    const max = Array.from({ length: itemSize }, (_, i) =>
      Math.max(...values.filter((_, index) => index % itemSize === i)),
    );
    const accessor = accessors.length;
    accessors.push({
      bufferView: view,
      componentType: 5126,
      count: array.length / itemSize,
      type,
      min,
      max,
    });
    return accessor;
  }
  const meshes = [board, piece].map((geometry, index) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    return {
      primitives: [
        {
          attributes: {
            POSITION: attribute(g.getAttribute('position').array, 'VEC3'),
            NORMAL: attribute(g.getAttribute('normal').array, 'VEC3'),
            TEXCOORD_0: attribute(g.getAttribute('uv').array, 'VEC2'),
          },
          material: index,
        },
      ],
    };
  });
  const gltf = {
    asset: { version: '2.0', generator: 'Moonlit fixture generator' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'Board', mesh: 0 },
      { name: 'Piece', mesh: 1 },
    ],
    meshes,
    materials: [
      {
        name: 'BoardFinish',
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0,
          roughnessFactor: 0.85,
        },
      },
      {
        name: 'PieceFinish',
        pbrMetallicRoughness: {
          baseColorFactor: jade ? [0.86, 1, 0.94, 1] : [1, 0.97, 0.78, 1],
          metallicFactor: 0,
          roughnessFactor: 0.55,
        },
      },
    ],
    buffers: [{ uri: 'models.bin', byteLength: offset }],
    bufferViews,
    accessors,
  };
  const model = { uri: 'models.gltf', node: 'Piece', scale: 1, yaw: 0 };
  const manifest = {
    schemaVersion: 1,
    id: jade ? 'jade' : 'development',
    revision: '1',
    board: {
      ...model,
      node: 'Board',
      grid: { center: [0, 0.025, 0], fileStep: [1, 0, 0], rankStep: [0, 0, 1] },
    },
    pieces: Object.fromEntries(kinds.map((kind) => [kind, model])),
    materials: {
      BoardFinish: { baseColor: 'finish.png' },
      PieceFinish: { baseColor: 'finish.png' },
    },
    limits: { maxTextureSize: 1024, maxTriangles: 100000 },
  };
  writeFileSync(
    `${directory}/models.gltf`,
    JSON.stringify(gltf, null, 2) + '\n',
  );
  writeFileSync(`${directory}/models.bin`, Buffer.concat(chunks));
  writeFileSync(`${directory}/finish.png`, png(jade));
  writeFileSync(
    `${directory}/manifest.json`,
    JSON.stringify(manifest, null, 2) + '\n',
  );
  board.dispose();
  piece.dispose();
}
