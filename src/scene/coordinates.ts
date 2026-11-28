import { Vector3 } from 'three';
import type { PackManifest } from '../assets/manifest';
import type { Square } from '../protocol/decode';

export function worldPosition(
  square: Square,
  grid: PackManifest['board']['grid'],
) {
  const { center, fileStep, rankStep } = grid;
  return new Vector3(...center)
    .addScaledVector(new Vector3(...fileStep), Number(square[0]) - 5)
    .addScaledVector(new Vector3(...rankStep), square.charCodeAt(1) - 101);
}
