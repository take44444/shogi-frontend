import './ranked-board.css';
import { boardSquare, displaySquare, handPlacements, moveBetween, rankedPlacements, usiSquare } from './placements.js';
import { playOneShot } from './sound.js';
import hoverSound from '../assets-src/audio/koma_hover.mp3';
import promotionSound from '../assets-src/audio/nari_choice.mp3';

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

export function createRankedBoard(viewport, showLights, liftSource, projectPlacement) {
  const hoverAudio = new Audio(hoverSound);
  hoverAudio.preload = 'auto';
  const promotionAudio = new Audio(promotionSound);
  promotionAudio.preload = 'auto';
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
  cancel.className = 'dialog-button-copper';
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
  let promotionTarget = null;
  let litTargets;

  function refreshLights() {
    const targets = ready ? sources.get(selected ?? hovered) : undefined;
    if (targets === litTargets) return;
    litTargets = targets;
    showLights(targets ? [...targets.values()].map(({ row, col, capture }) => ({ row, col, capture })) : []);
  }

  function hover(source) {
    if (hovered === source) return;
    hovered = source;
    refreshLights();
    if (ready && selected === null && sources.has(source)) playOneShot(hoverAudio);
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
    promotionTarget = null;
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

  function positionControls() {
    for (const [hand, tile] of handButtons) {
      const { x, y } = projectPlacement(hand);
      tile.style.left = `${(1 + x) * 50}%`;
      tile.style.top = `${(1 - y) * 50}%`;
    }
    if (!promotionTarget) return;
    const { row, col } = promotionTarget;
    const below = row <= 4;
    const edgeRow = row + (below ? 0.5 : -0.5);
    const { x, y } = projectPlacement({ row: edgeRow, col });
    const { width, height } = controls.getBoundingClientRect();
    const { offsetWidth: panelWidth, offsetHeight: panelHeight } = promotion;
    const boardLeft = (1 + projectPlacement({ row: edgeRow, col: -0.5 }).x) * width / 2;
    const boardRight = (1 + projectPlacement({ row: edgeRow, col: 8.5 }).x) * width / 2;
    const fitsBoard = boardRight - boardLeft >= panelWidth;
    const left = ((1 + x) * width - panelWidth) / 2;
    const edge = (1 - y) * height / 2;
    const gap = 6;
    const minLeft = fitsBoard ? boardLeft : 5;
    const maxLeft = (fitsBoard ? boardRight : width - 5) - panelWidth;
    promotion.style.left = `${Math.max(minLeft, Math.min(left, maxLeft))}px`;
    promotion.style.top = `${below ? edge + gap : edge - gap - panelHeight}px`;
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
          if (event.pointerType !== 'touch') hover(source);
        });
        tile.addEventListener('pointerleave', () => hover(null));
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
    positionControls();
  }

  for (const [button, promoteMove] of [[promote, true], [retain, false]]) {
    button.addEventListener('click', () => {
      if (promotionTarget) submit(promotionTarget.moves.find(move => move.endsWith('+') === promoteMove));
    });
  }
  cancel.addEventListener('click', closePromotion);
  promotion.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePromotion();
  });

  return {
    positionControls,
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
      hover(square ? usiSquare(square.row, square.col, side) : null);
    },
    selectSquare(square) {
      if (!ready || !playable || promotionTarget) return;
      const squareId = square ? usiSquare(square.row, square.col, side) : null;
      const target = sources.get(selected)?.get(squareId);
      if (target?.moves.length === 1) {
        submit(target.moves[0]);
      } else if (target?.moves.length === 2) {
        promotionTarget = target;
        promotion.hidden = false;
        promotion.inert = false;
        positionControls();
        promote.focus();
        playOneShot(promotionAudio);
      } else {
        select(squareId !== selected && sources.has(squareId) ? squareId : null);
      }
    },
  };
}
