import { Vector3 } from 'three';
import type { PackManifest } from '../assets/manifest';
import type { Square } from '../protocol/decode';

export function worldPosition(
  square: Square,
  grid: PackManifest['board']['grid'],
) {
  const { center, fileStep, rankStep } = grid;
  return new Vector3(...center)
    .addScaledVector(new Vector3(...fileStep), 5 - Number(square[0]))
    .addScaledVector(new Vector3(...rankStep), square.charCodeAt(1) - 101);
}
