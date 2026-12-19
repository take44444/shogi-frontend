import './match.css';
import { mountVersus } from './versus.js';
import { mountSoundToggle, playOneShot, setMusic, setSoundProfile, stopMusic } from './sound.js';
import { fitStage } from './stage-layout.js';
import { createMatchClock } from './match-clock.js';
import { waitForMatchStart } from './match-readiness.js';
import { createMatchVoice } from './match-voice.js';
import { connectRankedGame } from './ranked-game.js';
import { isTicketId } from './matchmaking-ticket.js';
import { loadPlayerRating, renderPlayerName, requestLocalPlayer } from './player-info.js';
import resignSound from '../assets-src/audio/toryo_modal.mp3';

const loading = document.querySelector('#loading');
const pending = loading.querySelector('.loading-pending');
const recovery = document.querySelector('.match-recovery');
const retry = document.querySelector('#match-retry');
const matchFailureMessage = '対局を開始できませんでした';

function showLoadingError(text) {
  pending.hidden = true;
  const message = document.createElement('p');
  message.className = 'loading-error';
  message.setAttribute('role', 'alert');
  message.textContent = text;
  loading.append(message, recovery);
  recovery.hidden = false;
  retry.hidden = false;
}

async function startRankedMatch(ticketId) {
  const surface = document.querySelector('.match-surface');
  const shell = document.querySelector('.stage-shell');
  fitStage(surface, shell);
  window.addEventListener('resize', () => fitStage(surface, shell));

  const stage = document.querySelector('.match-stage');
  const clock = createMatchClock(stage);
  const voice = createMatchVoice(ticketId);
  const introVideo = document.querySelector('#intro-video');
  const introAudio = document.querySelector('#intro-bgm');
  const matchAudio = document.querySelector('#match-bgm');
  const resign = document.querySelector('#resign');
  const dialog = document.querySelector('dialog');
  const resignAudio = new Audio(resignSound);
  resignAudio.preload = 'auto';
  const viewport = document.querySelector('#viewport');
  const readinessStatus = document.querySelector('.match-readiness [role=status]');
  const readinessSignal = document.querySelector('.readiness-signal');
  const returnToMenu = document.querySelector('#match-return');
  const matchStart = document.querySelector('.match-start');
  const matchStartStatus = matchStart.querySelector('[role=status]');
  const matchStartDuration = 975;
  matchStart.style.setProperty('--match-start-duration', `${matchStartDuration}ms`);
  const matchControls = [...document.querySelectorAll('.player-card, .match-operation')];
  const localPlayer = document.querySelector('.player-card.local');
  const opponent = document.querySelector('.player-card.opponent');
  const finishReasons = { checkmate: '詰み', resignation: '投了', timeout: '時間切れ' };
  const readinessMargin = 5000;
  let state = 'intro';
  let game;
  let ticket;
  let connection;
  let snapshot;
  const profileRequest = new AbortController();
  let pageHidden = false;
  let serverMessage = '';
  let versus;
  let introComplete = false;
  let shortenIntro = false;
  let showMatchStart = false;
  let greetOnStart = false;
  let finishIntro;
  const introFinished = new Promise(resolve => { finishIntro = resolve; });

  function renderMatch() {
    const active = introComplete && state === 'active';
    const waiting = introComplete && state === 'waiting';
    const failed = state === 'failure' || state === 'error' || recovery.parentElement === loading;
    const finished = state === 'finished';
    for (const node of matchControls) { node.hidden = !introComplete; node.inert = !introComplete; }
    viewport.inert = !active || dialog.open;
    resign.disabled = !active;
    readinessSignal.hidden = !waiting && (!introComplete || state !== 'connecting');
    let message = '';
    if (waiting) message = '相手の準備を待っています';
    if (introComplete && state === 'connecting') message = '対局に接続しています';
    if (state === 'failure') message = matchFailureMessage;
    if (finished) {
      const outcome = snapshot.result.winner === ticket.side ? 'あなたの勝ち' : 'あなたの負け';
      message = `${outcome}（${finishReasons[snapshot.result.reason]}）`;
    }
    if (serverMessage && !finished) message = serverMessage;
    if (readinessStatus.textContent !== message) readinessStatus.textContent = message;
    recovery.hidden = !failed && !finished;
    retry.hidden = !failed;
    if (!active) matchStartStatus.textContent = '';
    if (game && snapshot) {
      game.setRankedPosition(snapshot, ticket.side, active && !dialog.open, usi => connection.move(usi));
    }
  }

  function clearVersus() {
    versus?.dispose();
    versus = undefined;
  }

  function updateIntro(intro) {
    if (intro.ascent >= 1) clearVersus();
    else versus?.update(intro.ascent);
    if (!loading.hidden && (intro.status === 'playing' || intro.status === 'complete')) {
      loading.hidden = true;
      surface.inert = false;
      mountSoundToggle(stage);
      if (intro.status === 'playing' && state === 'intro' && !pageHidden) setMusic(introAudio, { withGain: true });
    }
    const complete = intro.status === 'complete';
    if (introComplete === complete) return;
    introComplete = complete;
    if (complete && state === 'intro') state = 'waiting';
    if (complete) finishIntro();
    renderMatch();
  }

  async function presentIntro() {
    if (!game || introComplete || ticket === undefined) return;
    if (shortenIntro || ticket?.state !== 'matched' || ticket.ready) {
      game.intro.skip();
      return;
    }
    await game.waitForFirstFrame();
    if (!pageHidden && !introComplete) game.intro.play(introVideo);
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
    if (ticket === undefined) {
      showMatchStart = current?.state === 'matched' && !current.ready;
      if (showMatchStart && !pageHidden) {
        introVideo.src = '/match-intro.mp4';
        versus = mountVersus(stage, current);
      }
    }
    if (current?.state === 'matched') greetOnStart = true;
    ticket = current;
    if (ticket?.side) clock.setLocalSide(ticket.side);
    presentIntro();
  }

  function updateRankedGame(update) {
    const previousState = state;
    state = update.phase;
    serverMessage = update.message;
    if (state === 'error' && !snapshot) stopMusic(1000);
    if (update.snapshot) {
      if (!snapshot) {
        stopMusic(1000);
        const { black_user_id: black, white_user_id: white } = update.snapshot;
        const [localId, opponentId] = ticket.side === 'black' ? [black, white] : [white, black];
        void loadPlayerRating(localPlayer, localId, ticket.pool);
        void loadPlayerRating(opponent, opponentId, ticket.pool);
        if (!update.snapshot.result) setMusic(matchAudio);
      }
      if (update.snapshot.result && !snapshot?.result) {
        stopMusic(2000);
        if (snapshot || greetOnStart || ticket.state === 'playing') {
          voice.conclude(update.snapshot.result.winner === ticket.side);
        }
      }
      snapshot = update.snapshot;
      clock.setSnapshot(snapshot);
    }
    if (state === 'finished' && dialog.open) dialog.close('cancel');
    renderMatch();
    if (state === 'active' && greetOnStart) {
      greetOnStart = false;
      voice.greet();
    }
    voice.watchTurn(state === 'active' ? snapshot : undefined, ticket.side);
    if (state === 'active' && showMatchStart) {
      showMatchStart = false;
      matchStartStatus.textContent = '対局開始';
      setTimeout(() => { matchStartStatus.textContent = ''; }, matchStartDuration);
    }
    if (state === 'finished' && previousState !== state) returnToMenu.focus();
    if (state === 'error' && previousState !== state && !dialog.open) retry.focus();
  }

  function denySoundAccess() {
    profileRequest.abort();
    setSoundProfile(null);
  }

  renderMatch();
  void requestLocalPlayer({ signal: profileRequest.signal }).catch(() => null).then(profile => {
    if (profileRequest.signal.aborted) return;
    if (profile?.display_name?.trim()) renderPlayerName(localPlayer, profile.display_name);
    setSoundProfile(profile);
  });
  void waitForMatchStart(ticketId, waitForIntro, showTicket, denySoundAccess).then(current => {
    if (pageHidden) return;
    if (!current) {
      if (ticket === undefined) showTicket(null);
      state = 'failure';
      stopMusic(1000);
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
  window.addEventListener('pagehide', () => {
    pageHidden = true;
    clearVersus();
    connection?.close();
    voice.close();
    profileRequest.abort();
    stopMusic();
  });

  resign.addEventListener('click', () => {
    if (dialog.open) return;
    dialog.returnValue = '';
    dialog.showModal();
    playOneShot(resignAudio);
    renderMatch();
  });
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'resign' && state === 'active') connection.resign();
    renderMatch();
  });

  try {
    const { createGameScene } = await import('./game-scene.js');
    game = await createGameScene(viewport.querySelector('canvas'), updateIntro);
  } catch (error) {
    clearVersus();
    pageHidden = true;
    throw error;
  }
  if (__MATCH_VERIFICATION__) {
    window.matchPreview = { intro: game.intro, snapshot: () => ({ ...game.snapshot(), state }) };
  }
  presentIntro();
  renderMatch();
}

retry.addEventListener('click', () => location.reload());
const ticketId = new URLSearchParams(location.search).get('ticket_id')?.toLowerCase();
if (isTicketId(ticketId)) {
  pending.hidden = false;
  for (const image of document.querySelectorAll('.player-card img[data-src]')) image.src = image.dataset.src;
  try {
    await startRankedMatch(ticketId);
  } catch (error) {
    stopMusic();
    console.error(error);
    showLoadingError(`表示できませんでした。${error.message}。ページを再読み込みして確認してください。`);
  }
} else {
  showLoadingError(matchFailureMessage);
  retry.focus();
}
