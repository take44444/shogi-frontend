import './match.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';
import { fitStage } from './stage-layout.js';
import { createMatchClock } from './match-clock.js';
import { waitForMatchStart } from './match-readiness.js';
import { connectRankedGame } from './ranked-game.js';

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
const recovery = document.querySelector('.match-recovery');
const retry = document.querySelector('#match-retry');
const returnToMenu = document.querySelector('#match-return');
const matchStart = document.querySelector('.match-start');
const matchStartStatus = matchStart.querySelector('[role=status]');
const matchStartDuration = 975;
matchStart.style.setProperty('--match-start-duration', `${matchStartDuration}ms`);
const matchControls = [...document.querySelectorAll('.player-card, .match-operation')];
const ticketId = new URLSearchParams(location.search).get('ticket_id')?.toLowerCase() ?? null;
const ranked = ticketId !== null;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finishReasons = { checkmate: '詰み', resignation: '投了', timeout: '時間切れ' };
const readinessMargin = 5000;
let state = 'intro';
let game;
let ticket;
let connection;
let snapshot;
let serverMessage = '';
let introComplete = false;
let shortenIntro = false;
let showMatchStart = false;
let finishIntro;
const introFinished = new Promise(resolve => { finishIntro = resolve; });

function renderMatch() {
  const active = introComplete && state === 'active';
  const waiting = introComplete && state === 'waiting';
  const failed = state === 'failure' || state === 'error' || recovery.parentElement === loading;
  const finished = state === 'finished';
  const focusFromSkip = introComplete && document.activeElement === skipIntro;
  for (const node of matchControls) { node.hidden = !introComplete; node.inert = !introComplete; }
  skipIntro.hidden = introComplete || !game;
  viewport.inert = !introComplete || (ranked && (!active || dialog.open));
  resign.disabled = !active;
  readinessSignal.hidden = !waiting && (!introComplete || state !== 'connecting');
  let message = '';
  if (waiting) message = '相手の準備を待っています';
  if (introComplete && state === 'connecting') message = '対局に接続しています';
  if (state === 'failure') message = '対局を開始できませんでした';
  if (finished) {
    const outcome = snapshot.result.winner === ticket.side ? 'あなたの勝ち' : 'あなたの負け';
    message = `${outcome}（${finishReasons[snapshot.result.reason]}）`;
  }
  if (serverMessage && !finished) message = serverMessage;
  if (readinessStatus.textContent !== message) readinessStatus.textContent = message;
  recovery.hidden = !failed && !finished;
  retry.hidden = !failed;
  if (!active) matchStartStatus.textContent = '';
  if (ranked) {
    if (game && snapshot) {
      game.setRankedPosition(snapshot, ticket.side, active && !dialog.open, usi => connection.move(usi));
    }
  } else if (active && !dialog.open) clock.start();
  else clock.pause();
  if (focusFromSkip) (active ? resign : readinessStatus).focus();
}

function updateIntro(intro) {
  const complete = intro.status === 'complete';
  if (introComplete === complete) return;
  introComplete = complete;
  if (complete && state === 'intro') state = ranked ? 'waiting' : 'active';
  if (complete) finishIntro();
  renderMatch();
}

function presentIntro() {
  if (!game || introComplete || (ranked && ticket === undefined)) return;
  if (reducedMotion || shortenIntro || (ranked && (ticket?.state !== 'matched' || ticket.ready))) {
    game.intro.skip();
  } else game.intro.play();
}

async function waitForIntro(readyDeadline) {
  if (introComplete) return;
  const timer = Number.isFinite(readyDeadline) ? setTimeout(() => {
    shortenIntro = true;
    presentIntro();
  }, Math.max(0, readyDeadline - performance.now() - readinessMargin)) : undefined;
  await introFinished;
  clearTimeout(timer);
}

function showTicket(current) {
  if (ticket === undefined) showMatchStart = current?.state === 'matched' && !current.ready;
  ticket = current;
  if (ticket?.side) clock.setLocalSide(ticket.side);
  presentIntro();
}

function updateRankedGame(update) {
  const previousState = state;
  state = update.phase;
  serverMessage = update.message;
  if (update.snapshot) {
    snapshot = update.snapshot;
    clock.setSnapshot(snapshot);
  }
  if (state === 'finished' && dialog.open) dialog.close('cancel');
  renderMatch();
  if (state === 'active' && showMatchStart) {
    showMatchStart = false;
    matchStartStatus.textContent = '対局開始';
    setTimeout(() => { matchStartStatus.textContent = ''; }, matchStartDuration);
  }
  if (state === 'finished' && previousState !== state) returnToMenu.focus();
  if (state === 'error' && previousState !== state && !dialog.open) retry.focus();
}

renderMatch();
retry.addEventListener('click', () => location.reload());
if (ranked) {
  void waitForMatchStart(ticketId, waitForIntro, showTicket).then(current => {
    if (!current) {
      if (ticket === undefined) showTicket(null);
      state = 'failure';
      renderMatch();
      if (game) retry.focus();
      return;
    }
    ticket = current;
    clock.setLocalSide(ticket.side);
    state = 'connecting';
    renderMatch();
    connection = connectRankedGame(ticket.game_id, updateRankedGame, ticket.side);
  });
  window.addEventListener('pagehide', () => connection?.close());
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
}

resign.addEventListener('click', () => {
  dialog.returnValue = '';
  dialog.showModal();
  renderMatch();
});
dialog.addEventListener('close', () => {
  if (dialog.returnValue !== 'resign') { renderMatch(); return; }
  if (ranked) {
    if (state === 'active') connection.resign();
    renderMatch();
    return;
  }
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
  window.matchPreview = { intro: game.intro, snapshot: () => ({ ...game.snapshot(), state }) };
  loading.hidden = true;
  surface.inert = false;
  presentIntro();
  renderMatch();
} catch (error) {
  skipIntro.hidden = true;
  console.error(error);
  loading.querySelector('.loading-pending').hidden = true;
  const message = document.createElement('p');
  message.className = 'loading-error';
  message.setAttribute('role', 'alert');
  message.textContent = `表示できませんでした。${error.message}。ページを再読み込みして確認してください。`;
  loading.append(message);
  if (ranked) {
    loading.append(recovery);
    recovery.hidden = false;
    retry.hidden = false;
  }
}
