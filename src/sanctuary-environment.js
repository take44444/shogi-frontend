import * as THREE from 'three';

export const SANCTUARY_ASSET = '/models/environment/sanctuary.glb';
export const SANCTUARY_LIGHT_LAYER = 3;

const BOARD_WIDTH_METERS = 0.33;
const TIER_NAMES = ['01', '02', '03', '04'].map(number => `Sanctuary_Tier_${number}`);
const NON_CASTERS = new Set(['Sanctuary_Floor', 'Sanctuary_Foundation', 'Sanctuary_Sand']);

function neutralizeStoneLighting(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    'outgoingLight = vec3(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722)));\n#include <opaque_fragment>',
  );
}

function createSun(opening, supportY, scale) {
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.2);
  sun.name = 'Sanctuary_Sun';
  sun.target.position.set(0, supportY, 0);
  sun.position.copy(opening).lerp(sun.target.position, -1);
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.mapSize.set(2048, 2048);
  const extent = 7.5 * scale;
  Object.assign(sun.shadow.camera, {
    left: -extent, right: extent, top: extent, bottom: -extent,
    near: 0.15 * scale, far: 16 * scale,
  });
  sun.shadow.normalBias = 0.006 * scale;
  sun.shadow.bias = -0.0002;
  sun.shadow.radius = 3;
  sun.shadow.camera.updateProjectionMatrix();
  return sun;
}

function createDaylightShafts(source, floorY, scale, visibility) {
  const shafts = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(2, 1);
  const ribbons = [
    { offset: [-0.71, -0.16], spread: [0.20, 0.44], strength: 0.07 },
    { offset: [-0.30, 0.05], spread: [0.18, 0.42], strength: 0.09 },
    { offset: [0.00, 0.00], spread: [0.29, 0.55], strength: 0.12 },
    { offset: [0.36, 0.07], spread: [0.19, 0.43], strength: 0.10 },
    { offset: [0.68, 0.13], spread: [0.12, 0.32], strength: 0.06 },
  ];
  for (const { offset: [x, z], spread, strength } of ribbons) {
    const start = source.clone().add(new THREE.Vector3(x * scale, 0.45 * scale, z * scale));
    const end = new THREE.Vector3(x * scale * 0.75, floorY + 0.09 * scale, z * scale * 0.75);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        start: { value: start },
        end: { value: end },
        spread: { value: new THREE.Vector2(...spread).multiplyScalar(scale) },
        strength: { value: strength },
        visibility,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform vec3 start;
        uniform vec3 end;
        uniform vec2 spread;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 center = mix(start, end, uv.y);
          vec3 across = normalize(cross(end - start, cameraPosition - center));
          vec3 point = center + across * mix(spread.x, spread.y, uv.y) * (uv.x * 2.0 - 1.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.0);
        }
      `,
      fragmentShader: `
        uniform float strength;
        uniform float visibility;
        varying vec2 vUv;
        void main() {
          float across = 1.0 - smoothstep(0.13, 0.50, abs(vUv.x - 0.5));
          float along = smoothstep(0.0, 0.07, vUv.y) * (1.0 - smoothstep(0.52, 1.0, vUv.y));
          gl_FragColor = vec4(vec3(1.0), across * along * strength * visibility);
        }
      `,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.layers.set(SANCTUARY_LIGHT_LAYER);
    shafts.add(mesh);
  }
  return shafts;
}

export function createSanctuaryEnvironment(asset, boardWidth, supportY) {
  const root = asset.scene;
  const tierMeshes = TIER_NAMES.map(name => {
    const mesh = root.getObjectByName(name);
    if (!mesh) throw new Error(`石台の段を読み込めませんでした (${name})`);
    return mesh;
  });
  const opening = root.getObjectByName('Sanctuary_Daylight');
  if (!opening) throw new Error('聖所の光源位置を読み込めませんでした');
  const floor = root.getObjectByName('Sanctuary_Floor');
  const ceiling = root.getObjectByName('Sanctuary_Ceiling');
  if (!floor || !ceiling) throw new Error('聖所の床と天井を読み込めませんでした');

  const scale = boardWidth / BOARD_WIDTH_METERS;
  const firstStep = new THREE.Box3().setFromObject(tierMeshes[0]);
  const localSupportY = new THREE.Box3().setFromObject(tierMeshes.at(-1)).max.y;
  const tiers = __MATCH_VERIFICATION__ && tierMeshes.map(mesh => {
    const box = new THREE.Box3().setFromObject(mesh);
    return { name: mesh.name, min: box.min.toArray(), max: box.max.toArray() };
  });
  const groundY = supportY - localSupportY * scale;
  root.scale.setScalar(scale);
  root.position.y = groundY;
  root.updateMatrixWorld(true);
  const approachBackZ = new THREE.Box3().setFromObject(floor).max.z;
  const ceilingY = new THREE.Box3().setFromObject(ceiling).min.y;
  root.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = !NON_CASTERS.has(object.name);
    object.receiveShadow = true;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      material.metalness = 0;
      material.metalnessMap = null;
      material.onBeforeCompile = neutralizeStoneLighting;
    }
  });

  const source = opening.getWorldPosition(new THREE.Vector3());
  const sun = createSun(source, supportY, scale);
  const skyBounce = new THREE.PointLight(0xc7d8ef, 8 * scale ** 2, 4.8 * scale);
  skyBounce.position.copy(source).add(new THREE.Vector3(-0.2, -0.55, -0.7).multiplyScalar(scale));
  const ambient = new THREE.HemisphereLight(0xd3d8e1, 0x5d5951, 0.58);
  const visibility = { value: 1 };
  const shafts = createDaylightShafts(source, supportY, scale, visibility);

  return {
    root,
    lights: [sun, sun.target, skyBounce, ambient, shafts],
    introApproach: {
      scale,
      groundY,
      stepFrontZ: firstStep.max.z * scale,
      stepTopY: firstStep.max.y * scale + groundY,
      approachBackZ,
      ceilingY,
    },
    fog: new THREE.FogExp2(0x333333, 0.034 / scale),
    setIntroProgress(progress) {
      shafts.visible = progress < 0.83;
      visibility.value = 1 - THREE.MathUtils.smoothstep(progress, 0.62, 0.83);
    },
    ...(__MATCH_VERIFICATION__ && {
      snapshot() {
        return {
          asset: SANCTUARY_ASSET,
          metersToWorld: scale,
          supportY,
          groundY,
          approachBackZ,
          ceilingY,
          daylight: source.toArray(),
          shaftsVisible: shafts.visible,
          tiers,
        };
      },
    }),
  };
}
