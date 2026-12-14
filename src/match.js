import './match.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';
import { fitStage } from './stage-layout.js';
import { createMatchClock } from './match-clock.js';

const surface = document.querySelector('.match-surface');
const shell = document.querySelector('.stage-shell');
fitStage(surface, shell);
window.addEventListener('resize', () => fitStage(surface, shell));

const clock = createMatchClock(document.querySelector('.match-stage'));
const loading = document.querySelector('#loading');
const resign = document.querySelector('#resign');
const dialog = document.querySelector('dialog');
const status = document.querySelector('#match-status');
const skipIntro = document.querySelector('#skip-intro');
const matchControls = [...document.querySelectorAll('.player-card, .match-operation')];
let state = 'preview';
let game;
function updateIntro(intro) {
  const active = intro.status !== 'complete';
  for (const node of matchControls) { node.hidden = active; node.inert = active; }
  skipIntro.hidden = !active;
  resign.disabled = active || state === 'resigned';
  if (!active && state === 'preview') clock.start();
  else clock.pause();
  if (!active && document.activeElement === skipIntro) resign.focus();
}
updateIntro({ status: 'paused' });

resign.addEventListener('click', () => { clock.pause(); dialog.showModal(); });
dialog.addEventListener('close', () => {
  if (dialog.returnValue !== 'resign') { clock.start(); return; }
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
  window.matchPreview = { intro: game.intro, sampleFloor: () => game.sampleFloor(matchControls.map(node => node.getBoundingClientRect())), setWarmLightsEnabled: game.setWarmLightsEnabled, setFloorSpecularEnabled: game.setFloorSpecularEnabled, setFloorReflectionEnabled: game.setFloorReflectionEnabled, snapshot: () => ({ ...game.snapshot(), state }) };
} catch (error) {
  skipIntro.hidden = true;
  console.error(error);
  loading.textContent = `表示できませんでした。${error.message}。ページを再読み込みして確認してください。`;
  loading.setAttribute('role', 'alert');
}
