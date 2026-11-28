# Appearance and recovery

## Sub-features

The player changes between wood, jade, and flat boards. Failed or cancelled replacements retain the current board. Graphics failures preserve a usable flat board.

## How to get to it (user POV)

Open `/demo` and use the **盤のしつらえ** selector. **配置例を切り替え** changes the displayed reference position. The preview has no multiplayer or running clocks.

## Driving it with Playwright

Run `npm run smoke`. The helper selects `data-testid=appearance`, waits for `data-testid=asset-status` to be ready, inspects visible board images, and verifies actual model/texture requests. It also exercises cancellation, failed replacement, repeated swaps, context loss/retry, initialization fallback, flat fallback, and mobile widths.

The renderer's `data-pack` and resource counters are diagnostics. They supplement the visible board; they do not replace image inspection.

## Gotchas

Software Chromium here exercised WebGL 2. A successful WebGL fallback does not establish hardware WebGPU performance or mobile hardware support. Resource counters from a bounded swap test do not prove absence of all GPU leaks.

Use an asymmetric position when inspecting the picture. A symmetric initial position can hide mirrored mesh/glyph coordinates. Check that a moved piece mesh sits under its glyph in both orientations.
