import './sound.css';
import { playWhenAllowed, prepareBgmGain } from './bgm.js';

const storageKey = 'shogi.sound.enabled';
const oneShots = new Map();
const fading = new Set();
let enabled = true;
try { enabled = localStorage.getItem(storageKey) !== 'false'; } catch {}
let eligibility = 'unknown';
let music;
let toggle;
let pageHidden = false;

function canPlay() {
  return enabled && eligibility === 'ready' && !pageHidden;
}

function startMusic() {
  if (!music || !canPlay() || music.playback) return;
  if (music.withGain) {
    music.gain = prepareBgmGain(music.audio);
    music.withGain = false;
  }
  music.playback = playWhenAllowed(music.audio);
}

function silence() {
  if (music?.playback) {
    music.playback.abort();
    music.playback = undefined;
    music.audio.pause();
  }
  for (const stop of fading) stop();
  for (const { stop } of oneShots.values()) stop();
}

export function setSoundProfile(profile) {
  eligibility = profile?.display_name?.trim() ? 'ready' : 'denied';
  if (eligibility === 'ready') {
    startMusic();
    for (const { start } of oneShots.values()) start();
  } else {
    silence();
  }
}

function setPreference(value) {
  if (enabled === value) return;
  enabled = value;
  toggle?.setAttribute('aria-pressed', String(enabled));
  if (enabled) startMusic();
  else silence();
}

window.addEventListener('storage', event => {
  if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) {
    setPreference(event.newValue !== 'false');
  }
});
window.addEventListener('pagehide', () => {
  pageHidden = true;
  silence();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

export function mountSoundToggle() {
  toggle = document.createElement('button');
  toggle.className = 'sound-toggle';
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'サウンド');
  toggle.setAttribute('aria-pressed', String(enabled));
  toggle.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M11 5 6 9H3v6h3l5 4z"/>
    <path class="sound-waves" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>
    <path class="sound-muted" d="m15 9 6 6m0-6-6 6"/>
  </svg>`;
  toggle.addEventListener('click', () => {
    setPreference(!enabled);
    try { localStorage.setItem(storageKey, String(enabled)); } catch {}
  });
  document.body.append(toggle);
}

export function setMusic(audio, { withGain = false } = {}) {
  if (music?.audio === audio) return;
  stopMusic();
  if (audio.volume !== 1) audio.volume = 1;
  music = { audio, withGain };
  startMusic();
}

export function stopMusic(duration = 0) {
  if (!music) return;
  const { audio, gain, playback } = music;
  music = undefined;
  playback?.abort();

  let timer;
  function stop() {
    clearInterval(timer);
    audio.pause();
    gain?.close();
    fading.delete(stop);
  }

  if (!duration || audio.paused || !audio.played.length || (gain && !gain.scheduleFade(duration))) {
    stop();
    return;
  }
  fading.add(stop);
  if (gain) {
    timer = setTimeout(stop, duration);
    return;
  }
  const volume = audio.volume;
  const started = performance.now();
  timer = setInterval(() => {
    const remaining = Math.max(0, 1 - (performance.now() - started) / duration);
    audio.volume = volume * remaining;
    if (remaining === 0) stop();
  }, 50);
}

export function playOneShot(audio, {
  src, delay = 0, isCurrent, onPlaying, retry = true,
} = {}) {
  oneShots.get(audio)?.stop();
  if (!enabled || pageHidden || eligibility === 'denied') return;
  if (eligibility === 'unknown' && !retry) return;

  const listeners = new AbortController();
  const { signal } = listeners;
  let playback;
  let timer;

  function stop() {
    if (signal.aborted) return;
    clearTimeout(timer);
    listeners.abort();
    if (playback) {
      playback.abort();
      audio.pause();
    }
    oneShots.delete(audio);
  }

  function start() {
    if (!canPlay() || timer !== undefined || playback) return;
    if (src !== undefined) audio.src = src;
    audio.currentTime = 0;
    audio.addEventListener('ended', stop, { once: true, signal });
    if (onPlaying) audio.addEventListener('playing', onPlaying, { once: true, signal });
    playback = playWhenAllowed(audio, { isCurrent, retry });
  }

  oneShots.set(audio, { start, stop });
  if (delay) {
    timer = setTimeout(() => {
      timer = undefined;
      start();
    }, delay);
  } else {
    start();
  }
  return stop;
}
