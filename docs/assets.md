# Replace a board with Blender and Painter assets

The appearance selector loads complete glTF packs. The shipped `development-v1` and `jade-v1` packs contain an actual `.gltf`, external `.bin`, and external PNG texture. They share one piece mesh across all kinds. The DOM glyph overlay preserves piece identity.

## Export the model from Blender

1. Use meter units and apply object scale and rotation.
2. Use Y-up output. glTF export converts Blender's axes.
3. Place the board around the grid center. The sample board spans 10 units on X and Z, with its upper face at Y=0.
4. Put a piece's origin at its base center. Its black tip points toward negative Z. Keep the footprint inside one square. The sample piece is approximately 0.8 units wide and 0.88 units long.
5. Create UVs and normals. Name the exported board node `Board` and piece node `Piece`, or use your own exact names in the manifest.
6. Name PBR materials. The samples use `BoardFinish` and `PieceFinish`.
7. Export glTF 2.0 as `.glb` or `.gltf` with local buffers and images. Keep models static. This client does not install Draco, KTX2, or animation loaders.
8. Copy the exported files into a new directory under `public/assets/packs/`.

Use the [Blender glTF export documentation](https://docs.blender.org/manual/en/5.2/addons/scene_gltf2.html) for exporter settings and material channel conventions.

## Export textures from Painter

1. Import the same mesh and preserve its UV layout.
2. Select a glTF metallic-roughness output template.
3. Export an OpenGL normal map. The green normal channel points up.
4. Export base color as sRGB. Normal, occlusion, roughness, and metallic data use linear values.
5. Pack roughness into G and metallic into B of the metallic-roughness image. Occlusion uses R. A shared ORM image can supply both occlusion and metallic-roughness.
6. Use a 1024 texture profile for the mobile pack. The manifest permits at most 2048 pixels on an edge.
7. Copy images beside the manifest or to an HTTPS CDN with CORS enabled.

The client preserves embedded glTF materials by default. Optional overrides bind to exact material names. Base color overrides use sRGB. Data maps remain linear. External overrides use `flipY=false` for glTF UV coordinates.

See Painter's [texture export instructions](https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/export/export) and [output templates](https://experienceleague.adobe.com/en/docs/substance-3d-painter/using/export/export-window/output-templates).

## Write the manifest

Copy `public/assets/packs/development-v1/manifest.json`. Update `id`, `revision`, and the resource names. Map every required piece kind, even if several kinds share one node.

The following fields define a pack.

| Field                     | Meaning                                                                        |
| ------------------------- | ------------------------------------------------------------------------------ |
| `schemaVersion`           | Exactly `1`                                                                    |
| `id`, `revision`          | Pack identity shown in diagnostics                                             |
| `board.uri`, `board.node` | Model URL and exact exported board node name                                   |
| `scale`, `yaw`            | Positive model scale and Y rotation in radians                                 |
| `board.grid.center`       | World position of square 5e, including piece base height                       |
| `board.grid.fileStep`     | Positive X step toward file 1, such as `[1,0,0]`                               |
| `board.grid.rankStep`     | Positive Z step toward rank i, such as `[0,0,1]`                               |
| `pieces`                  | A model reference for each of the 14 server piece kinds                        |
| `materials`               | Optional named base-color, normal, occlusion, and metallic-roughness overrides |
| `limits.maxTextureSize`   | `1024` or `2048`                                                               |
| `limits.maxTriangles`     | Visible board plus 40 pieces, at most `100000`                                 |

The piece kinds are `pawn`, `lance`, `knight`, `silver`, `gold`, `bishop`, `rook`, `king`, `promoted_pawn`, `promoted_lance`, `promoted_knight`, `promoted_silver`, `horse`, and `dragon`.

The first release requires axis-aligned grid vectors. Resource URLs resolve relative to the manifest. HTTPS CDN URLs are also supported. HTTP resources must share the local manifest origin. Embedded glTF buffers and images are supported. Do not use script URLs or credentials in URLs.

Imported node transforms remain part of the model. The manifest scale and yaw normalize exporter differences. The board must cover the nine-by-nine grid without exceeding its footprint. Pieces must fit inside their square and have centered base pivots. The loader rejects missing nodes, missing material names, incompatible texture roles, and excessive geometry or texture sizes.

Each pack has a 32 MiB uncompressed RGBA texture budget before mipmaps and renderer overhead. Staging can temporarily retain two packs, so keep their combined texture budget in mind. The scene rejects textures above the device limit. These are loading limits, not measured performance claims.

White pieces rotate by pi. Flipping the view changes the camera and labels. It never changes canonical USI coordinates.

## Install and check a pack

1. Add the manifest URL as an appearance option in `src/ui/App.tsx`.
2. Start the client and open `/demo`.
3. Select the new appearance. The board should change while its position stays fixed.
4. Inspect the model's orientation, grid alignment, promoted glyphs, and white pieces.
5. Make an asset URL fail and select that pack again. The previous installed appearance must remain visible.
6. Run the browser smoke script from the [README](../README.md).

The loader reports manifest, model, and texture phases. It does not invent byte percentages. A failed initial pack uses the interactive flat board. A failed replacement leaves the previous loaded pack installed. The UI offers a retry.

To regenerate the repository's small fixtures, run `node scripts/generate-packs.mjs`. Commit the generator and generated `.gltf`, `.bin`, PNG, and manifests together.
