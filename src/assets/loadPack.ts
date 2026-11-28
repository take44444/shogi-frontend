import {
  Box3,
  Group,
  LoadingManager,
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { parsePack, resourceUrl, type PackManifest } from './manifest';
import { pieceKinds, type PieceKind } from '../protocol/decode';

export type LoadedPack = {
  manifest: PackManifest;
  board: Object3D;
  pieces: Record<PieceKind, Object3D>;
  maxTextureSize: number;
  resetGpuResources(): void;
  release(): void;
};
type Progress = 'manifest' | 'models' | 'textures' | 'ready';
export async function loadPack(
  url: string,
  {
    signal,
    onProgress = () => {},
  }: { signal: AbortSignal; onProgress?: (phase: Progress) => void },
): Promise<LoadedPack> {
  const base = new URL(url, location.href);
  resourceUrl(base.href, new URL(location.href));
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  let released = false;
  function resetGpuResources() {
    if (released) return;
    geometries.forEach((geometry) => geometry.dispose());
    materials.forEach((material) => material.dispose());
    textures.forEach((texture) => texture.dispose());
  }
  function release() {
    if (released) return;
    resetGpuResources();
    released = true;
    const closed = new Set<ImageBitmap>();
    textures.forEach((texture) => {
      const image: unknown = texture.source.data;
      if (
        typeof ImageBitmap !== 'undefined' &&
        image instanceof ImageBitmap &&
        !closed.has(image)
      ) {
        closed.add(image);
        image.close();
      }
    });
  }
  function collect(root: Object3D) {
    root.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material)
        ? object.material
        : [object.material]) {
        materials.add(material);
        for (const value of Object.values(material))
          if (value instanceof Texture) textures.add(value);
      }
    });
  }
  function cancelled() {
    if (signal.aborted)
      throw new DOMException('Pack load cancelled', 'AbortError');
  }
  try {
    onProgress('manifest');
    const response = await fetch(base, { signal });
    if (!response.ok) throw new Error(`Manifest HTTP ${response.status}`);
    const manifest = parsePack(await response.json(), base);
    cancelled();
    const manager = new LoadingManager();
    manager.setURLModifier((uri) => {
      if (
        /^data:(application\/octet-stream|image\/(png|jpeg));base64,/.test(
          uri,
        ) &&
        uri.length < 8_000_000
      )
        return uri;
      if (uri.startsWith('blob:')) return uri;
      return resourceUrl(uri, base);
    });
    const loader = new GLTFLoader(manager);
    const models = new Map<string, Promise<GLTF>>();
    onProgress('models');
    const refs = [
      manifest.board,
      ...pieceKinds.map((kind) => manifest.pieces[kind]),
    ];
    for (const ref of refs) {
      if (models.has(ref.uri)) continue;
      models.set(
        ref.uri,
        loader.loadAsync(ref.uri).then((gltf) => {
          collect(gltf.scene);
          return gltf;
        }),
      );
    }
    const modelResults = await Promise.allSettled(models.values());
    const failed = modelResults.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
    cancelled();
    async function node(
      ref: PackManifest['board'] | PackManifest['pieces'][PieceKind],
    ) {
      const gltf = await models.get(ref.uri);
      const source = gltf?.scene.getObjectByName(ref.node);
      if (!source) throw new Error(`Missing glTF node: ${ref.node}`);
      const group = new Group();
      group.scale.setScalar(ref.scale);
      group.rotation.y = ref.yaw;
      group.add(source.clone(true));
      group.updateMatrixWorld(true);
      return group;
    }
    const board = await node(manifest.board);
    const pieces = {
      pawn: await node(manifest.pieces.pawn),
      lance: await node(manifest.pieces.lance),
      knight: await node(manifest.pieces.knight),
      silver: await node(manifest.pieces.silver),
      gold: await node(manifest.pieces.gold),
      bishop: await node(manifest.pieces.bishop),
      rook: await node(manifest.pieces.rook),
      king: await node(manifest.pieces.king),
      promoted_pawn: await node(manifest.pieces.promoted_pawn),
      promoted_lance: await node(manifest.pieces.promoted_lance),
      promoted_knight: await node(manifest.pieces.promoted_knight),
      promoted_silver: await node(manifest.pieces.promoted_silver),
      horse: await node(manifest.pieces.horse),
      dragon: await node(manifest.pieces.dragon),
    };
    const { center, fileStep, rankStep } = manifest.board.grid;
    const boardBounds = new Box3().setFromObject(board);
    if (
      boardBounds.isEmpty() ||
      boardBounds.min.x > center[0] - 4.5 * fileStep[0] ||
      boardBounds.max.x < center[0] + 4.5 * fileStep[0] ||
      boardBounds.min.z > center[2] - 4.5 * rankStep[2] ||
      boardBounds.max.z < center[2] + 4.5 * rankStep[2]
    )
      throw new Error('Board does not cover its grid');
    const boardSize = boardBounds.getSize(new Vector3());
    if (boardSize.x > 10.5 * fileStep[0] || boardSize.z > 10.5 * rankStep[2])
      throw new Error('Board exceeds grid footprint');
    let maxPieceTriangles = 0;
    function triangles(object: Object3D) {
      let count = 0;
      object.traverse((child) => {
        if (child instanceof Mesh)
          count +=
            (child.geometry.index?.count ??
              child.geometry.getAttribute('position').count) / 3;
      });
      return count;
    }
    for (const piece of Object.values(pieces)) {
      const bounds = new Box3().setFromObject(piece);
      const size = bounds.getSize(new Vector3());
      if (
        bounds.isEmpty() ||
        size.x > fileStep[0] * 0.97 ||
        size.z > rankStep[2] * 0.97 ||
        size.y > Math.max(fileStep[0], rankStep[2]) ||
        bounds.min.y < -0.05 ||
        Math.abs((bounds.max.x + bounds.min.x) / 2) > fileStep[0] * 0.2 ||
        Math.abs((bounds.max.z + bounds.min.z) / 2) > rankStep[2] * 0.2
      )
        throw new Error(
          'Piece exceeds square footprint or has an invalid pivot',
        );
      maxPieceTriangles = Math.max(maxPieceTriangles, triangles(piece));
    }
    if (
      triangles(board) + 40 * maxPieceTriangles >
      manifest.limits.maxTriangles
    )
      throw new Error('Pack exceeds visible triangle budget');
    onProgress('textures');
    const textureCache = new Map<string, Promise<Texture>>();
    async function texture(uri: string, color: boolean) {
      let pending = textureCache.get(uri);
      if (!pending) {
        pending = new TextureLoader(manager).loadAsync(uri).then((loaded) => {
          textures.add(loaded);
          loaded.flipY = false;
          loaded.colorSpace = color ? SRGBColorSpace : NoColorSpace;
          return loaded;
        });
        textureCache.set(uri, pending);
      }
      const loaded = await pending;
      if ((loaded.colorSpace === SRGBColorSpace) !== color)
        throw new Error('A texture cannot use both color and data roles');
      return loaded;
    }
    for (const [name, overrides] of Object.entries(manifest.materials)) {
      const named = [...materials].filter((material) => material.name === name);
      if (!named.length) throw new Error(`Missing material: ${name}`);
      const baseColor = overrides.baseColor
        ? await texture(overrides.baseColor, true)
        : undefined;
      const normal = overrides.normal
        ? await texture(overrides.normal, false)
        : undefined;
      const occlusion = overrides.occlusion
        ? await texture(overrides.occlusion, false)
        : undefined;
      const orm = overrides.metallicRoughness
        ? await texture(overrides.metallicRoughness, false)
        : undefined;
      for (const material of named) {
        if (!(material instanceof MeshStandardMaterial))
          throw new Error('Texture overrides require a glTF PBR material');
        if (baseColor) material.map = baseColor;
        if (normal) material.normalMap = normal;
        if (occlusion) material.aoMap = occlusion;
        if (orm) {
          material.roughnessMap = orm;
          material.metalnessMap = orm;
        }
        material.needsUpdate = true;
      }
    }
    cancelled();
    let maxTextureSize = 0;
    let pixels = 0;
    for (const texture of textures) {
      const size = textureSize(texture);
      maxTextureSize = Math.max(maxTextureSize, size.width, size.height);
      pixels += size.width * size.height;
    }
    if (
      maxTextureSize > manifest.limits.maxTextureSize ||
      pixels * 4 > 32 * 1024 * 1024
    )
      throw new Error('Pack exceeds texture budget');
    onProgress('ready');
    return {
      manifest,
      board,
      pieces,
      maxTextureSize,
      resetGpuResources,
      release,
    };
  } catch (error) {
    release();
    throw error;
  }
}
function textureSize(texture: Texture): { width: number; height: number } {
  const value: unknown = texture.source.data;
  if (
    value &&
    typeof value === 'object' &&
    'width' in value &&
    'height' in value &&
    typeof value.width === 'number' &&
    typeof value.height === 'number'
  )
    return { width: value.width, height: value.height };
  throw new Error('Texture has no image dimensions');
}
