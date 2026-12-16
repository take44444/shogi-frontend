import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createGameRendering } from './game-rendering.js';
import { shareCommonPieceMaterials } from './piece-materials.js';
import { createSanctuaryEnvironment, SANCTUARY_ASSET } from './sanctuary-environment.js';
import { CELL_DEPTH } from './placements.js';
import { createCameraIntro } from './camera-intro.js';
import { createMoveLights } from './move-light.js';
import { createRankedBoard } from './ranked-board.js';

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

function isDemoPawn(piece) {
  const placement = piece?.userData.placement;
  return placement?.id === 'Pawn' && placement.side === 'sente' && placement.row === 6 && placement.col === 4;
}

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
  const rendering = createGameRendering(renderer, scene, camera, [blockout.scene, ...templates.map(([, root]) => root)]);
  const sharedResources = shareCommonPieceMaterials(templates.map(([, root]) => root));
  scene.add(blockout.scene);
  const cache = new Map(templates);
  const pieces = new THREE.Group();
  scene.add(pieces);
  let selected = null;
  let hovered = null;
  let moveLightPiece = null;
  let moveLightEffect;
  let moveLights = [];
  let moveLightEnabled = true;
  let rankedBoard;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let shadowsDirty = true;
  let ambientOcclusionScale = 1;
  let depthOfField;
  const framingMeshes = [];

  let renderFrame = null;
  function renderScene(now) {
    if (moveLights.length && now !== undefined) moveLightEffect.animate(now, reducedMotion.matches);
    rendering.render({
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
      if (moveLights.length && !reducedMotion.matches) render();
    });
  }
  reducedMotion.addEventListener('change', () => { if (moveLights.length) render(); });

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

  function moveDestinations(piece) {
    if (!piece) return [];
    const { row: sourceRow, col, side } = piece.userData.placement;
    const file = new Map(pieces.children.map(piece => piece.userData.placement)
      .filter(piece => piece.col === col).map(piece => [piece.row, piece]));
    const destinations = [];
    for (let row = sourceRow - 1; row >= 0; row--) {
      const occupant = file.get(row);
      if (occupant?.side === side) break;
      destinations.push({ row, col, capture: Boolean(occupant) });
      if (occupant) break;
    }
    return destinations;
  }

  function updateMoveLights() {
    let piece = null;
    if (moveLightEnabled) {
      if (isDemoPawn(selected)) piece = selected;
      else if (isDemoPawn(hovered)) piece = hovered;
    }
    if (piece === moveLightPiece) return;

    moveLightPiece = piece;
    showMoveLights(moveDestinations(piece));
  }

  function showMoveLights(destinations) {
    moveLights = destinations;
    if (destinations.length) moveLightEffect ??= createMoveLights(renderer, scene);
    moveLightEffect?.aim(destinations);
    render();
  }

  function prepareMoveLight() {
    const destinations = moveDestinations(pieces.children.find(isDemoPawn));
    if (!destinations.length) return;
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

  function setPlacements(placements, nearSide = 'sente') {
    shadowsDirty = true;
    pieces.clear();
    for (const placement of placements) {
      const template = cache.get(placement.id);
      if (!template) throw new Error(`不明な駒: ${placement.id}`);
      const piece = template.clone(true);
      piece.position.set(placement.col - 4, 0.025, (placement.row - 4) * CELL_DEPTH);
      piece.rotation.y = placement.side === nearSide ? 0 : Math.PI;
      piece.userData.placement = { ...placement };
      pieces.add(piece);
    }
    pieces.updateMatrixWorld(true);
    selected = null;
    hovered = null;
    if (!rankedBoard) {
      if (moveLightEnabled && !moveLightEffect) prepareMoveLight();
      updateMoveLights();
    }
    render();
  }

  const resize = () => {
    const rect = canvas.parentElement.getBoundingClientRect();
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
    rendering.setSize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2));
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
    if (state.status !== 'complete' && hovered) {
      hovered = null;
      updateMoveLights();
    }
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
    let hit = raycaster.intersectObjects(pieces.children, true)[0]?.object;
    while (hit && hit.parent !== pieces) hit = hit.parent;
    return hit ?? null;
  }

  function squareAtPointer(event) {
    const piece = pieceAtPointer(event);
    if (piece) return piece.userData.placement;
    if (!raycaster.ray.intersectPlane(boardPlane, boardPoint)) return null;
    const row = Math.floor(boardPoint.z / CELL_DEPTH + 4.5);
    const col = Math.floor(boardPoint.x + 4.5);
    return row >= 0 && row < 9 && col >= 0 && col < 9 ? { row, col } : null;
  }

  canvas.addEventListener('pointermove', event => {
    if (!moveLightEnabled || event.pointerType === 'touch' || intro.snapshot().status !== 'complete') return;
    if (rankedBoard) {
      rankedBoard.hoverSquare(squareAtPointer(event));
      return;
    }
    const piece = pieceAtPointer(event);
    if (piece === hovered) return;
    hovered = piece;
    updateMoveLights();
  });
  canvas.addEventListener('pointerleave', () => {
    if (rankedBoard) {
      rankedBoard.hoverSquare(null);
      return;
    }
    hovered = null;
    updateMoveLights();
  });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || intro.snapshot().status !== 'complete') return;
    if (rankedBoard) {
      rankedBoard.selectSquare(squareAtPointer(event));
      return;
    }
    selected = pieceAtPointer(event);
    hovered = moveLightEnabled && event.pointerType !== 'touch' ? selected : null;
    updateMoveLights();
  });

  return {
    intro,
    disableMoveLight() {
      moveLightEnabled = false;
      hovered = null;
      if (rankedBoard) showMoveLights([]);
      else updateMoveLights();
    },
    setPlacements,
    setRankedPosition(snapshot, side, enabled, onMove) {
      if (!rankedBoard) {
        rankedBoard = createRankedBoard(canvas.parentElement, destinations => {
          if (moveLightEnabled) showMoveLights(destinations);
        });
        rankedBoard.setReady(intro.snapshot().status === 'complete');
        showMoveLights([]);
      }
      const placements = rankedBoard.setPosition(snapshot, side, enabled, onMove);
      if (placements) setPlacements(placements, side === 'white' ? 'gote' : 'sente');
    },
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
        const bounds = new THREE.Box3().setFromObject(blockout.scene.getObjectByName(name));
        interactionSurfaces.push(projectSurface(name, [
          [bounds.min.x, bounds.max.y, bounds.min.z], [bounds.max.x, bounds.max.y, bounds.min.z],
          [bounds.max.x, bounds.max.y, bounds.max.z], [bounds.min.x, bounds.max.y, bounds.max.z],
        ]));
      }
      const direction = camera.getWorldDirection(new THREE.Vector3());
      return {
        selected: selected ? { ...selected.userData.placement, index: pieces.children.indexOf(selected) } : null,
        moveLights: moveLights.map(destination => ({ ...destination })),
        loadedIds: [...cache.keys()],
        sharedResources,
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
        placements: pieces.children.map((piece, index) => ({ ...piece.userData.placement, index, position: piece.position.toArray() })),
        viewport: { width: rect.width, height: rect.height },
      };
    },
  };
}
