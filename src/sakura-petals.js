const verticalMargin = 48;
const layers = [
  {
    count: 18, size: [10, 16], duration: [12, 20], opacity: [.52, .78],
    origin: [-100, 1030], drift: [22, 38], sway: [20, 44],
  },
  {
    count: 5, size: [22, 32], duration: [7, 12], opacity: [.79, .96],
    origin: [-40, 640], drift: [36, 62], sway: [36, 68], foreground: true,
  },
];

const petalColors = [
  { edge: '#ffe9f3', center: '#f5a8c5', base: '#c45d92', curl: -.07 },
  { edge: '#fff1f5', center: '#ffc7d2', base: '#d7759e', curl: .03 },
  { edge: '#ffe4ef', center: '#ef9ac1', base: '#b962a1', curl: .12 },
  { edge: '#fff5f2', center: '#ffb5c8', base: '#cf719a', curl: -.02 },
];

function between(min, max) {
  return min + Math.random() * (max - min);
}

function drawPetalSprite({ edge, center, base, curl }) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  const ctx = sprite.getContext('2d');
  ctx.translate(32, 32);
  ctx.scale(64, 64);

  const fill = ctx.createLinearGradient(-.18, -.46, .15, .48);
  fill.addColorStop(0, edge);
  fill.addColorStop(.5, center);
  fill.addColorStop(1, base);
  ctx.fillStyle = fill;

  ctx.beginPath();
  ctx.moveTo(.12, .47);
  ctx.bezierCurveTo(-.09, .33, -.39, .07, -.34, -.22);
  ctx.bezierCurveTo(-.31, -.43, -.16, -.51, curl - .07, -.44);
  ctx.quadraticCurveTo(curl, -.41, curl + .02, -.33);
  ctx.bezierCurveTo(curl + .1, -.47, .28, -.46, .33, -.28);
  ctx.bezierCurveTo(.43, -.02, .17, .23, .12, .47);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(.08, .26);
  ctx.quadraticCurveTo(-.08, .06, curl - .1, -.29);
  ctx.lineWidth = .022;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgb(255 244 248 / .45)';
  ctx.stroke();
  return sprite;
}

function createPetal(settings, height, sprites) {
  const duration = between(...settings.duration);
  const [left, right] = settings.origin;
  return {
    age: 0,
    duration,
    startX: left + (right - left) * Math.random() ** 1.35,
    drift: between(...settings.drift),
    fallSpeed: (height + 2 * verticalMargin) / duration,
    sway: between(...settings.sway),
    lift: between(15, 36),
    flutter: between(1.35, 2.85),
    phase: between(0, 2 * Math.PI),
    size: between(...settings.size),
    rotation: between(-Math.PI, Math.PI),
    spin: between(-1.2, 1.2),
    flip: between(.9, 2),
    opacity: between(...settings.opacity),
    sprite: sprites[Math.floor(Math.random() * sprites.length)],
  };
}

function eyeClearance(x, y) {
  const distance = Math.hypot((x - 350) / 128, (y - 410) / 82);
  const fade = Math.min(1, Math.max(0, (distance - 1) * 2));
  return fade * fade * (3 - 2 * fade);
}

function paintPetal(ctx, petal, gust, foreground) {
  const { age, duration, phase, size } = petal;
  const flutter = age * petal.flutter + phase;
  const x = petal.startX + age * petal.drift + petal.sway * Math.sin(flutter) + gust * 28;
  const y = -verticalMargin + age * petal.fallSpeed + petal.lift * Math.cos(flutter) - gust * 10;
  const flip = Math.cos(age * petal.flip + phase);
  const fade = Math.min(1, age, duration - age);

  ctx.save();
  ctx.globalAlpha = petal.opacity * fade * (.9 + .1 * flip)
    * (foreground ? eyeClearance(x, y) : 1);
  ctx.translate(x, y);
  ctx.rotate(petal.rotation + age * petal.spin + .23 * Math.sin(flutter));
  ctx.scale(.16 + .84 * Math.abs(flip), 1);
  ctx.drawImage(petal.sprite, -size / 2, -size / 2, size, size);
  ctx.restore();
}

export function mountMenuPetals(character, signal) {
  const { clientWidth: width, clientHeight: height } = character.parentElement;
  const contexts = layers.map(() => {
    const canvas = document.createElement('canvas');
    canvas.className = 'menu-sakura-petals';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d');
  });
  if (contexts.some(ctx => !ctx)) return;

  const sprites = petalColors.map(drawPetalSprite);
  const [back, front] = contexts;
  character.before(back.canvas);
  character.after(front.canvas);

  const animationLayers = layers.map((settings, layerIndex) => ({
    ctx: contexts[layerIndex],
    settings,
    petals: Array.from({ length: settings.count }, (_, index) => {
      const petal = createPetal(settings, height, sprites);
      petal.age = petal.duration * (index + Math.random()) / settings.count;
      return petal;
    }),
  }));
  let frame;
  let previous;
  let elapsed = 0;

  function animate(now) {
    const delta = Math.min(.05, (now - (previous ?? now)) / 1000);
    previous = now;
    elapsed += delta;
    const gust = Math.sin(elapsed * .64) + .35 * Math.sin(elapsed * 1.33);

    for (const { ctx, settings, petals } of animationLayers) {
      ctx.clearRect(0, 0, width, height);
      for (let index = 0; index < petals.length; index += 1) {
        let petal = petals[index];
        petal.age += delta;
        if (petal.age >= petal.duration) {
          petal = createPetal(settings, height, sprites);
          petals[index] = petal;
        }
        paintPetal(ctx, petal, gust, settings.foreground);
      }
    }
    frame = requestAnimationFrame(animate);
  }

  function syncVisibility() {
    cancelAnimationFrame(frame);
    previous = undefined;
    if (!document.hidden) frame = requestAnimationFrame(animate);
  }

  document.addEventListener('visibilitychange', syncVisibility, { signal });
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame);
    back.canvas.remove();
    front.canvas.remove();
  }, { once: true });
  syncVisibility();
}
