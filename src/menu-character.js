import { Application, Texture, utils } from 'pixi.js';

const coreUrl = 'https://cubism.live2d.com/sdk-web/core/05/live2dcubismcore.min.js';
const assetUrls = import.meta.glob('../assets-src/live2d/koharu/floating/runtime/**/*', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
});

function runtimeUrl(path) {
  const url = assetUrls[`../assets-src/live2d/koharu/floating/runtime/${path}`];
  if (!url) throw new Error(`Missing Koharu asset: ${path}`);
  return url;
}

async function loadCore(signal) {
  if (window.Live2DCubismCore) return;
  signal.throwIfAborted();
  const script = document.createElement('script');
  script.src = coreUrl;
  script.integrity = 'sha384-MeKqhuhBpq1ZqqshjOzqDOQJ/00BuDVdnNeYgPKul9hmgROzmT17WkmUeFJ9Jlrb';
  script.crossOrigin = 'anonymous';
  script.referrerPolicy = 'no-referrer';
  let abort;
  let timeout;
  try {
    await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      timeout = setTimeout(() => reject(new Error('Cubism Core load timed out')), 8000);
      script.onload = resolve;
      script.onerror = () => reject(new Error('Cubism Core failed to load'));
      document.head.append(script);
    });
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    script.remove();
  }
}

function fadeInIdle(model, idle) {
  const fadeSeconds = 1.2;
  idle.setFadeInTime(fadeSeconds);

  // Pixi saves each blended pose. Start every fade frame from the same resting pose.
  const { internalModel } = model;
  const { parameters } = internalModel.coreModel.getModel();
  const restingPose = parameters.values.slice();
  let startTime;
  function restorePose() {
    startTime ??= model.elapsedTime;
    if (model.elapsedTime - startTime >= fadeSeconds * 1000) {
      internalModel.off('beforeMotionUpdate', restorePose);
      return;
    }
    parameters.values.set(restingPose);
  }
  internalModel.on('beforeMotionUpdate', restorePose);
}

export async function mountMenuCharacter(stage, signal) {
  signal.throwIfAborted();
  if (!utils.isWebGLSupported()) return;
  await loadCore(signal);
  signal.throwIfAborted();

  const url = runtimeUrl('koharu-floating.model3.json');
  const [response, { Cubism4ModelSettings, Live2DModel }] = await Promise.all([
    fetch(url, { signal }),
    import('pixi-live2d-display/cubism4'),
  ]);
  if (!response.ok) throw new Error('Koharu model settings failed to load');
  const settings = new Cubism4ModelSettings({ ...await response.json(), url });
  settings.resolveURL = runtimeUrl;
  // The factory awaits the moc before handling texture failures.
  await Promise.all(settings.textures.map(path => Texture.fromURL(runtimeUrl(path))));
  signal.throwIfAborted();

  const view = document.createElement('canvas');
  view.setAttribute('aria-hidden', 'true');
  const app = new Application({
    view,
    width: 1,
    height: 1,
    backgroundAlpha: 0,
    resolution: Math.min(devicePixelRatio, 2),
    antialias: true,
    powerPreference: 'low-power',
    autoStart: false,
  });
  let model;
  let resizeObserver;
  let disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    delete stage.dataset.animated;
    view.remove();
    resizeObserver?.disconnect();
    signal.removeEventListener('abort', dispose);
    view.removeEventListener('webglcontextlost', dispose);
    app.destroy(false, { children: true });
  }
  signal.addEventListener('abort', dispose, { once: true });
  view.addEventListener('webglcontextlost', dispose, { once: true });

  try {
    model = await Live2DModel.from(settings, {
      autoInteract: false,
      autoUpdate: false,
      idleMotionGroup: 'none',
      motionPreload: 'NONE',
    });
    if (disposed) {
      model.destroy();
      return;
    }

    app.stage.addChild(model);
    const { internalModel } = model;
    internalModel.breath = undefined;
    const idle = await internalModel.motionManager.loadMotion('Idle', 0);
    if (disposed) return;
    idle.setIsLoop(true);
    idle.setIsLoopFadeIn(false);
    fadeInIdle(model, idle);
    if (!await model.motion('Idle', 0) || disposed) {
      dispose();
      return;
    }

    const { width: modelWidth, height: modelHeight } = internalModel;
    function fit() {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      app.renderer.resize(width, height);
      model.scale.set(Math.min(width / modelWidth, height / modelHeight));
      model.position.set((width - model.width) / 2, (height - model.height) / 2);
    }
    fit();
    app.render();
    stage.append(view);
    stage.dataset.animated = '';
    resizeObserver = new ResizeObserver(fit);
    resizeObserver.observe(stage);
    app.ticker.maxFPS = 30;
    app.ticker.add(() => model.update(app.ticker.deltaMS));
    app.start();
  } catch (error) {
    dispose();
    throw error;
  }
}
