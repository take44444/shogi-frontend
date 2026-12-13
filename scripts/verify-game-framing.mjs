import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const originalCamera = JSON.parse(await fs.readFile(new URL('./fixtures/match-camera.json', import.meta.url), 'utf8'));

export function assertOriginalCamera(snapshot, label) {
  for (const [key, value] of Object.entries(originalCamera)) assert.deepEqual(snapshot.camera[key], value, `${label}: original camera ${key} must remain exact`);
  assert.equal(snapshot.camera.zoom, 1, `${label}: original camera zoom`);
  assert.equal(snapshot.camera.view, null, `${label}: original camera has no view offset`);
}

export function assertGameFraming(snapshot, { left, top }, label) {
  assertOriginalCamera(snapshot, label);
  const { width, height } = snapshot.viewport;
  const scale = width / 1600;
  const board = snapshot.interactionSurfaces.find(surface => surface.name === 'board-playing-plane').polygon;
  const playingWidth = Math.max(...board.map(([x]) => x)) - Math.min(...board.map(([x]) => x));
  assert.ok(playingWidth / scale >= 820, `${label}: gameplay framing keeps a readable playing grid`);
  for (const mesh of snapshot.framedMeshes) {
    assert.ok(mesh.corners.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1), `${label}: ${mesh.name} stays inside the original gameplay view`);
  }
  assert.ok(snapshot.fitCorners.every(([x, y, z]) => Math.abs(x) < 1 && Math.abs(y) < 1 && Math.abs(z) < 1), `${label}: complete board, stands and pieces remain inside the original gameplay view`);
  for (const surface of snapshot.interactionSurfaces) {
    assert.ok(surface.polygon.every(([x, y]) => x >= left && x <= left + width && y >= top && y <= top + height), `${label}: complete ${surface.name} remains inside the gameplay view`);
  }
  const front = snapshot.boardFrontFace.polygon;
  const visibleFace = Math.min(top + height, Math.max(...front.map(([, y]) => y))) - Math.max(top, Math.min(...front.map(([, y]) => y)));
  assert.ok(visibleFace / scale >= 20, `${label}: top bevel and visible front face preserve the board's depth`);
}
