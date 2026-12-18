import { Group, MathUtils, Vector3 } from 'three';
import { CELL_DEPTH } from './placements.js';

const { lerp, smoothstep } = MathUtils;
const LIFT_MS = 95;
const MOVE_MS = 190;
const HALF_THICKNESS = 0.1;

export function createPieceMotion(templates, stands, onLand) {
  const pieces = new Group();
  const lifts = new Map();
  let selected;
  let flight;

  function point(placement) {
    if (placement.slot === undefined) {
      return new Vector3(placement.col - 4, 0.025, (placement.row - 4) * CELL_DEPTH);
    }
    const { min, max } = placement.local ? stands.Black : stands.White;
    const slot = placement.local ? placement.slot : 8 - placement.slot;
    return new Vector3(
      lerp(min.x, max.x, (slot % 3 + 0.5) / 3),
      max.y + 0.002,
      lerp(min.z, max.z, (Math.floor(slot / 3) + 0.5) / 3),
    );
  }

  function select(source, now) {
    if (selected) lifts.set(selected, { start: now, from: selected.position.y, to: point(selected.userData).y });
    selected = source && pieces.children.find(piece => piece.userData.source === source && piece.userData.local !== false);
    if (selected) lifts.set(selected, { start: now, from: selected.position.y, to: point(selected.userData).y + 0.23 });
  }

  function travel(from, to) {
    const flip = from.userData.id !== to.userData.id;
    return {
      piece: to, start: from.position.clone(), end: to.position.clone(),
      startYaw: from.rotation.y, endYaw: to.rotation.y,
      toStand: Boolean(to.userData.count), fromStand: Boolean(from.userData.count),
      front: flip ? from.children[0] : null,
      back: to.children[0],
    };
  }

  function routeAroundPlayerCard(position, board, stand, t) {
    position.z = lerp(board.z, stand.z, smoothstep(t, 0, 0.5));
    position.x = lerp(board.x, stand.x, smoothstep(t, 0.35, 0.85));
  }

  function pose({ piece, start, end, startYaw, endYaw, toStand, fromStand, front, back }, t) {
    const u = smoothstep(t, fromStand ? 0.15 : 0, toStand ? 0.85 : 1);
    const arc = fromStand || toStand ? 0.95 : front ? 0.72 : 0.36;
    piece.position.lerpVectors(start, end, u);
    if (toStand) routeAroundPlayerCard(piece.position, start, end, t);
    if (fromStand) routeAroundPlayerCard(piece.position, end, start, 1 - t);
    piece.position.y += arc * 4 * t * (1 - t);
    piece.rotation.y = lerp(startYaw, endYaw, u);
    if (front) {
      const model = u < 0.5 ? front : back;
      if (piece.children[0] !== model) piece.clear().add(model);
      piece.rotation.z = Math.PI * (model === front ? u : u - 1);
      piece.position.y += HALF_THICKNESS;
      piece.translateY(-HALF_THICKNESS);
    }
  }

  function land() {
    for (const path of flight.paths) pose(path, 1);
    flight.stack?.removeFromParent();
    flight = undefined;
    onLand();
  }

  function startMove(previous, move, now) {
    const target = pieces.children.find(piece => piece.userData.source === move.to);
    if (!target) return;
    const owner = target.userData.side;
    const source = previous.find(piece => piece.userData.source === move.from && piece.userData.side === owner);
    const captured = previous.find(piece => piece.userData.source === move.to);
    if (!source || Boolean(captured) !== Boolean(move.capture)) return;
    const paths = [travel(source, target)];
    let stack;
    if (captured) {
      const stand = pieces.children.find(({ userData }) =>
        userData.count && userData.side === owner && userData.id === move.capture);
      if (!stand) return;
      paths.push(travel(captured, stand));
      if (stand.userData.count > 1) {
        stack = stand.clone();
        pieces.add(stack);
      }
    }
    flight = { start: now, paths, stack };
    for (const path of paths) pose(path, 0);
  }

  function setPosition(placements, nearSide, move, now) {
    if (flight) land();
    lifts.clear();
    selected = undefined;
    const previous = [...pieces.children];
    pieces.clear();
    for (const placement of placements) {
      const template = templates.get(placement.id);
      if (!template) throw new Error(`不明な駒: ${placement.id}`);
      const piece = new Group();
      piece.add(template.clone(true));
      piece.position.copy(point(placement));
      piece.rotation.y = placement.side === nearSide ? 0 : Math.PI;
      piece.userData = placement;
      pieces.add(piece);
    }
    if (move) startMove(previous, move, now);
    pieces.updateMatrixWorld(true);
  }

  function animate(now, reduced) {
    for (const [piece, lift] of lifts) {
      const progress = reduced ? 1 : smoothstep(now - lift.start, 0, LIFT_MS);
      piece.position.y = lerp(lift.from, lift.to, progress);
      if (progress === 1) lifts.delete(piece);
    }
    if (flight) {
      const t = Math.max(0, (now - flight.start) / MOVE_MS);
      if (reduced || t >= 1) land();
      else for (const path of flight.paths) pose(path, t);
    }
  }

  return { pieces, point, setPosition, select, animate, get moving() { return Boolean(flight || lifts.size); } };
}
