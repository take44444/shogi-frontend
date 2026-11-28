import {
  AmbientLight,
  DirectionalLight,
  Group,
  OrthographicCamera,
  Scene,
  Vector3,
  type Object3D,
} from 'three';
import { WebGPURenderer } from 'three/webgpu';
import type { LoadedPack } from '../assets/loadPack';
import type { PieceKind, Position, Side, Square } from '../protocol/decode';

export type BoardPresentation = { position: Position; orientation: Side };
export type RendererStatus = 'initializing' | 'webgpu' | 'webgl' | 'dom';
export type FrameInfo = {
  backend: 'webgpu' | 'webgl';
  pack: string;
  geometries: number;
  textures: number;
};
type Options = {
  signal: AbortSignal;
  reducedMotion: boolean;
  onStatus: (status: RendererStatus) => void;
  onFrame: (info: FrameInfo) => void;
};
export type BoardScene = Awaited<ReturnType<typeof createBoardScene>>;
type PieceInstance = {
  object: Object3D;
  kind: PieceKind;
  owner: Side;
  target: Vector3;
};

export async function createBoardScene(
  canvas: HTMLCanvasElement,
  options: Options,
) {
  const scene = new Scene();
  scene.add(new AmbientLight(0xffffff, 2.4));
  const light = new DirectionalLight(0xfff2db, 3);
  light.position.set(-5, 15, -4);
  scene.add(light);
  const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
  let renderer: WebGPURenderer | null = null;
  let currentCanvas = canvas;
  let backend: RendererStatus = 'initializing';
  let alive = true;
  let rendererGeneration = 0;
  let packGeneration = 0;
  let pack: LoadedPack | null = null;
  const stagedPacks = new Set<LoadedPack>();
  let visuals = new Group();
  scene.add(visuals);
  let instances = new Map<Square, PieceInstance>();
  let view: BoardPresentation | null = null;
  let width = 1,
    height = 1,
    dpr = 1;
  let frame: number | null = null;
  let drawing = false,
    dirty = false,
    needsCompile = true;
  let rendererWork = Promise.resolve();

  function compile(
    objects: Object3D,
    candidate: WebGPURenderer,
    staged?: LoadedPack,
    signal?: AbortSignal,
  ) {
    const ownGeneration = rendererGeneration;
    if (staged) stagedPacks.add(staged);
    const work = rendererWork.then(async () => {
      try {
        if (
          !alive ||
          signal?.aborted ||
          candidate !== renderer ||
          ownGeneration !== rendererGeneration
        )
          throw new DOMException('Compilation cancelled', 'AbortError');
        await candidate.compileAsync(objects, camera, scene);
      } finally {
        if (staged) {
          if (
            !alive ||
            signal?.aborted ||
            candidate !== renderer ||
            ownGeneration !== rendererGeneration
          )
            staged.resetGpuResources();
          stagedPacks.delete(staged);
        }
      }
    });
    rendererWork = work.catch(() => {});
    return work;
  }

  function disposeRenderer(
    candidate: WebGPURenderer,
    { initialized = true, resetPacks = true } = {},
  ) {
    candidate.onDeviceLost = () => {};
    if (resetPacks) {
      pack?.resetGpuResources();
      stagedPacks.forEach((staged) => staged.resetGpuResources());
    }
    // r181 dispose() starts init again after failed init through setAnimationLoop(null).
    if (initialized) candidate.dispose();
    const actual = candidate.backend;
    if (
      'device' in actual &&
      actual.device &&
      typeof actual.device === 'object' &&
      'destroy' in actual.device &&
      typeof actual.device.destroy === 'function'
    )
      actual.device.destroy();
    if (
      !initialized &&
      'gl' in actual &&
      actual.gl instanceof WebGL2RenderingContext
    )
      actual.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  function setStatus(status: RendererStatus) {
    backend = status;
    if (alive) options.onStatus(status);
  }
  function textureLimit(candidate: WebGPURenderer) {
    const actual = candidate.backend;
    if ('gl' in actual && actual.gl instanceof WebGL2RenderingContext)
      return Number(actual.gl.getParameter(actual.gl.MAX_TEXTURE_SIZE));
    if (
      'device' in actual &&
      actual.device &&
      typeof actual.device === 'object' &&
      'limits' in actual.device
    ) {
      const limits: unknown = actual.device.limits;
      if (
        limits &&
        typeof limits === 'object' &&
        'maxTextureDimension2D' in limits &&
        typeof limits.maxTextureDimension2D === 'number'
      )
        return limits.maxTextureDimension2D;
    }
    return 1024;
  }
  function updateCamera() {
    if (!pack || !view) return;
    const { center, fileStep, rankStep } = pack.manifest.board.grid;
    camera.left = -fileStep[0] * 5;
    camera.right = fileStep[0] * 5;
    camera.top = rankStep[2] * 5;
    camera.bottom = -rankStep[2] * 5;
    camera.position.set(center[0], center[1] + 30, center[2]);
    camera.up.set(0, 0, view.orientation === 'black' ? -1 : 1);
    camera.lookAt(...center);
    camera.updateProjectionMatrix();
  }
  function worldPosition(square: Square, loaded: LoadedPack) {
    const { center, fileStep, rankStep } = loaded.manifest.board.grid;
    return new Vector3(...center)
      .addScaledVector(new Vector3(...fileStep), Number(square[0]) - 5)
      .addScaledVector(new Vector3(...rankStep), square.charCodeAt(1) - 101);
  }
  function updatePieces(animate: boolean) {
    if (!pack || !view) return;
    const removed = [...instances.entries()].filter(([square, instance]) => {
      const next = view?.position.board.get(square);
      return (
        !next || next.kind !== instance.kind || next.owner !== instance.owner
      );
    });
    for (const [square] of removed) instances.delete(square);
    const reusable = removed.map(([, instance]) => instance);
    for (const [square, piece] of view.position.board) {
      const target = worldPosition(square, pack);
      let instance = instances.get(square);
      if (!instance) {
        const reuseIndex = reusable.findIndex(
          (old) => old.kind === piece.kind && old.owner === piece.owner,
        );
        instance =
          reuseIndex < 0 ? undefined : reusable.splice(reuseIndex, 1)[0];
        if (!instance) {
          const object = new Group();
          object.add(pack.pieces[piece.kind].clone(true));
          object.rotation.y = piece.owner === 'white' ? Math.PI : 0;
          instance = { object, kind: piece.kind, owner: piece.owner, target };
          visuals.add(object);
          object.position.copy(target);
          needsCompile = true;
        }
        instances.set(square, instance);
      }
      instance.target = target;
      if (!animate || options.reducedMotion)
        instance.object.position.copy(target);
    }
    for (const instance of reusable) visuals.remove(instance.object);
  }
  function scheduleDraw() {
    dirty = true;
    if (!alive || !renderer || frame !== null || drawing || document.hidden)
      return;
    frame = requestAnimationFrame(() => {
      frame = null;
      void draw();
    });
  }
  async function draw() {
    const active = renderer;
    const ownGeneration = rendererGeneration;
    if (!active || !alive || document.hidden) return;
    drawing = true;
    dirty = false;
    let moving = false;
    for (const instance of instances.values()) {
      if (
        instance.object.position.distanceToSquared(instance.target) > 0.0001
      ) {
        instance.object.position.lerp(
          instance.target,
          options.reducedMotion ? 1 : 0.3,
        );
        moving = true;
      } else instance.object.position.copy(instance.target);
    }
    try {
      if (needsCompile) {
        needsCompile = false;
        await compile(scene, active);
      }
      if (!alive || ownGeneration !== rendererGeneration) return;
      active.render(scene, camera);
      if (pack && (backend === 'webgpu' || backend === 'webgl'))
        options.onFrame({
          backend,
          pack: `${pack.manifest.id}@${pack.manifest.revision}`,
          geometries: active.info.memory.geometries,
          textures: active.info.memory.textures,
        });
    } catch {
      if (alive && ownGeneration === rendererGeneration) recover();
    } finally {
      drawing = false;
      if (moving || dirty) scheduleDraw();
    }
  }
  function replaceCanvas() {
    const next = document.createElement('canvas');
    next.className = currentCanvas.className;
    next.setAttribute('aria-hidden', 'true');
    currentCanvas.removeEventListener('webglcontextlost', contextLost);
    currentCanvas.replaceWith(next);
    currentCanvas = next;
    next.addEventListener('webglcontextlost', contextLost);
  }
  function recover() {
    if (backend === 'webgl') {
      rendererGeneration++;
      packGeneration++;
      currentCanvas.removeEventListener('webglcontextlost', contextLost);
      const previous = renderer;
      renderer = null;
      setStatus('dom');
      void rendererWork.then(() => {
        if (previous) disposeRenderer(previous);
      });
    } else void initialize(true);
  }
  function contextLost(event: Event) {
    event.preventDefault();
    if (alive) recover();
  }
  async function initialize(forceWebGL = false) {
    const ownGeneration = ++rendererGeneration;
    packGeneration++;
    const previous = renderer;
    renderer = null;
    setStatus('initializing');
    await rendererWork;
    if (previous) disposeRenderer(previous);
    if (!alive || ownGeneration !== rendererGeneration) return;
    if (previous || currentCanvas.width > 1) replaceCanvas();
    let candidate: WebGPURenderer | null = null;
    let initialized = false;
    try {
      candidate = new WebGPURenderer({
        canvas: currentCanvas,
        antialias: true,
        alpha: true,
        forceWebGL,
      });
      candidate.onDeviceLost = () => {
        if (alive && ownGeneration === rendererGeneration) recover();
      };
      await candidate.init();
      initialized = true;
      if (
        !alive ||
        options.signal.aborted ||
        ownGeneration !== rendererGeneration
      ) {
        disposeRenderer(candidate, { resetPacks: false });
        return;
      }
      renderer = candidate;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      setStatus(
        'isWebGLBackend' in renderer.backend &&
          renderer.backend.isWebGLBackend === true
          ? 'webgl'
          : 'webgpu',
      );
      needsCompile = true;
      scheduleDraw();
    } catch {
      if (candidate)
        disposeRenderer(candidate, { initialized, resetPacks: false });
      if (!alive || ownGeneration !== rendererGeneration) return;
      if (!forceWebGL) {
        replaceCanvas();
        await initialize(true);
      } else setStatus('dom');
    }
  }
  function visibility() {
    if (!document.hidden) scheduleDraw();
    else if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
  }
  function dispose() {
    if (!alive) return;
    alive = false;
    rendererGeneration++;
    packGeneration++;
    if (frame !== null) cancelAnimationFrame(frame);
    document.removeEventListener('visibilitychange', visibility);
    currentCanvas.removeEventListener('webglcontextlost', contextLost);
    options.signal.removeEventListener('abort', dispose);
    const previous = renderer;
    renderer = null;
    scene.remove(visuals);
    visuals.clear();
    instances.clear();
    void rendererWork.then(() => {
      if (previous) disposeRenderer(previous);
      pack?.release();
      pack = null;
    });
    scene.clear();
    currentCanvas.remove();
  }
  currentCanvas.addEventListener('webglcontextlost', contextLost);
  document.addEventListener('visibilitychange', visibility);
  options.signal.addEventListener('abort', dispose, { once: true });
  await initialize();
  if (options.signal.aborted) dispose();
  return {
    setView(next: BoardPresentation) {
      if (!alive) return;
      const flipped = view?.orientation !== next.orientation;
      view = next;
      updatePieces(true);
      if (flipped) updateCamera();
      scheduleDraw();
    },
    async setPack(next: LoadedPack | null, signal?: AbortSignal) {
      if (!alive) throw new Error('Board scene is disposed');
      if (next === pack) return;
      if (next && renderer && next.maxTextureSize > textureLimit(renderer))
        throw new Error('Textures exceed this device limit');
      const ownGeneration = ++packGeneration;
      const activeRenderer = renderer;
      const staged = new Group();
      if (next) staged.add(next.board.clone(true));
      const stagedInstances = new Map<Square, PieceInstance>();
      if (next && view)
        for (const [square, piece] of view.position.board) {
          const object = new Group();
          object.add(next.pieces[piece.kind].clone(true));
          object.rotation.y = piece.owner === 'white' ? Math.PI : 0;
          const target = worldPosition(square, next);
          object.position.copy(target);
          staged.add(object);
          stagedInstances.set(square, { object, ...piece, target });
        }
      if (activeRenderer)
        await compile(staged, activeRenderer, next ?? undefined, signal);
      if (
        !alive ||
        signal?.aborted ||
        ownGeneration !== packGeneration ||
        activeRenderer !== renderer
      )
        throw new DOMException('Asset installation cancelled', 'AbortError');
      const old = pack;
      scene.remove(visuals);
      visuals = staged;
      scene.add(visuals);
      instances = new Map();
      pack = next;
      instances = stagedInstances;
      updateCamera();
      updatePieces(false);
      needsCompile = true;
      old?.release();
      scheduleDraw();
    },
    resize(nextWidth: number, nextHeight: number, nextDpr: number) {
      if (!alive) return;
      width = Math.max(1, nextWidth);
      height = Math.max(1, nextHeight);
      dpr = Math.min(1.5, Math.max(1, nextDpr));
      renderer?.setPixelRatio(dpr);
      renderer?.setSize(width, height, false);
      scheduleDraw();
    },
    dispose,
  };
}
