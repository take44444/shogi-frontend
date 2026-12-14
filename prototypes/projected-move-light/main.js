import {
  AgXToneMapping, AmbientLight, Box3, Color, DirectionalLight, FogExp2,
  Group, HemisphereLight, PerspectiveCamera, PostProcessing, Raycaster,
  Scene, SpotLight, Vector2, Vector3, WebGPURenderer,
} from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CELL_DEPTH } from '../../src/placements.js';
import { createProjectors } from './effects.js';
import { initialSelection, pieces, targetsByPiece } from './position.js';

const canvas = document.querySelector('canvas');
const status = document.querySelector('#selection');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const OPENING_DURATION = 1.2;
const MAX_OPENING_FRAME_STEP = .12;

async function start() {
  const renderer = new WebGPURenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.toneMapping = AgXToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  await renderer.init();
  document.documentElement.dataset.renderer = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2';

  const scene = new Scene();
  scene.background = new Color(0x241727);
  scene.fog = new FogExp2(0x2c1a2a, .019);
  const camera = new PerspectiveCamera(35, 1, .1, 110);
  const loader = new GLTFLoader();
  const ids = [...new Set(pieces.map(piece => piece.id))];
  const [board, terrace, ...models] = await Promise.all([
    loader.loadAsync('/models/blockout/shogi-blockout.glb'),
    loader.loadAsync('/models/environment/terrace.glb'),
    ...ids.map(id => loader.loadAsync(`/models/pieces/ichiji/${id}.glb`)),
  ]);
  const templates = new Map(ids.map((id, index) => [id, models[index].scene]));
  const boardRoot = board.scene;
  const boardBounds = new Box3().setFromObject(boardRoot.getObjectByName('Board_Blockout'));
  for (const [side, edge] of [['White', 'min'], ['Black', 'max']]) {
    const top = boardRoot.getObjectByName(`Stand_${side}_Top_Blockout`);
    const bounds = new Box3().setFromObject(top);
    const dz = boardBounds[edge].z - bounds[edge].z;
    boardRoot.traverse(object => {
      if (object.isMesh && object.name.startsWith(`Stand_${side}_`)) object.position.z += dz;
    });
  }
  const piecesRoot = new Group();
  for (const piece of pieces) {
    const mesh = templates.get(piece.id).clone(true);
    mesh.position.set(piece.col - 4, .025, (piece.row - 4) * CELL_DEPTH);
    mesh.rotation.y = piece.side === 'gote' ? Math.PI : 0;
    mesh.userData.piece = piece;
    piecesRoot.add(mesh);
  }
  for (const root of [boardRoot, piecesRoot, terrace.scene]) {
    root.traverse(object => {
      if (!object.isMesh) return;
      object.receiveShadow = true;
      object.castShadow = root !== terrace.scene && !object.name.startsWith('Board_Grid_');
    });
    scene.add(root);
  }

  const ambient = new AmbientLight(0xffd4b3, .27);
  const sky = new HemisphereLight(0xbebaf0, 0x59402f, .97);
  const key = new DirectionalLight(0xffe0c7, 1.60);
  key.position.set(-5, 10, 6);
  key.castShadow = true;
  key.shadow.camera.left = key.shadow.camera.bottom = -11;
  key.shadow.camera.right = key.shadow.camera.top = 11;
  key.shadow.camera.far = 40;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = .026;
  key.shadow.autoUpdate = false;
  key.shadow.needsUpdate = true;
  const warmSide = new SpotLight(0xff8741, 415, 28, .53, .75);
  warmSide.position.set(10, 5, -8);
  warmSide.target.position.set(8, -2, -4);
  const coolSide = new SpotLight(0x7c6cb1, 330, 28, .5, .85);
  coolSide.position.set(-9, 6, -6);
  coolSide.target.position.set(-7, -2, -4);
  scene.add(ambient, sky, key, warmSide, warmSide.target, coolSide, coolSide.target);

  const projectors = createProjectors(scene, Math.max(...[...targetsByPiece.values()].map(moves => moves.length)));
  const scenePass = pass(scene, camera);
  const beauty = scenePass.getTextureNode('output');
  const post = new PostProcessing(renderer, beauty.add(bloom(beauty, .84, .48, .75)));

  const raycaster = new Raycaster();
  let selection = pieces.find(piece => piece.square === initialSelection);
  let playback = null;
  let oblique = false;
  let dirty = true;

  function aim() {
    const targets = targetsByPiece.get(selection?.square) ?? [];
    projectors.aim(selection, targets);
    const captures = targets.filter(target => target.capture).length;
    const square = selection && `${9 - selection.col}${'一二三四五六七八九'[selection.row]}`;
    status.textContent = selection
      ? `${square}${selection.label}　移動先 ${targets.length} マス${captures ? `（駒取り ${captures}）` : ''}`
      : '先手の駒を選択';
    document.querySelector('#replay').disabled = targets.length === 0;
    document.querySelector('#clear').disabled = !selection;
    playback = targets.length > 0 ? { elapsed: 0, previousFrame: null } : null;
    dirty = true;
  }

  const updateView = () => {
    const { width, height } = canvas.parentElement.getBoundingClientRect();
    camera.aspect = width / height;
    const distance = Math.max(1, 1.07 / camera.aspect);
    if (oblique) camera.position.set(4.4, 15.9, 13.1).multiplyScalar(distance);
    else camera.position.set(0, 18.4, 6.45).multiplyScalar(distance);
    camera.lookAt(0, 0, .16);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    dirty = true;
  };
  const observer = new ResizeObserver(updateView);
  observer.observe(canvas.parentElement);
  updateView();

  document.querySelector('#angle').addEventListener('click', event => {
    oblique = !oblique;
    event.currentTarget.setAttribute('aria-pressed', String(oblique));
    updateView();
  });
  document.querySelector('#replay').addEventListener('click', aim);
  document.querySelector('#clear').addEventListener('click', () => {
    selection = null;
    aim();
  });
  canvas.addEventListener('pointerdown', event => {
    const rect = canvas.getBoundingClientRect();
    const point = new Vector2((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    raycaster.setFromCamera(point, camera);
    let hit = raycaster.intersectObjects(piecesRoot.children, true)[0]?.object;
    while (hit && hit.parent !== piecesRoot) hit = hit.parent;
    const piece = hit?.userData.piece;
    selection = piece?.side === 'sente' ? piece : null;
    aim();
  });
  reducedMotion.addEventListener('change', () => {
    if (playback) playback.previousFrame = null;
    dirty = true;
  });
  aim();
  await renderer.setAnimationLoop(now => {
    const reduce = reducedMotion.matches;
    if (!dirty && (!playback || reduce)) return;
    if (playback && !reduce) {
      if (playback.previousFrame !== null) {
        const frameSeconds = Math.max(0, now - playback.previousFrame) / 1000;
        playback.elapsed += playback.elapsed < OPENING_DURATION
          ? Math.min(frameSeconds, MAX_OPENING_FRAME_STEP)
          : frameSeconds;
      }
      playback.previousFrame = now;
    }
    const elapsed = playback?.elapsed ?? 0;
    projectors.animate(elapsed, reduce);
    post.render();
    dirty = false;
    document.documentElement.dataset.ready = 'true';
  });
}

start().catch(error => {
  console.error(error);
  status.textContent = `シーンを表示できませんでした。${error.message}`;
});
