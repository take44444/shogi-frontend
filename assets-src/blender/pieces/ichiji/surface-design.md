# Carved Seifu material design

The authored Seifu atlas, per-piece placement, physical profiles, and promotion registry are authoritative. The material reference supplies pale honey wood, fine longitudinal fibers, and glossy lacquer.

`surface.py` owns the deterministic surface specification, native mask field, bounded contour simplification, and generated maps. `generate.py` adapts the constraint graph to Blender's native constrained Delaunay triangulator. Each piece is a single closed body.

The original beveled body supplies every exterior and bottom vertex. The generator removes its single intact top polygon. Native alpha at 0.5 defines the cut boundary. Three inward distance levels define sloping walls and depressed floors, with a maximum depth of 0.008 cell widths. Narrow strokes receive native ridge samples and a shallower floor. Counters remain raised wood islands.

Each native pixel cell is divided into four triangles through its center. Every depth contour uses this same scalar field, so saddle connectivity cannot make different depth bands intersect. Ramer-Douglas-Peucker simplification bounds each retained chain against its original samples at 0.07 native pixels. Every loop survives, including loops too small to simplify. The recorded maximum is the measured maximum distance at terminal simplification chains. This bound applies to the native piecewise linear contour, not to an inferred continuous brush outline.

Blender CDT triangulates the entire convex top, with all contour bands as constraints. It supports nested counters because the top has floors rather than through-holes. Original boundary vertex IDs join the new top to the original bevel. Generated intersection vertices are resolved against source edges. Crossing constraints with different depths fail. There are no Booleans, custom shaders, or separate coincident top faces.

All 15 closed bodies pass topology, opposite edge winding, Euler characteristic two, maximum contour deviation, floor ray probes, and raised counter ray probes before material baking. `surface-geometry.json` records that preflight. Limits of 24,000 body vertices and 40,000 top triangles are enforced. Exported UV and normal splits can increase the glTF vertex count.

The planar wood and planar floor use separate loop normals from the sloping walls. Wall normals smooth within each depth band. This prevents large unconstrained exterior triangles from inheriting wall curvature. The body remains one welded topology.

Material maps use the immutable source alpha through the unchanged lettering fit. The authored crop has no dilation, erosion, or font substitution. A finite 1024-square composite samples that alpha and adds opaque wood and pigment. The original atlas remains packed in Blender as editable input. Only generated composites and PBR maps enter the GLBs. The full partially transparent source is not claimed to equal every composite texel.

Honey color combines restrained wandering fibers at multiple frequencies and low-contrast drift. Side UV charts follow length and thickness. End charts use width and thickness and a separate subtle ring field. Wood roughness is 0.46, lacquer roughness is 0.18, and metallic is zero. Normal maps describe subtle fibers only. The actual carving is geometry.

Pigment is black for nine ordinary pieces and exactly sRGB #A63200 for six promotion targets from the registry. These bytes enter an sRGB base-color map without a manual linear conversion. The browser verifier decodes the embedded PNGs and checks opaque native interiors, roughness, grain variation, and grain direction. Blender maps mark roughness and normal data as Non-Color.

Each standalone GLB embeds the two common wood and endgrain materials. After loading, the app and asset verifier canonicalize those materials across the 15 templates. The verifier compares common material settings and embedded image SHA256 hashes first, then requires two actual common material objects and six common texture objects. The 15 carved materials remain distinct.

The game and browser material verifier use the same rendering setup in `src/game-rendering.js`. A constant linear world radiance is converted to PMREM. Two groups of seven SpotLight proxies approximate the key and fill disks. Live PCF shadows and GTAO calculate contact shading. Both browser and Blender previews use AgX. Their rendering methods differ, so their screen colors and shadows are approximate and are not color calibrated. No external HDR, reference photograph, or runtime custom material shader is used.

Piece maps contain intrinsic wood and pigment color, roughness, and tangent-space fiber normals. They contain no directional lighting or board contact shadows. Three.js calculates shadows and reflections from the current pose, including an inverted piece. The app shows the initial position. Piece movement, a physical flip animation, and lettering on both faces are not implemented. See [game rendering](../../../../docs/rendering.md) for the pose verification.

`carved-macro.png` shows an oblique Bishop and Horse view in Blender. `all-pieces.png` and `game-camera.png` show the authored pieces at readable scales. See the [browser overview](../../../../docs/images/terrace-match.png) for the game display. Browser verification images and reports are saved under the ignored `test-results/` directory. The browser verifier inserts an intact top over a carved model and checks that floor validation fails. A constant wood map must fail its grain check.

`render_previews.py` refreshes the three native Blender images from saved geometry without rebaking piece maps or exporting GLBs. It applies the current environment wood materials and `preview_lighting.py` lighting recipe to temporary scenes. This recipe uses Cycles with 32 samples, denoising, and AgX at exposure zero. The script restores the open Blender state. The browser uses warmer terrace lighting with spot samples and the same AgX display transform. The studio recipe remains an authoring reference.
