# Client architecture

Moonlit Dojo contains login, matchmaking, one live game, recovery, and an explicit offline preview. React owns accessible interaction. A single controller owns network state. An imperative Three scene owns visual instances and the installed asset pack.

## Data boundaries

`contracts/user.json` and `contracts/matchmaking.json` were generated from backend commit `634f975`. `npm run contracts` regenerates their TypeScript declarations. The WebSocket wire format follows `crates/realtime-gateway/src/game.rs`, `cursor.rs`, and `lib.rs` at that commit.

`src/protocol/decode.ts` validates external JSON before it reaches the UI. Protocol fields remain snake_case. Valid snapshots become `Position`, with a map keyed by canonical USI squares, per-side hands, player IDs, legal USI moves, clocks, and an optional result. Sequence values remain branded decimal strings. Comparisons use `BigInt`. Numeric clock and heartbeat values must be safe integers.

`Selection` is a square, a hand piece, or null. Selectors filter the server's exact legal move list. The browser does not implement shogi legality or apply optimistic moves. Promotion dialogs choose between the legal strings that share a destination.

## Network ownership

`src/state/controller.ts` owns the session, ticket, current position, pending commands, timers, HTTP aborts, and socket generations. React observes its stable snapshots through `useSyncExternalStore`. The controller is constructed outside React's lifecycle, so Strict Mode does not create duplicate connections.

`src/state/journal.ts` stores one versioned journal under each user ID. Matching operations include their original ticket UUID, pool, or heartbeat sequence. Game records contain the entire command, original expected sequence, user, and game. A write completes before a mutation is sent. Storage errors stop mutation and preserve the saved bytes.

Unknown outcomes retain the original operation. A newer position cannot prove that a particular request committed. Only a matching acceptance or a definite rejection resolves it. `busy` and `outcome_unknown` retain it. `request_conflict` retains it and displays an error. Retrying never allocates a new request ID. An idle matching read does not erase an unresolved operation.

Every matching mutation and replacement socket checks the authenticated profile. An account change starts a new identity generation and loads that account's journal. Late probes and responses cannot resolve an older account's saved operation. Existing sockets remain bound to their original authenticated identity. Logout closes the socket and leaves unresolved records under their original account.

Use one active tab per account in this release. The client does not coordinate multiple controlling tabs. This is a documented release constraint, rather than a custom cross-tab election protocol.

## Snapshot handshakes

The public socket accepts only move and resignation commands. Its initial snapshot contains legal moves. Later events and receipts do not contain that list. The client therefore disables input and replaces the socket after a newer event or acceptance. The replacement handshake supplies the next complete position and legal moves.

Refresh requests coalesce. Old socket generations cannot update the position. An accepted target sequence prevents input from resuming from a snapshot that is behind the acceptance. Duplicate events already covered by the snapshot do not trigger another handshake. An old replay receipt resolves the journal without refreshing a newer displayed snapshot.

This policy adds a brief handshake after a transition. A future server snapshot request can replace this policy without changing board interaction or rendering.

Transport recovery uses capped exponential backoff with jitter. A profile probe that returns 401 suspends retries for login. Network errors never activate the offline preview. The `/demo` route uses frozen, read-only fixture positions and performs no session or game requests.

## Clocks

A complete snapshot anchors `server_now_ms` to `performance.now()`. Pure selectors subtract elapsed monotonic time from the active player's main time, then from byoyomi. Displays clamp at zero. Only a server result declares timeout. Receipts and events contain historical clocks and do not establish a fresh server-time sample. Refocus and reconnection request a new snapshot.

## Visual ownership

`src/scene/boardScene.ts` initializes Three's WebGPU renderer asynchronously. It observes the actual backend because Three can fall back during initialization. Initialization failure or GPU loss rebuilds with the WebGL 2 backend on a fresh canvas. A failed WebGL backend selects the styled DOM board. Neither recovery path changes the controller's position.

The semantic DOM grid remains the interaction authority above the canvas. It supports pointer input, arrow navigation, Enter, Space, Escape, and hand buttons. Native modal dialogs contain promotion and resignation focus. Labels and side indicators remain available in the flat fallback.

The default visual is the real development glTF pack. The accepted implementation omits a duplicate procedural 3D pack. Initial asset failure retains the DOM board. Appearance changes never reset the game.

`loadPack` owns all geometry, materials, textures, and ImageBitmaps created for one load. It deduplicates model and override texture URLs within that load. Scene instances clone transforms and share those resources. The UI owns a staged pack until `await scene.setPack(pack, signal?)` succeeds. The scene then owns it until replacement or disposal.

`setPack` compiles staged meshes before attachment. It checks cancellation and generation after compilation. Successful installation detaches old instances, attaches the replacement, and releases the previous pack. Failed or cancelled staging releases its resources and leaves the prior pack installed. Non-abortable glTF work finishes under its cancelled generation and is released before installation.

Compilation runs through one renderer queue. Recovery invalidates staged installations, waits for active compilation to settle, and resets cancelled staged resources before renderer teardown. The pack owner resets its GPU allocations while retaining CPU geometry and images for backend recovery. In-flight staged packs follow the same order. Final pack release closes ImageBitmaps after their GPU allocations are gone. This avoids Three r181 material callbacks outliving the renderer caches they use.

Animation interpolates changed piece transforms. The scene updates existing instances rather than rebuilding every frame. Rendering occurs on demand, pauses while hidden, caps DPR at 1.5, and respects reduced motion. Diagnostic data attributes report the actual backend, installed pack, and renderer memory counts without changing player-facing controls.

## Verification scope

`npm test` covers protocol boundaries, clocks, exact retry recovery, account changes, storage failures, and manifest constraints. `npm run smoke` drives actual DOM and Three rendering. It checks visible pack replacement, failed and cancelled swaps, repeated resource disposal, mobile width, renderer fallback, and board interaction with controlled protocol fixtures.

Controlled protocol tests are not real-service integration evidence. The separate live verification drives two authenticated browser contexts through the real same-origin backend. See the [run instructions](../README.md).
