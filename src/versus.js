import './versus.css';
import { renderPlayerName } from './player-info.js';

function gaussian(distance, radius) {
  return Math.exp(-((distance / radius) ** 2));
}

function drawVersusLight(canvas) {
  const context = canvas.getContext('2d');
  if (!context) return;

  const { width, height } = canvas;
  const image = context.createImageData(width, height);
  const { data } = image;
  for (let y = 0; y < height; y++) {
    const along = (2 * y + 1) / height - 1;
    const flare = 1 / (1 + (along / 0.31) ** 2);
    const edge = along ** 4;
    const coreStrength = (1 - edge) * (1.02 - 0.88 * along ** 2 + 0.92 * flare);
    const coreWidth = 7 + 14 * flare;
    const cyanWidth = 18 + 48 * flare;
    const bloomWidth = 65 + 78 * flare;

    for (let x = 0; x < width; x++) {
      const across = x + 0.5 - width / 2;
      const core = coreStrength * gaussian(across, coreWidth);
      const cyan = (0.47 + 0.54 * flare) * gaussian(across, cyanWidth);
      const bloom = (0.4 + 0.91 * flare) * gaussian(across, bloomWidth);
      const alpha = Math.min(1, core + cyan + bloom);
      const feather = (1 - (2 * across / width) ** 4) ** 2;
      const offset = (y * width + x) * 4;
      data[offset] = 255 * (core + 0.18 * cyan + (0.15 + 0.56 * flare) * bloom) / alpha;
      data[offset + 1] = 255 * (core + cyan + 0.8 * bloom) / alpha;
      data[offset + 2] = 255;
      data[offset + 3] = 255 * alpha * feather * (1 - 0.5 * edge);
    }
  }
  context.putImageData(image, 0, 0);
}

function setPlayer(panel, side, player, fallback) {
  panel.querySelector('.versus-side').textContent = side === 'black' ? '先手' : '後手';
  const displayName = player?.display_name;
  renderPlayerName(panel, typeof displayName === 'string' && displayName.trim() ? displayName : fallback);
  if (Number.isSafeInteger(player?.rating)) panel.querySelector('.versus-rating strong').textContent = player.rating;
}

export function mountVersus(stage, { side, players }) {
  const root = stage.querySelector('#versus').content.firstElementChild.cloneNode(true);
  drawVersusLight(root.querySelector('.versus-light'));
  const local = root.querySelector('.versus-player');
  const opponent = local.cloneNode(true);
  local.after(opponent);
  const other = side === 'white' ? 'black' : 'white';
  setPlayer(local, side, players?.[side], 'あなた');
  setPlayer(opponent, other, players?.[other], '対戦相手');
  stage.append(root);

  const controller = new AbortController();
  const { signal } = controller;
  const [left, right] = root.querySelectorAll('.koharu');
  void import('./menu-character.js')
    .then(({ mountMenuCharacter }) => mountMenuCharacter(left, signal, right))
    .catch(() => {});

  const animations = root.getAnimations({ subtree: true });
  function dispose() {
    controller.abort();
    root.remove();
  }
  return {
    update(ascent) {
      for (const animation of animations) animation.currentTime = ascent * 1000;
    },
    dispose,
  };
}
