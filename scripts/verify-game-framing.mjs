import assert from 'node:assert/strict';

export function assertGameFraming(snapshot, { left, top }, label) {
  const { width, height } = snapshot.viewport;
  const scale = width / 1600;
  const board = snapshot.interactionSurfaces.find(surface => surface.name === 'board-playing-plane').polygon;
  const playingWidth = Math.max(...board.map(([x]) => x)) - Math.min(...board.map(([x]) => x));
  assert.ok(playingWidth / scale >= 600, `${label}: gameplay framing keeps a readable playing grid`);
  for (const mesh of snapshot.framedMeshes) {
    assert.ok(mesh.corners.every(([x, y, z]) => Math.abs(x) < .985 && y < .985 && Math.abs(z) < 1), `${label}: ${mesh.name} stays inside the horizontal, top and depth boundaries`);
    const lowerSupport = /^(Board_Blockout$|Board_Foot_|Stand_(White|Black)_(Leg_|Stretcher_))/.test(mesh.name);
    if (!lowerSupport) assert.ok(mesh.corners.every(([, y]) => y > -.985), `${label}: ${mesh.name} must remain above the lower edge`);
  }
  assert.ok(snapshot.fitCorners.every(([x, y, z]) => Math.abs(x) < 1 && y < 1 && Math.abs(z) < 1), `${label}: geometry may crop only below the gameplay view`);
  for (const surface of snapshot.interactionSurfaces) {
    assert.ok(surface.polygon.every(([x, y]) => x >= left && x <= left + width && y >= top && y <= top + height), `${label}: complete ${surface.name} remains inside the gameplay view`);
  }
  const front = snapshot.boardFrontFace.polygon;
  const visibleFace = Math.min(top + height, Math.max(...front.map(([, y]) => y))) - Math.max(top, Math.min(...front.map(([, y]) => y)));
  assert.ok(visibleFace / scale >= 20, `${label}: top bevel and visible front face preserve the board's depth`);
}
