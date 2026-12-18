import { playOneShot } from './sound.js';
import greeting from '../assets-src/audio/match-greeting.mp3';
import thinkingOne from '../assets-src/audio/match-thinking-1.mp3';
import thinkingTwo from '../assets-src/audio/match-thinking-2.mp3';
import win from '../assets-src/audio/match-win.mp3';
import lose from '../assets-src/audio/match-lose.mp3';

const thinkingDelay = 60_000;
const lastThinkingVoiceKey = 'shogi.match.last-thinking-voice';

export function createMatchVoice(ticketId) {
  const audio = new Audio();
  const ticketPrefix = `${ticketId}:`;
  let stopVoice;
  let timer;
  let localTurn;
  let announcedTurn;
  try {
    const lastPlayed = sessionStorage.getItem(lastThinkingVoiceKey);
    if (lastPlayed?.startsWith(ticketPrefix)) announcedTurn = lastPlayed.slice(ticketPrefix.length);
  } catch {}

  function play(src, isCurrent, onPlaying) {
    stopVoice = playOneShot(audio, { src, isCurrent, onPlaying });
  }

  function watchTurn(snapshot, side) {
    clearTimeout(timer);
    localTurn = snapshot?.turn === side && snapshot?.clock.state === 'running' ? snapshot : undefined;
    if (!localTurn || localTurn.seq === announcedTurn) return;

    const { seq, clock } = localTurn;
    const threshold = clock.turn_started_at_ms + thinkingDelay;
    if (threshold >= clock.deadline_at_ms) return;

    function stillThinking() {
      return localTurn?.seq === seq && localTurn.serverNow() < localTurn.clock.deadline_at_ms;
    }

    function announce() {
      if (!stillThinking()) return;
      const remaining = threshold - localTurn.serverNow();
      if (remaining > 0) {
        timer = setTimeout(announce, remaining);
        return;
      }
      announcedTurn = seq;
      play(Math.random() < 0.5 ? thinkingOne : thinkingTwo, stillThinking, () => {
        try { sessionStorage.setItem(lastThinkingVoiceKey, `${ticketPrefix}${seq}`); } catch {}
      });
    }

    announce();
  }

  return {
    greet: isCurrent => play(greeting, isCurrent),
    conclude: won => play(won ? win : lose),
    watchTurn,
    close() {
      clearTimeout(timer);
      stopVoice?.();
    },
  };
}
