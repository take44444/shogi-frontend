import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGameRendering } from './game-rendering.js';
import { shareCommonPieceMaterials } from './piece-materials.js';
import { createTerraceEnvironment } from './terrace-environment.js';
import { CELL_DEPTH } from './placements.js';
import { createCameraIntro } from './camera-intro.js';
import { createMoveLights } from './move-light.js';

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
  renderer.setClearColor(0x392c22);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1d151b);
  const skyline = await new THREE.TextureLoader().loadAsync('/artwork/sakura-skyline-v1.png');
  skyline.colorSpace = THREE.SRGBColorSpace;
  const skylineBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(2600, 1300), new THREE.MeshBasicMaterial({ map: skyline, color: 0x95839c }));
  skylineBackdrop.name = 'Distant_Skyline';
  skylineBackdrop.position.set(0, 24, -1000);
  scene.add(skylineBackdrop);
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
  const loader = new GLTFLoader();
  const [blockout, templates] = await Promise.all([
    loader.loadAsync('/models/blockout/shogi-blockout.glb'),
    Promise.all(manifest.pieces.map(async piece => [piece.id, (await loader.loadAsync(`/models/pieces/ichiji/${piece.exportFile}`)).scene])),
  ]);
  const environment = createTerraceEnvironment(await loader.loadAsync('/models/environment/terrace.glb'));
  scene.add(environment.root);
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
  const rendering = createGameRendering(renderer, scene, camera, [blockout.scene, ...templates.map(([, root]) => root)], environment.floorReflection);
  const sharedResources = shareCommonPieceMaterials(templates.map(([, root]) => root));
  scene.add(blockout.scene);
  const cache = new Map(templates);
  const pieces = new THREE.Group();
  scene.add(pieces);
  let selected = null;
  let moveLightEffect;
  let moveLights = [];
  let moveLightEnabled = true;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let floorProbePoints;
  let shadowsDirty = true;
  const framingMeshes = [];

  let renderFrame = null;
  function renderScene(now) {
    if (moveLights.length && now !== undefined) moveLightEffect.animate(now, reducedMotion.matches);
    rendering.render({
      updateShadows: shadowsDirty,
      updateMoveLightShadow: moveLightEffect?.needsShadowUpdate,
      bloomStrength: moveLightEffect?.bloomStrength,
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

  function setMoveLights(destinations, placement) {
    moveLights = destinations;
    if (destinations.length) moveLightEffect ??= createMoveLights(renderer, scene);
    moveLightEffect?.aim(destinations, placement);
    render();
  }

  function select(index) {
    selected = index === null ? null : pieces.children[index];
    const placement = selected?.userData.placement;
    const demoPawn = placement?.id === 'Pawn' && placement.side === 'sente' && placement.row === 6 && placement.col === 4;
    const destinations = [];
    if (moveLightEnabled && demoPawn) {
      const { col, side } = placement;
      const file = new Map(pieces.children.map(piece => piece.userData.placement)
        .filter(piece => piece.col === col).map(piece => [piece.row, piece]));
      for (let row = placement.row - 1; row >= 0; row--) {
        const occupant = file.get(row);
        if (occupant?.side === side) break;
        destinations.push({ row, col, capture: Boolean(occupant) });
        if (occupant) break;
      }
    }
    setMoveLights(destinations, placement);
  }

  function setPlacements(placements) {
    shadowsDirty = true;
    pieces.clear();
    for (const placement of placements) {
      const template = cache.get(placement.id);
      if (!template) throw new Error(`不明な駒: ${placement.id}`);
      const piece = template.clone(true);
      piece.position.set(placement.col - 4, 0.025, (placement.row - 4) * CELL_DEPTH);
      piece.rotation.y = placement.side === 'gote' ? Math.PI : 0;
      piece.userData.placement = { ...placement };
      pieces.add(piece);
    }
    select(null);
  }

  const resize = () => {
    floorProbePoints = null;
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
  const intro = createCameraIntro(camera, baseline, () => { floorProbePoints = null; render(); }, onIntroChange);
  const raycaster = new THREE.Raycaster();
  canvas.addEventListener('pointerdown', event => {
    if (intro.snapshot().status !== 'complete') return;
    const rect = canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    let hit = raycaster.intersectObjects(pieces.children, true)[0]?.object;
    while (hit && hit.parent !== pieces) hit = hit.parent;
    select(hit ? pieces.children.indexOf(hit) : null);
  });

  return {
    intro,
    disableMoveLight() {
      moveLightEnabled = false;
      setMoveLights([]);
    },
    setWarmLightsEnabled(enabled) { environment.setWarmLightsEnabled(enabled); },
    setFloorSpecularEnabled(enabled) { environment.setFloorSpecularEnabled(enabled); },
    setFloorReflectionEnabled(enabled) { environment.floorReflection.setEnabled(enabled); },
    sampleFloor(excludedRects = []) {
      renderScene();
      const gl = renderer.getContext();
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (!floorProbePoints) {
        const meshes = [];
        scene.traverseVisible(object => { if (object.isMesh) meshes.push(object); });
        floorProbePoints = [];
        const probeRay = new THREE.Raycaster();
        const canvasRect = canvas.getBoundingClientRect();
        const framingBounds = framingMeshes.map(mesh => new THREE.Box3().setFromPoints(mesh.vertices.map(point => point.clone().project(camera))));
        for (let y = 16; y < canvas.height; y += 32) for (let x = 16; x < canvas.width; x += 32) {
          const point = new THREE.Vector2(x / canvas.width * 2 - 1, y / canvas.height * 2 - 1);
          if (framingBounds.some(box => point.x >= box.min.x && point.x <= box.max.x && point.y >= box.min.y && point.y <= box.max.y)) continue;
          const screenX = canvasRect.left + x / canvas.width * canvasRect.width;
          const screenY = canvasRect.bottom - y / canvas.height * canvasRect.height;
          if (excludedRects.some(rect => screenX >= rect.left && screenX <= rect.right && screenY >= rect.top && screenY <= rect.bottom)) continue;
          probeRay.setFromCamera(point, camera);
          const hit = probeRay.intersectObjects(meshes, false)[0];
          if (environment.floorMeshes.includes(hit?.object)) floorProbePoints.push({ x, y, world: hit.point.toArray() });
        }
      }
      return floorProbePoints.map(probe => {
        const offset = (probe.y * canvas.width + probe.x) * 4;
        return { ...probe, rgba: [...pixels.slice(offset, offset + 4)] };
      });
    },
    setPlacements,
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
        background: {
          source: new URL(skylineBackdrop.material.map.image.currentSrc || skylineBackdrop.material.map.image.src).pathname,
          width: skylineBackdrop.material.map.image.width,
          height: skylineBackdrop.material.map.image.height,
          kind: 'distant-plane',
          displayOnly: scene.environment !== skylineBackdrop.material.map,
        },
        intro: intro.snapshot(),
        camera: { position: camera.position.toArray(), quaternion: camera.quaternion.toArray(), fov: camera.fov, zoom: camera.zoom, view: camera.view },
        boardBounds: { min: boardBounds.min.toArray(), max: boardBounds.max.toArray() },
        environment: environment.snapshot(camera),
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
