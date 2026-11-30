# Runtime lighting comparison experiment

This throwaway experiment compares three render treatments before any production adoption. It uses existing exported assets and renders on demand. It creates no lightmaps, static AO, or baked geometry shading.

| Button | Treatment |
| --- | --- |
| A | Existing `setupGameLighting`, including RoomEnvironment, hemisphere, ACES, exposure 1.05, and current shadow settings |
| B | Native-informed constant world, disk light proxies, AgX, exposure 1 |
| C | Exactly B plus dynamic GTAO |

All variants share one scene, renderer, camera, placement list, geometry, and materials. The comparison layout contains the initial 40 pieces plus six promoted pieces. It differs from the production initial-40 layout. The fixed camera uses the native game camera transform, orthographic width 22.1675243378, and 16:9 framing. The controls sit above a centered 16:9 canvas, at most 1600 pixels wide.

Run from the repository root with installed dependencies:

```sh
npm run dev
# Open /experiments/render-comparison/
node experiments/render-comparison/capture.mjs
```

Set `CHROMIUM_PATH` to use an installed browser. Otherwise capture uses Playwright's default browser. Capture starts and closes Vite on an ephemeral port. The browser viewport is 1664×1100. Each default image captures the 1600×900 canvas without controls. Images and JSON go to ignored `test-results/render-comparison/`. The script drives the visible variant, move, flip, reset, and AO bypass controls. It checks equal default transforms, equal B and C light settings, byte-identical B and AO-bypassed C pixels, local AO differences, and changed shading outside a moved pawn's geometry bounds. It records browser and shader errors. Software GPU captures support visual and correctness checks, not runtime performance claims.

Native values come from `assets-src/blender/pieces/ichiji/render-evidence.json`. The saved `game-camera.png` is copied into the capture output for reference. The browser never starts or modifies Blender.

B uses linear world radiance `[0.65, 0.67, 0.70] * 0.34`. A 512×256 constant HDR texture passes through PMREM. Before any screenshots, the capture checks six roughness-1 face samples against that radiance. Smaller inputs exposed an atlas-width mismatch in the installed Three 0.181.1 PMREM GGX path. At cube size 128, allocation and filtering use the same width. No dependency is patched.

The native key disk has center `[-6, 10, 4]`, diameter 6, power 1900, and linear color `[1, 0.973, 0.94]` in Three coordinates. The fill has center `[4, 10, 2]`, diameter 7, power 350, and color `[0.88, 0.91, 1]`. Each disk uses seven spot proxies. One center has weight 1/4. Six ring points each have weight 1/8 at `radius * sqrt(2/3)`. Their positions, targets, intensities, and shadow settings are recorded in every B and C snapshot.

The fixed intensity convention is `power / pi`, distributed by those weights. It preserves the native key-to-fill ratio without image-based color fitting. It is an approximate conversion, not a Cycles radiometric equivalence. Spot proxies omit the emitter cosine within their cones and do not integrate a continuous disk for specular highlights. Seven key samples provide live 2048-pixel PCF shadows, with discrete penumbra steps. The key uses depth bias -0.0003, normal bias 0.008, and PCF radius 1 to avoid planar self-shadow acne. These offsets limit fine carving shadows. Shadow cameras cover the visible floor corners. The capture checks their projected bounds. Fill proxies do not cast shadows. Raster lacks native indirect bounce. No unshadowed area light or extra directional key is added.

C uses world-space GTAO radius 0.32, thickness 0.55, and blend intensity 0.65. The denoiser uses radius 8 and 32 samples. GTAO uses the orthographic camera's depth projection. It estimates visible geometry contacts and corners from screen depth and normals. It misses offscreen occluders and cannot replace native indirect transport.

The common pipeline is `RenderPass`, optional `GTAOPass`, then `OutputPass`. It uses a linear half-float target with four MSAA samples. Only `OutputPass` applies tone mapping and the sRGB transfer. The AO bypass check detects accidental compositing or tone-mapping differences between B and C.

`window.renderComparison` exposes `ready`, `setVariant`, `setPose`, `resetPose`, `snapshot`, `setAOBypass`, `setAOOnly`, and capture pixels. The API exists only on this experiment page.
