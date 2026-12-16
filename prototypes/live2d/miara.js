import './miara.css';

const preview = document.createElement('figure');
preview.className = 'miara-preview';
preview.innerHTML = `
  <div class="miara-stage">
    <canvas role="img" aria-label="Live2Dサンプルキャラクターのミアラ"></canvas>
  </div>
  <figcaption>本作品のキャラクターには株式会社Live2Dの著作物が用いられています。</figcaption>
`;
document.querySelector('.matchmaking-actions').before(preview);

const stage = preview.querySelector('.miara-stage');
const view = stage.querySelector('canvas');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const { Application, live2d } = window.PIXI;
const app = new Application({
  view,
  backgroundAlpha: 0,
  resolution: Math.min(devicePixelRatio, 2),
  autoDensity: true,
  antialias: true,
  autoStart: !reducedMotion,
});

const modelUrl = new URL('./local/runtime/miara_pro_t04.model3.json', import.meta.url).href;
const modelSettings = await (await fetch(modelUrl)).json();
const { Moc, Textures } = modelSettings.FileReferences;
const model = await live2d.Live2DModel.from(
  { ...modelSettings, url: modelUrl, FileReferences: { Moc, Textures } },
  { autoInteract: false, autoUpdate: false },
);
const { internalModel } = model;
const { coreModel } = internalModel;
internalModel.breath = undefined;
const showFairy = new URLSearchParams(location.search).get('fairy') === '1';
let breathPhase = 0;

function applyIdlePose() {
  const inhale = (1 - Math.cos(breathPhase)) / 2;
  coreModel.setParameterValueById('ParamAngleX', 0);
  coreModel.setParameterValueById('ParamEyeBallX', -0.52);
  coreModel.setParameterValueById('ParamEyeBallY', -0.18);
  coreModel.setParameterValueById('ParamBreath', 0.36 * inhale);
  coreModel.setParameterValueById('ParamBodyAngleX', 0.75 * inhale);
  coreModel.setParameterValueById('ParamHairSide', 0.045 * Math.sin(breathPhase - 0.3));
  coreModel.setPartOpacityById('PartFairy', Number(showFairy));
}

internalModel.on('beforeModelUpdate', applyIdlePose);
applyIdlePose();
coreModel.update();

const modelWidth = model.width;
const modelHeight = model.height;
app.stage.addChild(model);
model.anchor.set(0.5, 0.45);

app.ticker.add(() => {
  const delta = app.ticker.deltaMS;
  breathPhase = (breathPhase + delta * (2 * Math.PI / 5600)) % (2 * Math.PI);
  model.update(delta);
});

new ResizeObserver(([{ contentRect: { width, height } }]) => {
  const framing = getComputedStyle(stage);
  const center = Number(framing.getPropertyValue('--miara-center'));
  const heightZoom = Number(framing.getPropertyValue('--miara-height-zoom'));
  const lift = parseFloat(framing.getPropertyValue('--miara-lift'));
  app.renderer.resize(width, height);
  const scale = Math.min(2.2 * width / modelWidth, heightZoom * height / modelHeight);
  model.scale.set(scale);
  model.position.set(width * (1 - center), model.anchor.y * modelHeight * scale - lift);
  app.render();
  preview.dataset.ready = 'true';
}).observe(stage);
