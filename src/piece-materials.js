const COMMON_MATERIALS = new Set(['Honey_Wood', 'Honey_Endgrain']);

export function shareCommonPieceMaterials(roots) {
  const canonical = new Map();
  const discarded = new Set();
  for (const root of roots) {
    root.traverse(object => {
      if (!object.isMesh) return;
      const share = material => {
        if (!COMMON_MATERIALS.has(material.name)) return material;
        const existing = canonical.get(material.name);
        if (!existing) {
          canonical.set(material.name, material);
          return material;
        }
        if (material !== existing) discarded.add(material);
        return existing;
      };
      object.material = Array.isArray(object.material)
        ? object.material.map(share)
        : share(object.material);
    });
  }
  for (const material of discarded) {
    for (const texture of new Set([material.map, material.roughnessMap, material.normalMap])) {
      texture?.dispose();
    }
    material.dispose();
  }
  return canonical;
}

export function countSharedPieceResources(canonical) {
  const textures = new Set();
  for (const material of canonical.values()) {
    for (const texture of [material.map, material.roughnessMap, material.normalMap]) {
      if (texture) textures.add(texture);
    }
  }
  return { commonMaterials: canonical.size, commonTextures: textures.size };
}
