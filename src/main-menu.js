import './main-menu.css';
import { playWhenAllowed, startBgm } from './bgm.js';
import { fitStage } from './stage-layout.js';
import { isTicketId } from './matchmaking-ticket.js';
import { loadLocalPlayer, loadPlayerRating } from './player-info.js';

const rankedPool = 'ten_minute_30';
const storageKey = 'shogi.matchmaking.pending';
const heartbeatInterval = 5000;
const operations = {
  join: { method: 'PUT', phase: 'joining', message: 'ランクマッチに接続しています' },
  heartbeat: { method: 'POST', phase: 'waiting', message: '対戦相手を探しています' },
  cancel: { method: 'DELETE', phase: 'cancelling', message: '検索をキャンセルしています' },
};
const terminalMessages = {
  cancelled: '検索をキャンセルしました',
  expired: '検索の有効期限が切れました',
  voided: 'マッチングが終了しました',
  finished: '対局は終了しました',
};

function readPending() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (Object.hasOwn(operations, saved?.action)
      && isTicketId(saved?.ticket?.id)
      && typeof saved.ticket.pool === 'string'
      && Number.isSafeInteger(saved.ticket.sequence)
      && saved.ticket.sequence >= 0) return saved;
  } catch {}
  return { action: null, ticket: null };
}

function savePending(action, ticket) {
  try {
    if (action) sessionStorage.setItem(storageKey, JSON.stringify({ action, ticket }));
    else sessionStorage.removeItem(storageKey);
  } catch {}
}

async function matchmaking(path, method, data) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(4000),
    ...(data && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  });
  if (!response.ok && response.status !== 409) {
    throw Object.assign(new Error('Matchmaking request failed'), { status: response.status });
  }
  return response.json();
}

function startMatchmaking() {
  const ranked = document.querySelector('#ranked-match');
  const label = ranked.querySelector('.matchmaking-label');
  const status = document.querySelector('.matchmaking-status');
  const state = { phase: 'idle', busy: false, ...readPending() };
  let heartbeatTimer;

  function render(phase, message = '', busy = false) {
    state.phase = phase;
    state.busy = busy;
    ranked.setAttribute('aria-disabled', String(busy));
    label.textContent = phase === 'waiting' || phase === 'cancelling' ? '検索をキャンセル'
      : phase === 'error' || phase === 'auth-required' ? '再試行'
        : 'ランクマッチ';
    if (status.textContent !== message) status.textContent = message;
  }

  function setPending(action, ticket) {
    state.action = action;
    state.ticket = ticket;
    savePending(action, ticket);
  }

  function heartbeat() {
    if (!state.action) {
      setPending('heartbeat', { ...state.ticket, sequence: state.ticket.sequence + 1 });
    }
    void sendPending();
  }

  function scheduleHeartbeat(delay = heartbeatInterval) {
    heartbeatTimer = setTimeout(heartbeat, delay);
  }

  function showError(error, quiet = false) {
    if (error.status === 401) {
      render('auth-required', 'ランクマッチにはログインが必要です。');
      const login = document.createElement('a');
      login.href = '/auth/google/start';
      login.target = '_blank';
      login.rel = 'noopener';
      login.style.color = 'inherit';
      login.textContent = 'Google でログイン（新しいタブ）';
      status.append(' ', login);
    } else if (quiet) {
      render('idle');
    } else if (error.status === 403) {
      render('error', 'ランクマッチへの接続が拒否されました');
    } else {
      render('error', '通信に失敗しました。もう一度お試しください。');
      if (state.action === 'heartbeat') scheduleHeartbeat();
    }
  }

  function acceptTicket(ticket, { renewNow = false, joined = false } = {}) {
    if (!isTicketId(ticket?.ticket_id)
      || (state.ticket && state.ticket.id !== ticket.ticket_id)) {
      throw new Error('Unexpected matchmaking ticket');
    }
    if (ticket.state === 'waiting') {
      if (typeof ticket.pool !== 'string' || !Number.isSafeInteger(ticket.heartbeat_sequence)
        || ticket.heartbeat_sequence < 0) throw new Error('Invalid waiting ticket');

      setPending(null, {
        id: ticket.ticket_id,
        pool: ticket.pool,
        sequence: ticket.heartbeat_sequence,
      });
      render('waiting', '対戦相手を探しています');
      if (renewNow) heartbeat();
      else scheduleHeartbeat(joined ? 1000 : heartbeatInterval);
    } else if (ticket.state === 'matched' || ticket.state === 'playing') {
      setPending(null, null);
      render('matched', '対局画面に移動しています', true);
      location.replace(`/match.html?ticket_id=${ticket.ticket_id}`);
    } else if (Object.hasOwn(terminalMessages, ticket.state)) {
      setPending(null, null);
      render('idle', terminalMessages[ticket.state]);
    } else {
      throw new Error('Unexpected matchmaking state');
    }
  }

  async function recover({ quiet = false, idleMessage = '' } = {}) {
    render('checking', '', true);
    try {
      const result = await matchmaking('/matchmaking/me', 'GET');
      if (result.state === 'idle') {
        render('idle', idleMessage);
      } else {
        if (result.state !== result.ticket?.state) throw new Error('Invalid matchmaking status');
        acceptTicket(result.ticket, { renewNow: true });
      }
    } catch (error) {
      showError(error, quiet);
    }
  }

  async function sendPending() {
    clearTimeout(heartbeatTimer);
    const { action, ticket } = state;
    const { method, phase, message } = operations[action];
    render(phase, message, action !== 'heartbeat');

    const endpoint = `/matchmaking/tickets/${ticket.id}`;
    try {
      const result = await (action === 'heartbeat'
        ? matchmaking(`${endpoint}/heartbeat`, method, { sequence: ticket.sequence })
        : matchmaking(endpoint, method, action === 'join' ? { pool: ticket.pool } : undefined));
      if (state.action !== action || state.ticket !== ticket) return;
      if (action === 'join' && ((result.state === 'refused' && result.ticket_id === ticket.id)
        || result.code === 'pool_conflict')) {
        setPending(null, null);
        await recover({ idleMessage: '検索を開始できませんでした。もう一度お試しください。' });
      } else {
        acceptTicket(result, { joined: action === 'join' });
      }
    } catch (error) {
      if (state.action !== action || state.ticket !== ticket) return;
      if (error.status === 404 && action !== 'join') {
        setPending(null, null);
        await recover({ idleMessage: '検索は終了しました' });
      } else {
        showError(error);
      }
    }
  }

  ranked.addEventListener('click', () => {
    if (state.busy) return;
    if (state.phase === 'auth-required') {
      location.reload();
      return;
    }
    if (state.phase === 'waiting') {
      setPending('cancel', state.ticket);
    } else if (state.phase === 'error') {
      if (!state.action) {
        void recover();
        return;
      }
    } else {
      setPending('join', { id: crypto.randomUUID(), pool: rankedPool, sequence: 0 });
    }
    void sendPending();
  });

  if (state.action) void sendPending();
  else void recover({ quiet: true });
}

function startMenuCharacter() {
  const stage = document.querySelector('.menu-character');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let animation;

  function syncMotion() {
    animation?.abort();
    if (reducedMotion.matches) return;

    animation = new AbortController();
    const { signal } = animation;
    const load = async () => {
      if (signal.aborted) return;
      try {
        const { mountMenuCharacter } = await import('./menu-character.js');
        if (!signal.aborted) await mountMenuCharacter(stage, signal);
      } catch {}
    };
    if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 1000 });
    else setTimeout(load, 0);
  }

  reducedMotion.addEventListener('change', syncMotion);
  syncMotion();
}

const surface = document.querySelector('.menu-surface');
const shell = document.querySelector('.stage-shell');
fitStage(surface, shell);
window.addEventListener('resize', () => fitStage(surface, shell));

startMatchmaking();
const playerCard = document.querySelector('.menu-player-card');
void loadLocalPlayer(playerCard).then(userId => loadPlayerRating(playerCard, userId, rankedPool));
startMenuCharacter();
startBgm(document.querySelector('#menu-bgm'));
const greeting = document.querySelector('#menu-greeting');
const greetingBubble = document.querySelector('.menu-greeting-bubble');

greeting.addEventListener('playing', () => {
  greetingBubble.hidden = false;
});
function hideGreetingBubble() {
  greetingBubble.hidden = true;
}
greeting.addEventListener('pause', hideGreetingBubble);
greeting.addEventListener('ended', hideGreetingBubble);
greeting.addEventListener('waiting', hideGreetingBubble);
greeting.addEventListener('error', hideGreetingBubble);

window.setTimeout(() => {
  playWhenAllowed(greeting);
}, 2000);
