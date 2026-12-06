import './match.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';

const stage = document.querySelector('.match-stage');
const shell = document.querySelector('.stage-shell');
function fitStage() {
  stage.style.setProperty('--stage-scale', Math.min(shell.clientWidth / 1600, shell.clientHeight / 900));
}
fitStage();
window.addEventListener('resize', fitStage);

const players = {
  sente: { name: '桜庭 こはる', rank: '初段', time: '10:00' },
  gote: { name: '月城 しおん', rank: '二段', time: '10:00' },
};
const loading = document.querySelector('#loading');
const resign = document.querySelector('#resign');
const dialog = document.querySelector('dialog');
const status = document.querySelector('#match-status');
const skipIntro = document.querySelector('#skip-intro');
const matchControls = [...document.querySelectorAll('.player-card, .match-title, .match-operation')];
let state = 'preview';
function updateIntro(intro) {
  const active = intro.status !== 'complete';
  for (const node of matchControls) { node.hidden = active; node.inert = active; }
  skipIntro.hidden = !active;
  resign.disabled = active || state === 'resigned';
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
  await Promise.all([...document.querySelectorAll('.portrait img')].map(image => image.decode()));
  const game = await createGameScene(document.querySelector('canvas'), () => {}, { theme: 'terrace', intro: true, onIntroChange: updateIntro });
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
