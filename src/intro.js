import './match.css';
import './intro.css';
import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';

const stage = document.querySelector('.match-stage');
const shell = document.querySelector('.stage-shell');
const loading = document.querySelector('#loading');
const play = document.querySelector('#intro-play');
const pause = document.querySelector('#intro-pause');
const skip = document.querySelector('#intro-skip');
const progress = document.querySelector('#intro-progress');
const position = document.querySelector('#intro-position');
function fitStage() {
  stage.style.setProperty('--stage-scale', Math.min(shell.clientWidth / 1600, shell.clientHeight / 900));
}
fitStage();
window.addEventListener('resize', fitStage);

function updateIntro(intro) {
  progress.value = intro.progress;
  const label = { playing: '再生中', paused: '一時停止', complete: '完了' }[intro.status];
  position.textContent = `${Math.round(intro.progress * 100)}% · ${label}`;
  progress.setAttribute('aria-valuetext', position.textContent);
  play.textContent = intro.status === 'complete' ? 'もう一度再生' : '再生';
  play.disabled = intro.status === 'playing';
  pause.disabled = intro.status !== 'playing';
  skip.disabled = intro.status === 'complete';
}

try {
  const game = await createGameScene(document.querySelector('canvas'), () => {}, { theme: 'terrace', intro: true, onIntroChange: updateIntro });
  game.setPlacements(initialPlacements());
  loading.hidden = true;
  progress.disabled = false;
  play.addEventListener('click', () => game.intro.play());
  pause.addEventListener('click', () => game.intro.pause());
  skip.addEventListener('click', () => game.intro.skip());
  progress.addEventListener('input', () => game.intro.seek(Number(progress.value)));
  window.introReview = game;
} catch (error) {
  console.error(error);
  loading.textContent = `表示できませんでした。${error.message}。ページを再読み込みして確認してください。`;
  loading.setAttribute('role', 'alert');
}
