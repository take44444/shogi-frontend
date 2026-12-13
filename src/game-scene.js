import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGameRendering } from './game-rendering.js';
import { shareCommonPieceMaterials } from './piece-materials.js';
import { createTerraceEnvironment } from './terrace-environment.js';
import { CELL_DEPTH } from './placements.js';
import { createCameraIntro } from './camera-intro.js';

const GAME_CAMERA = { elevation: 67, fov: 30, padding: 1.02, aspect: 16 / 9, topReserve: 240 + 16 + 16, bottomMargin: 16 };
const PLAYER_STANDS = [
  { side: 'gote', assetSide: 'White', playerEdge: 'min' },
  { side: 'sente', assetSide: 'Black', playerEdge: 'max' },
];
const isFittedSurface = object => object.name.startsWith('Board_Grid_') || /^Stand_(White|Black)_(Top_|Apron_|Gold_)/.test(object.name);
const isFramedMesh = object => object.isMesh && (object.name.startsWith('Board_') || object.name.startsWith('Stand_'));

export async function createGameScene(canvas, { view = 'game', intro: enableIntro = false, onIntroChange } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setClearColor(0x392c22);
  const scene = new THREE.Scene();
  let skylineBackdrop = null;
  scene.background = new THREE.Color(0x1d151b);
  if (view === 'game') {
    const skyline = await new THREE.TextureLoader().loadAsync('/artwork/sakura-skyline-v1.png');
    skyline.colorSpace = THREE.SRGBColorSpace;
    skylineBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(2600, 1300), new THREE.MeshBasicMaterial({ map: skyline, color: 0x95839c }));
    skylineBackdrop.name = 'Distant_Skyline';
    skylineBackdrop.position.set(0, 24, -1000);
    skylineBackdrop.castShadow = false;
    skylineBackdrop.receiveShadow = false;
    scene.add(skylineBackdrop);
  }
  const camera = new THREE.PerspectiveCamera(view === 'room' ? 47 : GAME_CAMERA.fov, GAME_CAMERA.aspect, 0.1, view === 'room' ? 500 : 2000);
  const elevation = THREE.MathUtils.degToRad(GAME_CAMERA.elevation);
  camera.position.set(0, 22 * Math.sin(elevation), 22 * Math.cos(elevation));
  camera.lookAt(0, 0, 0);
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
  if (view === 'room') {
    camera.position.fromArray(environment.camera.position);
    camera.lookAt(new THREE.Vector3(...environment.camera.target));
    camera.updateMatrixWorld();
  }
  blockout.scene.updateMatrixWorld(true);
  const boardBounds = new THREE.Box3().setFromObject(blockout.scene.getObjectByName('Board_Blockout'));
  const standAlignment = PLAYER_STANDS.map(binding => {
    const top = blockout.scene.getObjectByName(`Stand_${binding.assetSide}_Top_Blockout`);
    const before = new THREE.Box3().setFromObject(top);
    const offsetZ = boardBounds[binding.playerEdge].z - before[binding.playerEdge].z;
    const members = [];
    blockout.scene.traverse(object => {
      if (!object.isMesh || !object.name.startsWith(`Stand_${binding.assetSide}_`)) return;
      const beforePosition = object.getWorldPosition(new THREE.Vector3());
      const destination = beforePosition.clone().add(new THREE.Vector3(0, 0, offsetZ));
      object.position.copy(object.parent.worldToLocal(destination));
      members.push({ name: object.name, before: beforePosition.toArray(), after: object.getWorldPosition(new THREE.Vector3()).toArray() });
    });
    blockout.scene.updateMatrixWorld(true);
    const after = new THREE.Box3().setFromObject(top);
    return { ...binding, offsetZ, before: { min: before.min.toArray(), max: before.max.toArray() }, after: { min: after.min.toArray(), max: after.max.toArray() }, members };
  });
  const standMaterials = new Map();
  blockout.scene.traverse(object => {
    if (!object.isMesh || !object.name.startsWith('Stand_')) return;
    const lacquer = material => {
      if (!standMaterials.has(material)) {
        const clone = material.clone();
        if (material.map) clone.color.setRGB(0.32, 0.24, 0.95);
        standMaterials.set(material, clone);
      }
      return standMaterials.get(material);
    };
    object.material = Array.isArray(object.material) ? object.material.map(lacquer) : lacquer(object.material);
  });
  const rendering = createGameRendering(renderer, scene, camera, [blockout.scene, ...templates.map(([, root]) => root)]);
  const sharedResources = shareCommonPieceMaterials(templates.map(([, root]) => root));
  scene.add(blockout.scene);
  const cache = new Map(templates);
  const pieces = new THREE.Group();
  scene.add(pieces);
  const outline = new THREE.Box3Helper(new THREE.Box3(), 0xf6d080);
  outline.visible = false;
  scene.add(outline);
  let selected = null;
  let floorProbePoints;
  let intro = null;
  let shadowsDirty = true;
  const framingMeshes = [];

  let renderFrame = null;
  function renderScene() {
    rendering.render({ updateShadows: shadowsDirty });
    shadowsDirty = false;
  }
  function render() {
    if (renderFrame !== null) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = null;
      renderScene();
    });
  }

  function fit() {
    const points = [];
    scene.updateMatrixWorld(true);
    blockout.scene.traverse(object => {
      if (!isFramedMesh(object)) return;
      const vertices = [];
      const position = object.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        const point = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
        vertices.push(point);
        if (isFittedSurface(object)) points.push(point.clone().applyMatrix4(camera.matrixWorldInverse));
      }
      framingMeshes.push({ name: object.name, vertices });
    });
    const bounds = new THREE.Box3().setFromPoints(points);
    const centerX = bounds.getCenter(new THREE.Vector3()).x;
    const horizontal = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const vertical = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const upper = 1 - 2 * GAME_CAMERA.topReserve / 900;
    const lower = -1 + 2 * GAME_CAMERA.bottomMargin / 900;
    let minimum = Math.max(...points.map(point => GAME_CAMERA.padding * Math.abs(point.x - centerX) / (tanHalfFov * camera.aspect) + point.z));
    const verticalRange = distance => ({
      min: Math.max(...points.map(point => point.y - upper * tanHalfFov * (distance - point.z))),
      max: Math.min(...points.map(point => point.y - lower * tanHalfFov * (distance - point.z))),
    });
    let maximum = minimum + 100;
    for (let step = 0; step < 50; step++) {
      const distance = (minimum + maximum) / 2;
      const range = verticalRange(distance);
      if (range.min <= range.max) maximum = distance;
      else minimum = distance;
    }
    const range = verticalRange(maximum);
    camera.position.addScaledVector(horizontal, centerX).addScaledVector(vertical, (range.min + range.max) / 2);
    const backward = new THREE.Vector3(0, 0, 1).applyQuaternion(camera.quaternion);
    camera.position.addScaledVector(backward, maximum);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function select(index) {
    selected = index === null ? null : pieces.children[index];
    outline.visible = Boolean(selected);
    if (selected) outline.box.setFromObject(selected);
    render();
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
    render();
  }

  const raycaster = new THREE.Raycaster();
  canvas.addEventListener('pointerdown', event => {
    if (intro && intro.snapshot().status !== 'complete') return;
    const rect = canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1);
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(pointer, camera);
    let hit = raycaster.intersectObjects(pieces.children, true)[0]?.object;
    while (hit && hit.parent !== pieces) hit = hit.parent;
    select(hit ? pieces.children.indexOf(hit) : null);
  });
  const resize = () => {
    floorProbePoints = null;
    const rect = canvas.parentElement.getBoundingClientRect();
    if (camera.isPerspectiveCamera) { camera.aspect = rect.width / rect.height; camera.updateProjectionMatrix(); }
    rendering.setSize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2));
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement);
  window.addEventListener('resize', resize);
  if (view === 'game') fit();
  const baseline = { position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov, zoom: camera.zoom };
  resize();
  if (enableIntro) intro = createCameraIntro(camera, baseline, () => { floorProbePoints = null; render(); }, onIntroChange);

  return {
    intro,
    setWarmLightsEnabled(enabled) { environment.setWarmLightsEnabled(enabled); },
    setFloorSpecularEnabled(enabled) { environment.setFloorSpecularEnabled(enabled); },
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
    capture() { renderScene(); return canvas.toDataURL('image/png'); },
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
        loadedIds: [...cache.keys()],
        sharedResources,
        rendering: rendering.snapshot(),
        background: skylineBackdrop ? {
          source: new URL(skylineBackdrop.material.map.image.currentSrc || skylineBackdrop.material.map.image.src).pathname,
          width: skylineBackdrop.material.map.image.width,
          height: skylineBackdrop.material.map.image.height,
          kind: 'distant-plane',
          displayOnly: scene.environment !== skylineBackdrop.material.map,
          position: skylineBackdrop.position.toArray(),
          size: [skylineBackdrop.geometry.parameters.width, skylineBackdrop.geometry.parameters.height],
        } : null,
        view,
        intro: intro?.snapshot() ?? null,
        camera: { position: camera.position.toArray(), quaternion: camera.quaternion.toArray(), fov: camera.fov },
        boardBounds: (() => { const box = new THREE.Box3().setFromObject(blockout.scene.getObjectByName('Board_Blockout')); return { min: box.min.toArray(), max: box.max.toArray() }; })(),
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
        standAlignment,
        placements: pieces.children.map((piece, index) => {
          const point = new THREE.Vector3().setFromMatrixPosition(piece.matrixWorld).project(camera);
          const id = piece.userData.placement.id;
          const surface = manifest.surfaceEvidence[id];
          let material;
          piece.traverse(object => {
            if (object.isMesh && object.material.name === 'Carved_' + id) material = object.material;
          });
          const pigment = new THREE.Color().setRGB(...surface.pigmentSrgb, THREE.SRGBColorSpace);
          return { ...piece.userData.placement, pigmentLinearColor: pigment.toArray(), carvedPbr: Boolean(material?.map && material?.roughnessMap && material?.normalMap && !material.transparent), index, rotation: piece.rotation.y, position: piece.position.toArray(), screen: [rect.left + (point.x + 1) * rect.width / 2, rect.top + (1 - point.y) * rect.height / 2] };
        }),
        viewport: { width: rect.width, height: rect.height, pixelRatio: renderer.getPixelRatio() },
      };
    },
  };
}
