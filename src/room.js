import { createGameScene } from './game-scene.js';
import { initialPlacements } from './placements.js';
import './room.css';

try {
  const game = await createGameScene(document.querySelector('canvas'), () => {}, { theme: 'terrace', view: 'room' });
  game.setPlacements(initialPlacements());
  document.querySelector('#loading').hidden = true;
  window.environmentReview = game;
} catch (error) {
  console.error(error);
  const loading = document.querySelector('#loading');
  loading.textContent = `表示できませんでした。${error.message}`;
  loading.setAttribute('role', 'alert');
}
