import assert from 'node:assert/strict';
import test from 'node:test';
import { Box3, Group, Vector3 } from 'three';
import { createPieceMotion } from '../src/piece-motion.js';
import { handPlacements, moveBetween, rankedPlacements } from '../src/placements.js';

const stands = {
  Black: new Box3(new Vector3(5, -1, 2), new Vector3(8, -0.4, 5)),
  White: new Box3(new Vector3(-8, -1, -5), new Vector3(-5, -0.4, -2)),
};

function assertStraight(piece, start, end) {
  const center = piece.localToWorld(new Vector3(0, 0.1, 0));
  const dx = (center.x - start.x) / (end.x - start.x);
  const dz = (center.z - start.z) / (end.z - start.z);
  assert.ok(Math.abs(dx - dz) < 1e-6, `horizontal progress differs: x=${dx}, z=${dz}`);
}

function setup(side) {
  const templates = new Map(['Pawn', 'Tokin', 'Horse', 'Bishop'].map(id => {
    const model = new Group();
    model.name = id;
    return [id, model];
  }));
  let landings = 0;
  const motion = createPieceMotion(templates, stands, () => landings++);
  let previous;
  return {
    pieces: motion.pieces,
    select: motion.select,
    animate: motion.animate,
    get landings() { return landings; },
    at: source => motion.pieces.children.find(piece => piece.userData.source === source),
    show(position, time) {
      const placements = [...rankedPlacements(position.board, side), ...handPlacements(position.hands, side)];
      motion.setPosition(placements, side === 'black' ? 'sente' : 'gote', moveBetween(previous, position), time);
      previous = position;
    },
  };
}

const initial = {
  turn: 'black', seq: '10', hands: [{ player: 'black', piece: 'bishop', count: 1 }],
  board: [
    { owner: 'black', file: 7, rank: 4, kind: 'pawn' },
    { owner: 'white', file: 7, rank: 3, kind: 'horse' },
  ],
};
const capture = {
  turn: 'white', seq: '11', last_move: '7d7c+',
  hands: [{ player: 'black', piece: 'bishop', count: 2 }],
  board: [{ owner: 'black', file: 7, rank: 3, kind: 'promoted_pawn' }],
};

test('selection lifts, reverses smoothly and lowers without a landing sound', () => {
  const board = setup('black');
  board.show(initial, 0);
  for (const source of ['7d', 'B*']) {
    const piece = board.at(source);
    const rest = piece.position.y;
    board.select(source, 0);
    board.animate(50);
    assert.ok(piece.position.y > rest);
    const height = piece.position.y;
    board.select(null, 50);
    board.animate(50);
    assert.equal(piece.position.y, height);
    board.animate(160);
    assert.equal(piece.position.y, rest);
  }
  assert.equal(board.landings, 0);
});

test('a normal move starts at the lifted height and lands once without turning over', () => {
  const board = setup('black');
  board.show({ ...initial, board: [{ ...initial.board[0], rank: 6 }, initial.board[1]] }, 0);
  board.select('7f', 0);
  board.animate(100);
  const lifted = board.at('7f').position.clone();
  board.show({
    ...initial, seq: '11', turn: 'white', last_move: '7f7e',
    board: [{ ...initial.board[0], rank: 5 }, initial.board[1]],
  }, 100);
  const pawn = board.at('7e');
  assert.ok(pawn.position.equals(lifted));
  board.animate(190);
  assert.equal(pawn.position.y, lifted.y);
  assert.ok(lifted.y > 0.45);
  assert.ok(lifted.z > pawn.position.z && pawn.position.z > 0);
  assert.equal(pawn.rotation.z, 0);
  assert.equal(board.landings, 0);
  board.animate(300);
  assert.equal(pawn.position.z, 0);
  assert.equal(board.landings, 1);
});

test('new games, sequence gaps and missing move endpoints show the latest position silently', () => {
  for (const change of [{ game_id: 'other' }, { seq: '13' }, { last_move: '6d7c+' }, { last_move: '7d6c+' }]) {
    const board = setup('black');
    board.show(initial, 0);
    board.show({ ...capture, ...change }, 10);
    assert.equal(board.at('7c').children[0].name, 'Tokin');
    board.animate(250);
    assert.equal(board.landings, 0);
  }
});

for (const side of ['black', 'white']) {
  test(`${side} view flips both pieces and transfers the unpromoted capture to its owner's stand`, () => {
    const board = setup(side);
    board.show(initial, 0);
    const stand = board.at('B*').position.clone();
    const origin = board.at('7d').position.clone();
    const destination = board.at('7c').position.clone();
    assert.equal(Math.sign(stand.x), side === 'black' ? 1 : -1);
    board.show(capture, 0);
    const pawn = board.at('7c');
    const horse = board.at('B*');
    assert.equal(pawn.children[0].name, 'Pawn');
    assert.equal(horse.children[0].name, 'Horse');
    assert.ok(pawn.position.distanceTo(origin) < 1e-6);
    assert.ok(horse.position.distanceTo(destination) < 1e-6);
    board.animate(48);
    const fraction = (pawn.position.z - origin.z) / (destination.z - origin.z);
    assert.ok(fraction > 0 && fraction < 0.25);
    assert.ok(pawn.rotation.z > 0 && horse.rotation.z > 0);
    assert.ok(horse.rotation.y > 0 && horse.rotation.y < Math.PI);
    assert.ok(board.pieces.children.some(piece => piece.position.equals(stand)));
    for (let ms = 50; ms < 140; ms += 5) {
      board.animate(ms);
      assertStraight(horse, destination, stand);
    }
    board.animate(140);
    assert.equal(pawn.children[0].name, 'Tokin');
    assert.equal(horse.children[0].name, 'Bishop');
    assert.equal(board.landings, 0);
    board.animate(220);
    board.animate(250);
    assert.equal(board.landings, 1);
    assert.equal(board.pieces.children.length, 2);
    assert.ok(pawn.position.distanceTo(destination) < 1e-6);
    assert.ok(horse.position.distanceTo(stand) < 1e-6);
    assert.equal(horse.rotation.y, side === 'black' ? 0 : Math.PI);
    assert.equal(horse.rotation.z, 0);
  });

  test(`${side} view drops from the correct stand and keeps the remaining piece`, () => {
    const board = setup(side);
    const before = { ...capture, turn: 'black', seq: '12', hands: [...capture.hands, { player: 'white', piece: 'bishop', count: 1 }] };
    board.show(before, 0);
    const stand = board.at('B*').position.clone();
    if (side === 'black') {
      board.select('B*', 0);
      board.animate(100);
    }
    const start = board.at('B*').position.clone();
    const after = {
      turn: 'white', seq: '13', last_move: 'B*5e',
      board: [...before.board, { owner: 'black', kind: 'bishop', file: 5, rank: 5 }],
      hands: [initial.hands[0], before.hands[1]],
    };
    board.show(after, 100);
    const bishop = board.at('5e');
    assert.ok(bishop.position.equals(start));
    board.animate(200);
    if (side === 'black') assert.equal(bishop.position.y, start.y);
    assertStraight(bishop, start, new Vector3());
    assert.ok(Math.abs(bishop.position.x) < Math.abs(stand.x) && bishop.position.x !== 0);
    assert.ok(bishop.position.y > 0.3);
    assert.ok(board.at('B*').position.equals(stand));
    board.animate(205, true);
    assert.equal(bishop.position.x, 0);
    assert.equal(bishop.position.z, 0);
    board.show(after, 210);
    board.show({ ...after, seq: '17' }, 220);
    assert.equal(board.landings, 1);
  });
}

test('a quick reply finishes the previous move once, then plays the other side’s drop', () => {
  const board = setup('white');
  const hands = [{ player: 'white', piece: 'bishop', count: 1 }];
  board.show({ ...initial, hands }, 0);
  const stand = board.at('B*').position.clone();
  const reply = {
    turn: 'white', seq: '11', last_move: '7d7c', hands: [...hands, initial.hands[0]],
    board: [{ owner: 'black', file: 7, rank: 3, kind: 'pawn' }],
  };
  board.show(reply, 0);
  board.animate(40);
  board.select('B*', 40);
  board.animate(80);
  assert.equal(board.landings, 0);
  board.show({
    turn: 'black', seq: '12', last_move: 'B*5e', hands: [initial.hands[0]],
    board: [...reply.board, { owner: 'white', file: 5, rank: 5, kind: 'bishop' }],
  }, 80);
  assert.equal(board.landings, 1);
  assert.ok(board.at('5e').position.y > stand.y);
  assert.equal(board.at('5e').position.x, stand.x);
  board.animate(300);
  assert.equal(board.landings, 2);
  assert.equal(board.at('5e').rotation.y, 0);
  assert.equal(board.at('B*').rotation.y, Math.PI);
});
