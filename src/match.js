import './match.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';
import { fitStage } from './stage-layout.js';
import { createMatchClock } from './match-clock.js';
import { waitForMatchStart } from './match-readiness.js';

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
const viewport = document.querySelector('#viewport');
const readinessStatus = document.querySelector('.match-readiness [role=status]');
const readinessSignal = document.querySelector('.readiness-signal');
const matchStart = document.querySelector('.match-start');
const matchStartStatus = matchStart.querySelector('[role=status]');
const matchStartDuration = 975;
matchStart.style.setProperty('--match-start-duration', `${matchStartDuration}ms`);
const matchControls = [...document.querySelectorAll('.player-card, .match-operation')];
const ticketId = new URLSearchParams(location.search).get('ticket_id')?.toLowerCase() ?? null;
let state = 'intro';
let introComplete = false;
let game;

function renderMatch() {
  const active = introComplete && state === 'active';
  const waiting = introComplete && state === 'waiting';
  const failed = introComplete && state === 'failure';
  const focusResign = active && document.activeElement === skipIntro;
  for (const node of matchControls) { node.hidden = !introComplete; node.inert = !introComplete; }
  skipIntro.hidden = introComplete;
  viewport.inert = !introComplete || waiting || failed;
  resign.disabled = !active;
  readinessSignal.hidden = !waiting;
  readinessStatus.textContent = waiting ? '相手の準備を待っています' : failed ? '対局を開始できませんでした' : '';
  if (!active) matchStartStatus.textContent = '';
  if (active && !dialog.open) clock.start();
  else clock.pause();
  if (focusResign) resign.focus();
}

function updateIntro(intro) {
  const complete = intro.status === 'complete';
  if (introComplete === complete) return;
  introComplete = complete;
  if (complete && state === 'intro') {
    state = ticketId === null ? 'active' : 'waiting';
    if (state === 'waiting') {
      waitForMatchStart(ticketId).then(playing => {
        state = playing ? 'active' : 'failure';
        renderMatch();
        if (playing && introComplete) {
          matchStartStatus.textContent = '対局開始';
          setTimeout(() => { matchStartStatus.textContent = ''; }, matchStartDuration);
        }
      });
    }
  }
  renderMatch();
}
renderMatch();

resign.addEventListener('click', () => { clock.pause(); dialog.showModal(); });
dialog.addEventListener('close', () => {
  if (dialog.returnValue !== 'resign') { renderMatch(); return; }
  state = 'resigned';
  game.disableMoveLight();
  status.textContent = '投了しました';
  renderMatch();
  status.tabIndex = -1;
  status.focus();
});

try {
  game = await createGameScene(document.querySelector('canvas'), updateIntro);
  game.setPlacements(initialPlacements());
  skipIntro.addEventListener('click', () => game.intro.skip());
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) game.intro.skip();
  else game.intro.play();
  window.matchPreview = { intro: game.intro, snapshot: () => ({ ...game.snapshot(), state }) };
  loading.hidden = true;
  surface.inert = false;
} catch (error) {
  skipIntro.hidden = true;
  console.error(error);
  loading.querySelector('.loading-pending').hidden = true;
  const message = document.createElement('p');
  message.className = 'loading-error';
  message.setAttribute('role', 'alert');
  message.textContent = `表示できませんでした。${error.message}。ページを再読み込みして確認してください。`;
  loading.append(message);
}
