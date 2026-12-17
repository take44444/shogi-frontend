export function startBgm(audio) {
  if (audio.volume !== 1) audio.volume = 1;
  return playWhenAllowed(audio);
}

export function playWhenAllowed(audio, isCurrent = () => true) {
  const interaction = new AbortController();
  const { signal } = interaction;

  async function play(event) {
    if (signal.aborted || (event && !event.isTrusted) || !audio.paused) return;
    if (!isCurrent()) {
      interaction.abort();
      return;
    }

    try {
      await audio.play();
      interaction.abort();
    } catch (error) {
      if (error.name === 'NotAllowedError' && !signal.aborted) {
        document.addEventListener('click', play, { signal });
        document.addEventListener('keydown', play, { signal });
      } else {
        interaction.abort();
      }
    }
  }

  void play();
  return interaction;
}

export function prepareBgmGain(audio) {
  const volume = audio.volume;
  const probeVolume = volume === 0.5 ? 1 : 0.5;
  if (Reflect.set(audio, 'volume', probeVolume) && audio.volume === probeVolume) {
    audio.volume = volume;
    return;
  }

  const AudioContext = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContext) return;
  let context;
  try { context = new AudioContext(); } catch { return; }

  const interaction = new AbortController();
  const { signal } = interaction;
  let source;
  let output;

  async function connect(event) {
    if (event && !event.isTrusted) return;
    try {
      if (context.state !== 'running') await context.resume();
      if (signal.aborted || context.state !== 'running') return;
      const gain = context.createGain();
      gain.connect(context.destination);
      source = context.createMediaElementSource(audio);
      source.connect(gain);
      output = gain;
      interaction.abort();
    } catch {}
  }

  document.addEventListener('click', connect, { signal });
  document.addEventListener('keydown', connect, { signal });
  void connect();

  function close() {
    interaction.abort();
    source?.disconnect();
    output?.disconnect();
    source = undefined;
    output = undefined;
    if (context.state !== 'closed') void context.close().catch(() => {});
  }

  return {
    scheduleFade(duration) {
      interaction.abort();
      if (!output || context.state !== 'running') return false;
      const { currentTime } = context;
      output.gain.setValueAtTime(output.gain.value, currentTime);
      output.gain.linearRampToValueAtTime(0, currentTime + duration / 1000);
      return true;
    },
    close,
  };
}
