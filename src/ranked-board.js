import './ranked-board.css';
import { boardSquare, displaySquare, handPlacements, moveBetween, rankedPlacements, usiSquare } from './placements.js';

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

export function createRankedBoard(viewport, showLights, liftSource, projectHand) {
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
  promotion.className = 'match-dialog ranked-promotion';
  promotion.setAttribute('role', 'group');
  promotion.setAttribute('aria-label', '成りの選択');
  promotion.hidden = true;
  promotion.inert = true;
  const actions = document.createElement('div');
  actions.className = 'dialog-frame dialog-actions';
  const promote = document.createElement('button');
  const retain = document.createElement('button');
  const cancel = document.createElement('button');
  for (const [button, label] of [[promote, '成る'], [retain, '成らない'], [cancel, 'キャンセル']]) {
    button.type = 'button';
    button.textContent = label;
    actions.append(button);
  }
  promotion.append(actions);
  controls.append(promotion);
  viewport.append(controls);

  let position;
  let hands = [];
  const handButtons = new Map();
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
    if (selected !== source) liftSource(source);
    selected = source;
    for (const button of handGroups[1].querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.source === selected));
    }
    refreshLights();
  }

  function closePromotion() {
    choices = null;
    promotion.inert = true;
    promotion.hidden = true;
  }

  function submit(move) {
    closePromotion();
    hovered = null;
    playable = false;
    if (onMove(move) === false) {
      playable = true;
      select(null);
      return;
    }
    sources.clear();
    refreshLights();
    for (const button of handGroups[1].querySelectorAll('button')) button.disabled = true;
  }

  function positionHands() {
    for (const [hand, tile] of handButtons) {
      const { x, y } = projectHand(hand);
      tile.style.left = `${(1 + x) * 50}%`;
      tile.style.top = `${(1 - y) * 50}%`;
    }
  }

  function drawHands() {
    for (const group of handGroups) group.replaceChildren();
    handButtons.clear();
    for (const hand of hands) {
      const { local, name, count, source } = hand;
      const tile = document.createElement(local ? 'button' : 'span');
      tile.className = 'ranked-hand-piece';
      handButtons.set(hand, tile);
      tile.setAttribute('aria-label', `${name}${count}枚`);
      if (count > 1) {
        const quantity = document.createElement('span');
        quantity.className = 'ranked-hand-count';
        quantity.setAttribute('aria-hidden', 'true');
        quantity.textContent = count;
        tile.append(quantity);
      }
      if (local) {
        tile.type = 'button';
        tile.dataset.source = source;
        tile.disabled = !sources.has(source);
        tile.setAttribute('aria-pressed', 'false');
        tile.addEventListener('pointerenter', event => {
          if (event.pointerType === 'touch') return;
          hovered = source;
          refreshLights();
        });
        tile.addEventListener('pointerleave', () => {
          hovered = null;
          refreshLights();
        });
        tile.addEventListener('click', () => {
          closePromotion();
          hovered = null;
          select(selected === source ? null : source);
        });
      } else {
        tile.setAttribute('role', 'img');
      }
      handGroups[local ? 1 : 0].append(tile);
    }
    positionHands();
  }

  for (const [button, promoteMove] of [[promote, true], [retain, false]]) {
    button.addEventListener('click', () => {
      if (choices) submit(choices.find(move => move.endsWith('+') === promoteMove));
    });
  }
  cancel.addEventListener('click', closePromotion);
  promotion.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePromotion();
  });

  return {
    positionHands,
    setPosition(snapshot, player, enabled, sendMove) {
      const { board, hands: counts, legal_moves: legalMoves } = snapshot;
      const changed = position?.board !== board || position.hands !== counts || side !== player;
      const canPlay = enabled && snapshot.turn === player && !snapshot.result;
      const movesChanged = position?.legal_moves !== legalMoves;
      const move = changed && side === player ? moveBetween(position, snapshot) : null;
      onMove = sendMove;
      position = snapshot;
      side = player;
      if (changed) hands = handPlacements(counts, side);
      if (changed || playable !== canPlay || (canPlay && movesChanged) || (selected && snapshot.result)) {
        playable = canPlay;
        sources = playable ? indexMoves(legalMoves, board, side) : new Map();
        hovered = null;
        closePromotion();
        drawHands();
        select(null);
      }
      return changed ? { placements: [...rankedPlacements(board, side), ...hands], move } : null;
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
        promotion.inert = false;
        promote.focus();
      } else {
        select(target !== selected && sources.has(target) ? target : null);
      }
    },
  };
}
