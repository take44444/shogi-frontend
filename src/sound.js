import './sound.css';
import { playBgmWhenAllowed, prepareMediaVolume } from './bgm.js';

const storageKey = 'shogi.sound.enabled';
const musicAndVoiceVolume = .5;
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

export function mountSoundToggle(stage) {
  if (toggle) return;
  toggle = document.createElement('button');
  toggle.className = 'sound-toggle';
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'サウンド');
  toggle.setAttribute('aria-pressed', String(enabled));
  toggle.addEventListener('click', () => {
    setPreference(!enabled);
    try { localStorage.setItem(storageKey, String(enabled)); } catch {}
  });
  stage.append(toggle);
}

export function setMusic(audio) {
  if (music?.audio === audio) return;
  stopMusic();
  music = { audio, gain: prepareMediaVolume(audio, musicAndVoiceVolume) };
  startMusic();
}

export function prepareVoiceVolume(audio) {
  const gain = prepareMediaVolume(audio, musicAndVoiceVolume);
  if (gain) window.addEventListener('pagehide', gain.close, { once: true });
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

export function createHoverPlayer(src) {
  let context;
  let buffer;
  let active;
  let fallback;

  async function prepare() {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext;
    if (!AudioContext) return;
    context = new AudioContext();
    if (context.state !== 'running') {
      const interaction = new AbortController();
      function resume(event) {
        if (event.isTrusted) void context.resume().then(() => interaction.abort(), () => {});
      }
      for (const event of ['pointerdown', 'click', 'keydown']) {
        document.addEventListener(event, resume, { signal: interaction.signal });
      }
    }
    const response = await fetch(src);
    buffer = await context.decodeAudioData(await response.arrayBuffer());
  }
  void prepare().catch(() => {});

  return function playHover() {
    if (playableSince === undefined) return;
    if (!buffer || context.state !== 'running') {
      fallback ??= new Audio(src);
      if (!oneShots.has(fallback)) playOneShot(fallback);
      return;
    }

    const now = context.currentTime;
    if (active) {
      const end = now + .015;
      active.gain.setValueAtTime(1, now);
      active.gain.linearRampToValueAtTime(0, end);
      active.source.stop(end);
    }

    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.connect(gain).connect(context.destination);
    function clear() {
      oneShots.delete(source);
      if (active?.source === source) active = undefined;
    }
    source.onended = clear;
    source.start(now);
    active = { source, gain: gain.gain };
    oneShots.set(source, () => {
      source.stop();
      clear();
    });
  };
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
