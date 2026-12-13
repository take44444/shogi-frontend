export function createMatchClock(root) {
  const mainLimit = 600000;
  const periodLimit = 30000;
  const clocks = [...root.querySelectorAll('[data-side]')].map(card => ({
    card, mainMs: mainLimit, periodMs: periodLimit,
    time: card.querySelector('[data-time]'),
    gauge: card.querySelector('.dial-progress'),
    tip: card.querySelector('.dial-tip'),
    timer: card.querySelector('[role=timer]'),
  }));
  let running = false;
  let previous = performance.now();
  let frame;

  function render() {
    for (const clock of clocks) {
      const main = clock.mainMs > 0;
      const remaining = main ? clock.mainMs : clock.periodMs;
      const ratio = remaining / (main ? mainLimit : periodLimit);
      const active = clock.card.dataset.side === 'sente' && remaining > 0;
      const seconds = Math.ceil(remaining / 1000);
      const display = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
      clock.card.dataset.active = String(active);
      clock.card.dataset.phase = main ? 'main' : 'byoyomi';
      clock.card.dataset.urgent = String(active && !main && remaining <= 5000);
      clock.card.dataset.expired = String(remaining === 0);
      clock.time.textContent = display;
      clock.gauge.style.strokeDasharray = `${ratio * 100} 100`;
      clock.tip.setAttribute('cx', String(ratio * 1600));
      clock.tip.setAttribute('cy', clock.card.dataset.side === 'sente' ? '53' : '3');
      clock.timer.setAttribute('aria-label', `${clock.card.dataset.side === 'sente' ? '先手' : '後手'}、${main ? '持ち時間' : '秒読み'}${display}${active ? '、手番' : ''}`);
      clock.timer.setAttribute('aria-live', 'off');
    }
  }
  function tick(now) {
    const elapsed = Math.max(0, now - previous);
    previous = now;
    if (running) {
      const clock = clocks.find(({ card }) => card.dataset.side === 'sente');
      const consumed = Math.min(clock.mainMs, elapsed);
      clock.mainMs -= consumed;
      clock.periodMs = Math.max(0, clock.periodMs - elapsed + consumed);
      render();
      if (clock.mainMs === 0 && clock.periodMs === 0) running = false;
    }
    if (running) frame = requestAnimationFrame(tick);
  }
  render();
  return {
    start() { if (running) return; running = true; previous = performance.now(); frame = requestAnimationFrame(tick); },
    pause() { cancelAnimationFrame(frame); if (running) tick(performance.now()); running = false; cancelAnimationFrame(frame); },
  };
}
