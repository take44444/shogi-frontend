import { z } from 'zod';
import { pieceSchema } from '../protocol/decode';

const finite = z.number().finite();
const vector = z.tuple([finite, finite, finite]);
export function resourceUrl(value: string, base: URL): string {
  const url = new URL(value, base);
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(url.origin === base.origin && url.protocol === 'http:'))
  )
    throw new Error('Assets require HTTPS or the same local origin');
  return url.href;
}
export function parsePack(value: unknown, baseUrl: URL) {
  const resource = z
    .string()
    .min(1)
    .transform((uri, context) => {
      try {
        return resourceUrl(uri, baseUrl);
      } catch (error) {
        context.addIssue({
          code: 'custom',
          message:
            error instanceof Error ? error.message : 'Invalid resource URL',
        });
        return z.NEVER;
      }
    });
  const model = z.object({
    uri: resource,
    node: z.string().min(1),
    scale: finite.positive().max(100),
    yaw: finite.min(-Math.PI * 2).max(Math.PI * 2),
  });
  return z
    .object({
      schemaVersion: z.literal(1),
      id: z.string().min(1).max(80),
      revision: z.string().min(1).max(80),
      board: model.extend({
        grid: z
          .object({ center: vector, fileStep: vector, rankStep: vector })
          .refine(
            (grid) =>
              grid.fileStep[0] > 0 &&
              grid.fileStep[0] <= 10 &&
              grid.rankStep[2] > 0 &&
              grid.rankStep[2] <= 10 &&
              grid.fileStep[1] === 0 &&
              grid.fileStep[2] === 0 &&
              grid.rankStep[0] === 0 &&
              grid.rankStep[1] === 0,
            'Grid requires positive X file and positive Z rank axes',
          ),
      }),
      pieces: z.record(pieceSchema, model),
      materials: z.record(
        z.string().min(1),
        z.object({
          baseColor: resource.optional(),
          normal: resource.optional(),
          occlusion: resource.optional(),
          metallicRoughness: resource.optional(),
        }),
      ),
      limits: z.object({
        maxTextureSize: z.union([z.literal(1024), z.literal(2048)]),
        maxTriangles: z.number().int().positive().max(100000),
      }),
    })
    .parse(value);
}
export type PackManifest = ReturnType<typeof parsePack>;
