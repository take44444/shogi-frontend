export function createMatchClock(root) {
  let mainLimit = 600000;
  let periodLimit = 30000;
  const clocks = [...root.querySelectorAll('[data-side]')].map(card => ({
    card, mainMs: mainLimit, periodMs: periodLimit,
    time: card.querySelector('[data-time]'),
    period: card.querySelector('.period span'),
    timer: card.querySelector('[role=timer]'),
  }));
  let turn;
  let running = false;
  let previous = performance.now();
  let frame;
  let snapshot;

  function render() {
    for (const clock of clocks) {
      const main = clock.mainMs > 0;
      const remaining = main ? clock.mainMs : clock.periodMs;
      const ratio = remaining / (main ? mainLimit : periodLimit);
      const active = turn === clock.card.dataset.side && remaining > 0;
      const seconds = Math.ceil(remaining / 1000);
      const display = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
      clock.card.dataset.active = String(active);
      clock.card.dataset.phase = main ? 'main' : 'byoyomi';
      clock.card.dataset.urgent = String(active && !main && remaining <= 5000);
      clock.card.dataset.expired = String(remaining === 0);
      if (clock.time.textContent !== display) clock.time.textContent = display;
      clock.timer.style.setProperty('--remaining', `${ratio * 100}%`);
      clock.timer.setAttribute('aria-label', `${clock.card.dataset.side === 'sente' ? '先手' : '後手'}、${main ? '持ち時間' : '秒読み'}${display}${active ? '、手番' : ''}`);
    }
  }

  function consume(clock, elapsed) {
    const consumed = Math.min(clock.mainMs, elapsed);
    clock.mainMs -= consumed;
    clock.periodMs = Math.max(0, clock.periodMs - elapsed + consumed);
  }

  function tick(now) {
    const elapsed = Math.max(0, now - previous);
    previous = now;
    const clock = clocks.find(({ card }) => card.dataset.side === 'sente');
    consume(clock, elapsed);
    render();
    running = clock.mainMs > 0 || clock.periodMs > 0;
    if (running) frame = requestAnimationFrame(tick);
  }

  function renderSnapshot() {
    const time = snapshot.clock;
    turn = time.state === 'running' ? (snapshot.turn === 'black' ? 'sente' : 'gote') : undefined;
    const elapsed = turn ? Math.max(0, snapshot.serverNow() - time.turn_started_at_ms) : 0;
    for (const clock of clocks) {
      const side = clock.card.dataset.side;
      const index = side === 'sente' ? 0 : 1;
      clock.mainMs = time.main_remaining_ms[index];
      clock.periodMs = time.state === 'running' ? periodLimit : time.byoyomi_remaining_ms[index];
      if (side === turn) consume(clock, elapsed);
    }
    render();
    if (turn && elapsed < time.deadline_at_ms - time.turn_started_at_ms) {
      frame = requestAnimationFrame(renderSnapshot);
    }
  }

  render();
  return {
    start() {
      if (running) return;
      if (!turn) {
        turn = 'sente';
        render();
      }
      running = true;
      previous = performance.now();
      frame = requestAnimationFrame(tick);
    },
    pause() {
      cancelAnimationFrame(frame);
      if (!running) return;
      tick(performance.now());
      running = false;
      cancelAnimationFrame(frame);
    },
    setLocalSide(localSide) {
      for (const { card } of clocks) {
        const black = card.classList.contains('local') === (localSide === 'black');
        card.dataset.side = black ? 'sente' : 'gote';
        const label = black ? '先手' : '後手';
        card.querySelector('.identity-side-label').textContent = label;
        card.setAttribute('aria-label', `${label}の対局者（${card.classList.contains('local') ? 'あなた' : '相手'}）`);
      }
      render();
    },
    setSnapshot(current) {
      if (current === snapshot) return;
      cancelAnimationFrame(frame);
      snapshot = current;
      mainLimit = snapshot.time_control.initial_main_ms;
      periodLimit = snapshot.time_control.byoyomi_ms;
      for (const { period } of clocks) period.textContent = `${periodLimit / 1000}″`;
      renderSnapshot();
    },
  };
}
