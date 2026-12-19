import { playOneShot, prepareVoiceVolume } from './sound.js';
import greeting from '../assets-src/audio/match-greeting.mp3';
import thinkingOne from '../assets-src/audio/match-thinking-1.mp3';
import thinkingTwo from '../assets-src/audio/match-thinking-2.mp3';
import win from '../assets-src/audio/match-win.mp3';
import lose from '../assets-src/audio/match-lose.mp3';

const thinkingDelay = 60_000;
const lastThinkingVoiceKey = 'shogi.match.last-thinking-voice';

export function createMatchVoice(ticketId) {
  const audio = new Audio();
  prepareVoiceVolume(audio);
  const ticketPrefix = `${ticketId}:`;
  let stopVoice;
  let timer;
  let consumedTurn;
  try {
    const saved = sessionStorage.getItem(lastThinkingVoiceKey);
    if (saved?.startsWith(ticketPrefix)) consumedTurn = saved.slice(ticketPrefix.length);
  } catch {}

  function play(src, scheduledAt) {
    stopVoice = playOneShot(audio, { src, scheduledAt });
  }

  function watchTurn(snapshot, side) {
    clearTimeout(timer);
    if (!snapshot || snapshot.turn !== side || snapshot.clock.state !== 'running') return;

    const { seq, clock } = snapshot;
    if (seq === consumedTurn) return;
    const threshold = clock.turn_started_at_ms + thinkingDelay;
    if (threshold >= clock.deadline_at_ms) return;

    function consume() {
      consumedTurn = seq;
      try { sessionStorage.setItem(lastThinkingVoiceKey, `${ticketPrefix}${seq}`); } catch {}
    }

    const remaining = threshold - snapshot.serverNow();
    if (remaining < 0) return consume();
    const scheduledAt = performance.now() + remaining;
    timer = setTimeout(() => {
      consume();
      if (snapshot.serverNow() < clock.deadline_at_ms) {
        play(Math.random() < 0.5 ? thinkingOne : thinkingTwo, scheduledAt);
      }
    }, Math.ceil(remaining));
  }

  return {
    greet: () => play(greeting),
    conclude: won => play(won ? win : lose),
    watchTurn,
    close() {
      clearTimeout(timer);
      stopVoice?.();
    },
  };
}
