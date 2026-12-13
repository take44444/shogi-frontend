import './match.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';
import { fitStage } from './stage-layout.js';

const surface = document.querySelector('.match-surface');
const shell = document.querySelector('.stage-shell');
fitStage(surface, shell);
window.addEventListener('resize', () => fitStage(surface, shell));

const players = {
  sente: { name: '桜庭 こはる', rank: '初段', time: '10:00' },
  gote: { name: '月城 しおん', rank: '二段', time: '10:00' },
};
const playerFramePlacement = {
  sente: { vertical: 'above', horizontal: 'right', gap: 24 },
  gote: { vertical: 'below', horizontal: 'left', gap: 16 },
};
const loading = document.querySelector('#loading');
const resign = document.querySelector('#resign');
const dialog = document.querySelector('dialog');
const status = document.querySelector('#match-status');
const skipIntro = document.querySelector('#skip-intro');
const matchControls = [...document.querySelectorAll('.player-card, .match-operation')];
let state = 'preview';
let game;
function placePlayerFrames() {
  if (!game || game.intro.snapshot().status !== 'complete') return;
  const stage = document.querySelector('.match-stage').getBoundingClientRect();
  const scale = stage.width / 1600;
  const snapshot = game.snapshot();
  for (const binding of snapshot.standAlignment) {
    const stand = snapshot.interactionSurfaces.find(surface => surface.name === `Stand_${binding.assetSide}_Top_Blockout`);
    const ys = stand.polygon.map(([, y]) => (y - stage.top) / scale);
    const card = document.querySelector(`[data-side="${binding.side}"]`);
    const placement = playerFramePlacement[binding.side];
    card.style.left = `${placement.horizontal === 'left' ? 8 : stage.width / scale - card.offsetWidth - 8}px`;
    card.style.top = `${placement.vertical === 'below' ? Math.max(...ys) + placement.gap : Math.min(...ys) - placement.gap - card.offsetHeight}px`;
  }
}
window.addEventListener('resize', () => requestAnimationFrame(placePlayerFrames));
function updateIntro(intro) {
  const active = intro.status !== 'complete';
  for (const node of matchControls) { node.hidden = active; node.inert = active; }
  skipIntro.hidden = !active;
  resign.disabled = active || state === 'resigned';
  if (!active) placePlayerFrames();
  if (!active && document.activeElement === skipIntro) resign.focus();
}
updateIntro({ status: 'paused' });

for (const [side, player] of Object.entries(players)) {
  const card = document.querySelector(`[data-side="${side}"]`);
  for (const field of ['name', 'rank', 'time']) card.querySelector(`[data-${field}]`).textContent = player[field];
}
resign.addEventListener('click', () => dialog.showModal());
dialog.addEventListener('close', () => {
  if (dialog.returnValue !== 'resign') return;
  state = 'resigned';
  status.textContent = '投了しました · プレビュー終了';
  resign.disabled = true;
  status.tabIndex = -1;
  status.focus();
});

try {
  game = await createGameScene(document.querySelector('canvas'), { intro: true, onIntroChange: updateIntro });
  game.setPlacements(initialPlacements());
  loading.hidden = true;
  skipIntro.addEventListener('click', () => game.intro.skip());
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) game.intro.skip();
  else game.intro.play();
  window.matchPreview = { intro: game.intro, sampleFloor: () => game.sampleFloor(matchControls.map(node => node.getBoundingClientRect())), setWarmLightsEnabled: game.setWarmLightsEnabled, setFloorSpecularEnabled: game.setFloorSpecularEnabled, snapshot: () => ({ ...game.snapshot(), state }) };
} catch (error) {
  skipIntro.hidden = true;
  console.error(error);
  loading.textContent = `表示できませんでした。${error.message}。ページを再読み込みして確認してください。`;
  loading.setAttribute('role', 'alert');
}
