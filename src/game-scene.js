import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createGameRendering } from './game-rendering.js';
import { countSharedPieceResources, shareCommonPieceMaterials } from './piece-materials.js';
import { createSanctuaryEnvironment, SANCTUARY_ASSET } from './sanctuary-environment.js';
import { CELL_DEPTH, initialPlacements } from './placements.js';
import { createCameraIntro } from './camera-intro.js';
import { createMoveLights } from './move-light.js';
import { createPieceMotion } from './piece-motion.js';
import { createRankedBoard } from './ranked-board.js';
import { playOneShot } from './sound.js';
import landingSound from '../assets-src/audio/shogi.mp3';

const GAME_CAMERA = { position: [0, 18.263019842939006, 6.35], elevation: 72.5, fov: 30.9, aspect: 16 / 9 };
const PLAYER_STANDS = [
  { assetSide: 'White', playerEdge: 'min' },
  { assetSide: 'Black', playerEdge: 'max' },
];
const STAND_FINISHES = {
  top: { tint: [2.05, 3.75, 2.12], roughnessScale: 0.75 },
  frame: { tint: [1.17, 2.13, 1.35], roughnessScale: 0.75 },
};
const isFramedMesh = object => object.isMesh && (object.name.startsWith('Board_') || object.name.startsWith('Stand_'));

export async function createGameScene(canvas, onIntroChange) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color().setRGB(2.1, 2.5, 3.0);
  const camera = new THREE.PerspectiveCamera(GAME_CAMERA.fov, GAME_CAMERA.aspect, 0.1, 2000);
  camera.position.fromArray(GAME_CAMERA.position);
  camera.rotation.x = -THREE.MathUtils.degToRad(GAME_CAMERA.elevation);
  camera.updateMatrixWorld();

  const response = await fetch('/models/pieces/ichiji/manifest.json');
  if (!response.ok) throw new Error(`駒の一覧を読み込めませんでした (${response.status})`);
  const manifest = await response.json();
  if (manifest.pieces?.length !== 15 || new Set(manifest.pieces.map(piece => piece.id)).size !== 15) {
    throw new Error('駒の一覧には異なる15種が必要です');
  }
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [blockout, templates, sanctuary] = await Promise.all([
    loader.loadAsync('/models/blockout/shogi-blockout.glb'),
    Promise.all(manifest.pieces.map(async piece => [piece.id, (await loader.loadAsync(`/models/pieces/ichiji/${piece.exportFile}`)).scene])),
    loader.loadAsync(SANCTUARY_ASSET),
  ]);
  blockout.scene.updateMatrixWorld(true);
  const boardBounds = new THREE.Box3().setFromObject(blockout.scene.getObjectByName('Board_Blockout'));
  const stands = {};
  for (const { assetSide, playerEdge } of PLAYER_STANDS) {
    const top = blockout.scene.getObjectByName(`Stand_${assetSide}_Top_Blockout`);
    const bounds = new THREE.Box3().setFromObject(top);
    const offset = new THREE.Vector3(0, 0, boardBounds[playerEdge].z - bounds[playerEdge].z);
    blockout.scene.traverse(object => {
      if (!object.isMesh || !object.name.startsWith(`Stand_${assetSide}_`)) return;
      const destination = object.getWorldPosition(new THREE.Vector3()).add(offset);
      object.position.copy(object.parent.worldToLocal(destination));
    });
    blockout.scene.updateMatrixWorld(true);
    stands[assetSide] = bounds.translate(offset);
  }
  const supportY = new THREE.Box3().setFromObject(blockout.scene).min.y;
  const environment = createSanctuaryEnvironment(sanctuary, boardBounds.max.x - boardBounds.min.x, supportY);
  scene.add(environment.root, ...environment.lights);
  scene.fog = environment.fog;
  const standMaterials = new Map(Object.keys(STAND_FINISHES).map(finish => [finish, new Map()]));
  blockout.scene.traverse(object => {
    if (!object.isMesh || !object.name.startsWith('Stand_')) return;
    const finish = object.name.includes('_Top_') ? 'top' : 'frame';
    const { tint, roughnessScale } = STAND_FINISHES[finish];
    const materials = standMaterials.get(finish);
    const applyFinish = material => {
      if (!material.map) return material;
      if (!materials.has(material)) {
        const clone = material.clone();
        clone.color.setRGB(...tint);
        clone.roughness *= roughnessScale;
        materials.set(material, clone);
      }
      return materials.get(material);
    };
    object.material = Array.isArray(object.material) ? object.material.map(applyFinish) : applyFinish(object.material);
  });
  const rendering = createGameRendering(renderer, scene, camera, [blockout.scene, ...templates.map(([, root]) => root)], { boardBounds, supportY });
  const sharedMaterials = shareCommonPieceMaterials(templates.map(([, root]) => root));
  scene.add(blockout.scene);
  const cache = new Map(templates);
  const sound = new Audio(landingSound);
  sound.preload = 'auto';
  const motion = createPieceMotion(cache, stands, () => playOneShot(sound));
  const { pieces } = motion;
  scene.add(pieces);
  let moveLightEffect;
  let moveLights = [];
  let rankedBoard;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shadowsDirty = true;
  let ambientOcclusionScale = 1;
  let depthOfField;
  const framingMeshes = __MATCH_VERIFICATION__ ? [] : undefined;

  let renderFrame = null;
  function renderScene(now) {
    if (motion.moving) {
      motion.animate(now, reducedMotion.matches);
      shadowsDirty = true;
    }
    if (moveLights.length && now !== undefined) moveLightEffect.animate(now, reducedMotion.matches);
    const { flightBounds } = motion;
    rendering.render({
      stableView: intro.isComplete() && !moveLights.length && (!motion.moving || Boolean(flightBounds)),
      flightBounds,
      updateShadows: shadowsDirty,
      updateMoveLightShadow: moveLightEffect?.needsShadowUpdate,
      moveLightBloom: moveLightEffect?.bloom,
      ambientOcclusionScale,
      depthOfField,
    });
    shadowsDirty = false;
  }
  function render() {
    if (renderFrame !== null) return;
    renderFrame = requestAnimationFrame(now => {
      renderFrame = null;
      renderScene(now);
      if (motion.moving || (moveLights.length && !reducedMotion.matches)) render();
    });
  }
  reducedMotion.addEventListener('change', () => { if (moveLights.length || motion.moving) render(); });
  canvas.addEventListener('webglcontextrestored', () => {
    rendering.invalidateColor();
    shadowsDirty = true;
    render();
  });

  if (__MATCH_VERIFICATION__) {
    scene.updateMatrixWorld(true);
    blockout.scene.traverse(object => {
      if (!isFramedMesh(object)) return;
      const vertices = [];
      const position = object.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        vertices.push(new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld));
      }
      framingMeshes.push({ name: object.name, vertices });
    });
  }

  function showMoveLights(destinations) {
    moveLights = destinations;
    moveLightEffect?.aim(destinations);
    render();
  }

  function prepareMoveLight() {
    const destinations = [5, 4, 3, 2].map(row => ({ row, col: 4, capture: row === 2 }));
    moveLightEffect = createMoveLights(renderer, scene);
    const { position, quaternion } = camera;
    const savedPosition = position.clone();
    const savedQuaternion = quaternion.clone();
    try {
      position.copy(baseline.position);
      quaternion.copy(baseline.quaternion);
      camera.updateMatrixWorld();
      moveLightEffect.aim(destinations);
      moveLightEffect.animate(0, true);
      rendering.prepareMoveLight(moveLightEffect);
    } finally {
      moveLightEffect.aim([]);
      position.copy(savedPosition);
      quaternion.copy(savedQuaternion);
      camera.updateMatrixWorld();
    }
  }

  function liftSource(source) {
    motion.select(source, performance.now());
    render();
  }

  let viewport;
  const resize = () => {
    const { width, height } = canvas.parentElement.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (viewport?.width === width && viewport.height === height && viewport.pixelRatio === pixelRatio) return;
    viewport = { width, height, pixelRatio };
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    rankedBoard?.positionControls();
    rendering.setSize(width, height, pixelRatio);
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement);
  window.addEventListener('resize', resize);
  const baseline = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov, zoom: camera.zoom };
  resize();
  const boardFocus = boardBounds.getCenter(new THREE.Vector3());
  boardFocus.y = boardBounds.max.y;
  const intro = createCameraIntro(camera, { ...environment.introApproach, boardFocus }, baseline, (progress, focusDistance) => {
    environment.setIntroProgress(progress);
    ambientOcclusionScale = THREE.MathUtils.lerp(5, 1, THREE.MathUtils.smoothstep(progress, 0.35, 0.91));
    const blur = 1 - THREE.MathUtils.smoothstep(progress, 0.57, 0.96);
    depthOfField = blur > 0 ? { focusDistance, strength: blur } : undefined;
    render();
  }, state => {
    rankedBoard?.setReady(state.status === 'complete');
    onIntroChange?.(state);
  });
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const boardPoint = new THREE.Vector3();
  function pieceAtPointer(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    if (motion.moving) return null;
    let hit = raycaster.intersectObjects(pieces.children, true)[0]?.object;
    while (hit && hit.parent !== pieces) hit = hit.parent;
    return hit ?? null;
  }

  function squareAtPointer(event) {
    const piece = pieceAtPointer(event);
    if (piece && piece.userData.row !== undefined) return piece.userData;
    if (!raycaster.ray.intersectPlane(boardPlane, boardPoint)) return null;
    const row = Math.floor(boardPoint.z / CELL_DEPTH + 4.5);
    const col = Math.floor(boardPoint.x + 4.5);
    return row >= 0 && row < 9 && col >= 0 && col < 9 ? { row, col } : null;
  }

  canvas.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || !intro.isComplete()) return;
    rankedBoard?.hoverSquare(squareAtPointer(event));
  });
  canvas.addEventListener('pointerleave', () => rankedBoard?.hoverSquare(null));
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !intro.isComplete()) return;
    event.preventDefault();
    rankedBoard?.selectSquare(squareAtPointer(event));
  });

  motion.setPosition(initialPlacements(), 'sente');
  prepareMoveLight();

  async function waitForFirstFrame() {
    await new Promise(requestAnimationFrame);
    const gl = renderer.getContext();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return;
    gl.flush();
    while (!intro.isComplete() && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) {
      await new Promise(requestAnimationFrame);
    }
    gl.deleteSync(fence);
  }

  return {
    intro,
    waitForFirstFrame,
    setRankedPosition(snapshot, side, enabled, onMove) {
      if (!rankedBoard) {
        rankedBoard = createRankedBoard(canvas.parentElement, showMoveLights, liftSource, placement => motion.point(placement).project(camera));
        rankedBoard.setReady(intro.isComplete());
      }
      const change = rankedBoard.setPosition(snapshot, side, enabled, onMove);
      if (!change) return;
      if (shadowsDirty || motion.moving) rendering.invalidateColor();
      motion.setPosition(change.placements, side === 'white' ? 'gote' : 'sente', change.move, performance.now());
      shadowsDirty = true;
      render();
    },
    ...(__MATCH_VERIFICATION__ && {
      snapshot() {
        scene.updateMatrixWorld(true);
        const rect = canvas.getBoundingClientRect();
        const framedMeshes = framingMeshes.map(({ name, vertices }) => {
          const bounds = new THREE.Box3().setFromPoints(vertices.map(point => point.clone().project(camera)));
          const corners = [];
          for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
            corners.push([x, y, z]);
          }
          return { name, corners };
        });
        const fitCorners = framedMeshes.flatMap(mesh => mesh.corners);
        pieces.traverse(object => {
          if (!object.isMesh) return;
          const bounds = new THREE.Box3().setFromObject(object);
          for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
            fitCorners.push(new THREE.Vector3(x, y, z).project(camera).toArray());
          }
        });
        const projectSurface = (name, corners) => ({ name, polygon: corners.map(([x, y, z]) => {
          const point = new THREE.Vector3(x, y, z).project(camera);
          return [rect.left + (point.x + 1) * rect.width / 2, rect.top + (1 - point.y) * rect.height / 2];
        }) });
        const interactionSurfaces = [projectSurface('board-playing-plane', [
          [-4.5, 0, -4.5 * CELL_DEPTH], [4.5, 0, -4.5 * CELL_DEPTH],
          [4.5, 0, 4.5 * CELL_DEPTH], [-4.5, 0, 4.5 * CELL_DEPTH],
        ])];
        for (const side of ['White', 'Black']) {
          const name = `Stand_${side}_Top_Blockout`;
          const bounds = stands[side];
          interactionSurfaces.push(projectSurface(name, [
            [bounds.min.x, bounds.max.y, bounds.min.z], [bounds.max.x, bounds.max.y, bounds.min.z],
            [bounds.max.x, bounds.max.y, bounds.max.z], [bounds.min.x, bounds.max.y, bounds.max.z],
          ]));
        }
        const direction = camera.getWorldDirection(new THREE.Vector3());
        return {
          moveLights: moveLights.map(destination => ({ ...destination })),
          loadedIds: [...cache.keys()],
          sharedResources: countSharedPieceResources(sharedMaterials),
          clearAlpha: renderer.getClearAlpha(),
          intro: intro.snapshot(),
          depthOfField: depthOfField ? { ...depthOfField } : null,
          camera: { position: camera.position.toArray(), quaternion: camera.quaternion.toArray(), fov: camera.fov, zoom: camera.zoom, view: camera.view },
          boardBounds: { min: boardBounds.min.toArray(), max: boardBounds.max.toArray() },
          environment: environment.snapshot(),
          elevation: THREE.MathUtils.radToDeg(Math.asin(Math.abs(direction.y))),
          projection: 'perspective',
          fitCorners,
          framedMeshes,
          interactionSurfaces,
          boardFrontFace: projectSurface('board-front-face', [
            [boardBounds.min.x, boardBounds.max.y, boardBounds.max.z], [boardBounds.max.x, boardBounds.max.y, boardBounds.max.z],
            [boardBounds.max.x, boardBounds.min.y, boardBounds.max.z], [boardBounds.min.x, boardBounds.min.y, boardBounds.max.z],
          ]),
          placements: pieces.children.map((piece, index) => ({ ...piece.userData, index, position: piece.position.toArray(), rotation: piece.rotation.toArray() })),
          viewport: { width: rect.width, height: rect.height },
        };
      },
    }),
  };
}
