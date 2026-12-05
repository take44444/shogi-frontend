import './style.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements, reviewPlacements, labels } from './placements.js';

const layout = document.querySelector('#layout');
const pieceSelect = document.querySelector('#piece');
const promotion = document.querySelector('#promotion');
const reset = document.querySelector('#reset');
const loading = document.querySelector('#loading');
const selection = document.querySelector('#selection');
let selected = null;
let placements = [];

try {
  const game = await createGameScene(document.querySelector('canvas'), piece => {
    selected = piece;
    selection.textContent = piece ? `${piece.side === 'sente' ? '先手' : '後手'} · ${labels[piece.id]} · ${piece.id}` : '盤上の駒を選択してください';
    pieceSelect.value = piece ? String(piece.index) : '';
    promotion.disabled = !piece || !counterpart(piece.id);
  });
  function counterpart(id) {
    return game.manifest.pieces.find(piece => piece.id === id)?.promotion || game.manifest.pieces.find(piece => piece.promotion === id)?.id;
  }
  function updateOptions() {
    pieceSelect.replaceChildren(new Option('盤上から選択', ''), ...placements.map((piece, index) => new Option(`${piece.side === 'sente' ? '先手' : '後手'} ${labels[piece.id]} (${9 - piece.col}筋${piece.row + 1}段)`, index)));
  }
  function setLayout() {
    placements = layout.value === 'review' ? reviewPlacements() : initialPlacements();
    updateOptions();
    game.setPlacements(placements);
  }
  layout.addEventListener('change', setLayout);
  pieceSelect.addEventListener('change', () => game.select(pieceSelect.value === '' ? null : Number(pieceSelect.value)));
  promotion.addEventListener('click', () => {
    if (!selected) return;
    const index = selected.index;
    placements[index] = { ...placements[index], id: counterpart(selected.id) };
    updateOptions();
    game.setPlacements(placements);
    game.select(index);
  });
  reset.addEventListener('click', () => { game.resetCamera(); });
  setLayout();
  layout.disabled = pieceSelect.disabled = reset.disabled = false;
  loading.hidden = true;
  window.gameReview = { snapshot: () => game.snapshot() };
} catch (error) {
  console.error(error);
  loading.textContent = `表示できませんでした。${error.message}。ページを再読み込みして確認してください。`;
  loading.setAttribute('role', 'alert');
}
