import './sound.css';
import { playBgmWhenAllowed, prepareBgmGain } from './bgm.js';

const storageKey = 'shogi.sound.enabled';
const oneShots = new Map();
const fading = new Set();
let enabled = true;
try { enabled = localStorage.getItem(storageKey) !== 'false'; } catch {}
let profileReady = false;
let music;
let toggle;
let pageHidden = false;
let playableSince;

function updatePlayback() {
  if (enabled && profileReady && !pageHidden) {
    playableSince ??= performance.now();
    startMusic();
  } else {
    playableSince = undefined;
    silence();
  }
}

function startMusic() {
  if (!music || playableSince === undefined || music.playback) return;
  if (music.withGain) {
    music.gain = prepareBgmGain(music.audio);
    music.withGain = false;
  }
  music.playback = playBgmWhenAllowed(music.audio);
}

function silence() {
  if (music?.playback) {
    music.playback.abort();
    music.playback = undefined;
    music.audio.pause();
  }
  for (const stop of fading) stop();
  for (const stop of oneShots.values()) stop();
}

export function setSoundProfile(profile) {
  profileReady = Boolean(profile?.display_name?.trim());
  updatePlayback();
}

function setPreference(value) {
  if (enabled === value) return;
  enabled = value;
  toggle?.setAttribute('aria-pressed', String(enabled));
  updatePlayback();
}

window.addEventListener('storage', event => {
  if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) {
    setPreference(event.newValue !== 'false');
  }
});
window.addEventListener('pagehide', () => {
  pageHidden = true;
  updatePlayback();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

export function mountSoundToggle(surface) {
  if (toggle) return;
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
  surface.append(toggle);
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

export function playOneShot(audio, { src, scheduledAt = performance.now() } = {}) {
  if (playableSince === undefined || scheduledAt < playableSince) return;
  oneShots.get(audio)?.();

  function stop() {
    if (oneShots.get(audio) !== stop) return;
    oneShots.delete(audio);
    audio.removeEventListener('ended', stop);
    audio.pause();
  }

  if (src !== undefined) audio.src = src;
  audio.currentTime = 0;
  oneShots.set(audio, stop);
  audio.addEventListener('ended', stop);
  void audio.play().catch(stop);
  return stop;
}
