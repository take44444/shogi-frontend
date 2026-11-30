# Animated renderer comparison experiment

This throwaway experiment compares two render treatments before any production adoption. It uses existing exported assets and renders on demand while paused, or every frame during playback. It creates no lightmaps, static AO, or baked geometry shading.

| Button | Treatment |
| --- | --- |
| B | Native-informed constant world, disk light proxies, AgX, exposure 1 |
| C | Exactly B plus dynamic GTAO |

B and C share one scene, renderer, camera, placement list, geometry, materials, and timeline. Switching B/C preserves time and every animated transform. C only adds GTAO. The promotion clip starts with the initial 40 pieces plus six promoted pieces. The capture clip relocates the opposing center pawn one square ahead of the moving pawn. Switching back restores the base 46-piece layout. It differs from the production initial-40 layout. The fixed camera uses the native game camera transform, orthographic width 22.1675243378, and 16:9 framing. The controls sit above a centered 16:9 canvas, at most 1600 pixels wide.

Run from the repository root with installed dependencies:

```sh
npm run dev
# Open /experiments/render-comparison/
node experiments/render-comparison/capture.mjs
```

Set `CHROMIUM_PATH` to use an installed browser. Otherwise capture uses Playwright's default browser. Capture starts and closes Vite on an ephemeral port. Verification uses a 640×800 browser viewport and a 640×360 canvas to keep software GPU runs practical. Images and JSON go to ignored `test-results/render-comparison/`. The script captures B/C at five times in each clip and checks shared transforms, byte-identical AO bypass at six poses, visible local AO, and changing shading outside the animated geometry. It samples board clearance and continuity every half second, checks deterministic seeks, and drives playback, pause, scrub, restart, speed, clip, and variant controls. It records browser and shader errors, keyframe images, and `motion-contact-sheet.png`. Set `COMPARISON_CLIP=promotion` or `COMPARISON_CLIP=capture` to run one clip with the shared controls and write `evidence-promotion.json` or `evidence-capture.json`. The default runs both clips and writes `evidence.json`. `COMPARISON_CONTROLS_ONLY=1` resumes the shared control checks from the selected existing evidence file after a control-only fix. It preserves the passed pose evidence. Software GPU captures support visual and correctness checks, not runtime performance claims.

The shared timeline is `{ clipId, time, playback, rate }`. Time is in seconds. Both clips last five seconds and start paused. Promotion lifts the front-center pawn, eases it forward, flips it 180 degrees about its geometry center, and lands it. Capture first lifts the opposing pawn clear, then approaches and lands the active pawn while the opposing pawn turns, moves to an empty board area, and lands. The opposing pawn stays visible throughout transport. These are motion experiments. They do not implement shogi rules, a handstand destination, or a promoted backside glyph.

`animation.js` contains the clip registry and deterministic motion sampling. The scene applies every sample from the saved base transforms, so backwards seeks also restore visibility and the other clip's fixture. A rotated geometry bounding box determines center-pivot clearance. Playback uses elapsed wall time and one animation frame request. Playback pauses at the end. The controls above the canvas share this timeline.

Native values come from `assets-src/blender/pieces/ichiji/render-evidence.json`. The saved `game-camera.png` is copied into the capture output for reference. The browser never starts or modifies Blender.

B uses linear world radiance `[0.65, 0.67, 0.70] * 0.34`. A 512×256 constant HDR texture passes through PMREM. Before any screenshots, the capture checks six roughness-1 face samples against that radiance. Smaller inputs exposed an atlas-width mismatch in the installed Three 0.181.1 PMREM GGX path. At cube size 128, allocation and filtering use the same width. No dependency is patched.

The native key disk has center `[-6, 10, 4]`, diameter 6, power 1900, and linear color `[1, 0.973, 0.94]` in Three coordinates. The fill has center `[4, 10, 2]`, diameter 7, power 350, and color `[0.88, 0.91, 1]`. Each disk uses seven spot proxies. One center has weight 1/4. Six ring points each have weight 1/8 at `radius * sqrt(2/3)`. Their positions, targets, intensities, and shadow settings are recorded in every B and C snapshot.

The fixed intensity convention is `power / pi`, distributed by those weights. It preserves the native key-to-fill ratio without image-based color fitting. It is an approximate conversion, not a Cycles radiometric equivalence. Spot proxies omit the emitter cosine within their cones and do not integrate a continuous disk for specular highlights. Seven key samples provide live 2048-pixel PCF shadows, with discrete penumbra steps. The key uses depth bias -0.0003, normal bias 0.008, and PCF radius 1 to avoid planar self-shadow acne. These offsets limit fine carving shadows. Shadow cameras cover the visible floor corners. The capture checks their projected bounds. Fill proxies do not cast shadows. Raster lacks native indirect bounce. No unshadowed area light or extra directional key is added.

C uses world-space GTAO radius 0.32, thickness 0.55, and blend intensity 0.65. The denoiser uses radius 8 and 32 samples. GTAO uses the orthographic camera's depth projection. It estimates visible geometry contacts and corners from screen depth and normals. It misses offscreen occluders and cannot replace native indirect transport.

The common pipeline is `RenderPass`, optional `GTAOPass`, then `OutputPass`. It uses a linear half-float target with four MSAA samples. Only `OutputPass` applies tone mapping and the sRGB transfer. The AO bypass check detects accidental compositing or tone-mapping differences between B and C.

`window.renderComparison` exposes the following experiment-only API:

| Method | Behavior |
| --- | --- |
| `ready` | Promise for loaded models and initial render |
| `setVariant("aligned" or "aligned-ao")` | Select B or C without changing time |
| `setClip("promotion" or "capture")` | Pause and reset the chosen clip to zero |
| `seek(seconds)` | Clamp finite seconds to the current clip duration and render |
| `play()` / `pause()` | Control the shared timeline |
| `setRate(number)` | Clamp finite playback speed to 0.1 through 2 |
| `snapshot()` | Timeline, clip durations, placements, animated transforms, visibility, world and screen bounds, camera, lighting, AO, and PMREM diagnostics |
| `setAOBypass(boolean)` / `setAOOnly(boolean)` | AO diagnostics |
| `pixels()` | Current canvas RGBA bytes |

The normal UI offers 0.25×, 0.5×, 1×, and 2× playback. Seeking to the end pauses. Restart resets to zero and remains paused. Invalid clip IDs, variant IDs, nonnumeric times, and nonfinite times or rates throw.
