import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGameRendering } from './game-rendering.js';
import { shareCommonPieceMaterials } from './piece-materials.js';
import { CELL_DEPTH } from './placements.js';

const GAME_CAMERA = { elevation: 67, padding: 1.02, aspect: 16 / 9 };
const isFramedMesh = object => object.isMesh && (object.name.startsWith('Board_') || object.name.startsWith('Stand_'));

export async function createGameScene(canvas, onSelect) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setClearColor(0x392c22);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-10, 10, 6, -6, 0.1, 100);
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
  const rendering = createGameRendering(renderer, scene, camera, [blockout.scene, ...templates.map(([, root]) => root)]);
  const sharedResources = shareCommonPieceMaterials(templates.map(([, root]) => root));
  const placeholders = [];
  blockout.scene.traverse(object => { if (object.name.startsWith('Piece_Blockout_')) placeholders.push(object); });
  if (placeholders.length !== 40) throw new Error(`仮の駒が40枚ではありません (${placeholders.length})`);
  placeholders.forEach(object => object.removeFromParent());
  scene.add(blockout.scene);
  const cache = new Map(templates);
  const pieces = new THREE.Group();
  scene.add(pieces);
  const outline = new THREE.Box3Helper(new THREE.Box3(), 0xf6d080);
  outline.visible = false;
  scene.add(outline);
  let selected = null;
  let baseline;
  const framingMeshes = [];

  let renderFrame = null;
  function render() {
    if (renderFrame !== null) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = null;
      rendering.render();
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
        points.push(point.clone().applyMatrix4(camera.matrixWorldInverse));
      }
      framingMeshes.push({ name: object.name, vertices });
    });
    const bounds = new THREE.Box3().setFromPoints(points);
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());
    const horizontal = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const vertical = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.position.addScaledVector(horizontal, center.x).addScaledVector(vertical, center.y);
    const width = Math.max(size.x, size.y * GAME_CAMERA.aspect) * GAME_CAMERA.padding;
    camera.left = -width / 2;
    camera.right = width / 2;
    camera.top = width / GAME_CAMERA.aspect / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    baseline = camera.position.clone();
  }

  function select(index) {
    selected = index === null ? null : pieces.children[index];
    outline.visible = Boolean(selected);
    if (selected) outline.box.setFromObject(selected);
    onSelect(selected ? { ...selected.userData.placement, index } : null);
    render();
  }

  function setPlacements(placements) {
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
    const rect = canvas.parentElement.getBoundingClientRect();
    rendering.setSize(rect.width, rect.height, Math.min(window.devicePixelRatio || 1, 2));
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement);
  window.addEventListener('resize', resize);
  fit();
  resize();

  return {
    manifest,
    setPlacements,
    select,
    resetCamera() { camera.position.copy(baseline); camera.zoom = 1; camera.updateProjectionMatrix(); render(); },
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
      const direction = camera.getWorldDirection(new THREE.Vector3());
      return {
        loadedIds: [...cache.keys()],
        sharedResources,
        rendering: rendering.snapshot(),
        placeholders: (() => { let count = 0; scene.traverse(object => { if (object.name.startsWith('Piece_Blockout_')) count++; }); return count; })(),
        elevation: THREE.MathUtils.radToDeg(Math.asin(Math.abs(direction.y))),
        projection: camera.isOrthographicCamera ? 'orthographic' : 'perspective',
        fitCorners,
        framedMeshes,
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
