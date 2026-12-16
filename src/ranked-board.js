import './ranked-board.css';
import { boardSquare, displaySquare, rankedPlacements, usiSquare } from './placements.js';

const HAND_PIECES = {
  rook: ['R', '飛', '飛車'],
  bishop: ['B', '角', '角行'],
  gold: ['G', '金', '金将'],
  silver: ['S', '銀', '銀将'],
  knight: ['N', '桂', '桂馬'],
  lance: ['L', '香', '香車'],
  pawn: ['P', '歩', '歩兵'],
};

function indexMoves(legalMoves, board, side) {
  const occupied = new Set(board.map(({ file, rank }) => boardSquare(file, rank)));
  const sources = new Map();
  for (const usi of legalMoves) {
    const source = usi.slice(0, 2);
    const destination = usi.slice(2, 4);
    if (!sources.has(source)) sources.set(source, new Map());
    const targets = sources.get(source);
    if (!targets.has(destination)) {
      targets.set(destination, { ...displaySquare(destination, side), capture: occupied.has(destination), moves: [] });
    }
    targets.get(destination).moves.push(usi);
  }
  return sources;
}

export function createRankedBoard(viewport, showLights) {
  const controls = document.createElement('div');
  controls.className = 'ranked-board-controls';
  controls.hidden = true;
  const handGroups = ['opponent', 'local'].map(relation => {
    const group = document.createElement('div');
    group.className = 'ranked-hand';
    group.dataset.relation = relation;
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', relation === 'local' ? '自分の持ち駒' : '相手の持ち駒');
    controls.append(group);
    return group;
  });
  const promotion = document.createElement('div');
  promotion.className = 'ranked-promotion';
  promotion.setAttribute('role', 'group');
  promotion.setAttribute('aria-label', '成りの選択');
  promotion.hidden = true;
  const promote = document.createElement('button');
  const retain = document.createElement('button');
  const cancel = document.createElement('button');
  for (const [button, label] of [[promote, '成る'], [retain, '成らない'], [cancel, '戻る']]) {
    button.type = 'button';
    button.textContent = label;
    promotion.append(button);
  }
  controls.append(promotion);
  viewport.append(controls);

  let board;
  let hand;
  let legalMoves;
  let side;
  let ready = false;
  let playable = false;
  let onMove;
  let sources = new Map();
  let selected = null;
  let hovered = null;
  let choices = null;
  let litTargets;

  function refreshLights() {
    const targets = ready ? sources.get(selected ?? hovered) : undefined;
    if (targets === litTargets) return;
    litTargets = targets;
    showLights(targets ? [...targets.values()].map(({ row, col, capture }) => ({ row, col, capture })) : []);
  }

  function select(source) {
    selected = source;
    for (const button of handGroups[1].querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.source === selected));
    }
    refreshLights();
  }

  function closePromotion() {
    promotion.hidden = true;
    choices = null;
  }

  function submit(move) {
    closePromotion();
    hovered = null;
    sources.clear();
    select(null);
    for (const button of handGroups[1].querySelectorAll('button')) button.disabled = true;
    onMove(move);
  }

  function drawHands() {
    for (const [index, group] of handGroups.entries()) {
      const local = index === 1;
      const counts = new Map(hand.filter(entry => (entry.player === side) === local).map(entry => [entry.piece, entry.count]));
      group.replaceChildren();
      for (const [kind, [code, glyph, name]] of Object.entries(HAND_PIECES)) {
        const count = counts.get(kind);
        if (!count) continue;
        const source = `${code}*`;
        const tile = document.createElement(local ? 'button' : 'span');
        tile.className = 'ranked-hand-piece';
        tile.setAttribute('aria-label', `${name}${count}枚`);
        const face = document.createElement('span');
        face.className = 'ranked-hand-face';
        face.textContent = glyph;
        const quantity = document.createElement('span');
        quantity.className = 'ranked-hand-count';
        quantity.textContent = count;
        tile.append(face, quantity);
        if (local) {
          tile.type = 'button';
          tile.dataset.source = source;
          tile.disabled = !sources.has(source);
          tile.setAttribute('aria-pressed', 'false');
          tile.addEventListener('click', () => {
            closePromotion();
            hovered = null;
            select(selected === source ? null : source);
          });
        }
        group.append(tile);
      }
    }
  }

  promote.addEventListener('click', () => submit(choices.find(move => move.endsWith('+'))));
  retain.addEventListener('click', () => submit(choices.find(move => !move.endsWith('+'))));
  cancel.addEventListener('click', closePromotion);
  promotion.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePromotion();
  });

  return {
    setPosition(snapshot, player, enabled, sendMove) {
      const placementsChanged = board !== snapshot.board || side !== player;
      const handsChanged = hand !== snapshot.hands || side !== player;
      const canPlay = enabled && snapshot.turn === player && !snapshot.result;
      const movesChanged = snapshot.legal_moves !== legalMoves;
      onMove = sendMove;
      board = snapshot.board;
      hand = snapshot.hands;
      legalMoves = snapshot.legal_moves;
      side = player;
      if (placementsChanged || handsChanged || playable !== canPlay || (canPlay && (movesChanged || sources.size === 0))) {
        playable = canPlay;
        sources = playable ? indexMoves(legalMoves, board, side) : new Map();
        hovered = null;
        closePromotion();
        drawHands();
        select(null);
      }
      return placementsChanged ? rankedPlacements(board, side) : null;
    },
    setReady(value) {
      ready = value;
      controls.hidden = !ready;
      if (!ready) {
        hovered = null;
        closePromotion();
        select(null);
      }
      refreshLights();
    },
    hoverSquare(square) {
      hovered = square ? usiSquare(square.row, square.col, side) : null;
      refreshLights();
    },
    selectSquare(square) {
      if (!ready || !playable || choices) return;
      const target = square ? usiSquare(square.row, square.col, side) : null;
      const moves = sources.get(selected)?.get(target)?.moves;
      if (moves?.length === 1) {
        submit(moves[0]);
      } else if (moves?.length === 2) {
        choices = moves;
        promotion.hidden = false;
        promote.focus();
      } else {
        select(target !== selected && sources.has(target) ? target : null);
      }
    },
  };
}
