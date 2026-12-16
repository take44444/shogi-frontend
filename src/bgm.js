export function startBgm(audio) {
  audio.volume = 1;
  const interaction = new AbortController();
  const { signal } = interaction;

  async function play(event) {
    if (signal.aborted || (event && !event.isTrusted) || !audio.paused) return;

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
