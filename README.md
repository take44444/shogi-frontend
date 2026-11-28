# 月下道場 · Moonlit Dojo

Character-free shogi client with a navy Moonlit Dojo interface, live backend sessions, durable retries, and replaceable Blender/Painter assets.

## Run locally

Use Node.js 22.12 or newer. Install the pinned dependencies and start Vite.

```sh
npm ci
npm run dev
```

Open `http://localhost:5174`. `/demo` is an explicit offline, read-only preview. It never connects to session or game services. The live route does not enter demo when a service fails.

Vite defaults to these backend targets.

| Variable               | Default                  |
| ---------------------- | ------------------------ |
| `SHOGI_USER_TARGET`    | `http://127.0.0.1:18080` |
| `SHOGI_GATEWAY_TARGET` | `http://127.0.0.1:18083` |

Set the backend's `USER_PUBLIC_ORIGIN` and `GATEWAY_PUBLIC_ORIGIN` to exactly `http://localhost:5174`. Enable each backend's loopback HTTP flag for local development. Configure the OAuth callback as `http://localhost:5174/auth/google/callback`.

The browser uses `/api/me`, `/api/matchmaking/...`, `/auth/...`, and `/ws/...` on one public origin. Vite strips `/api` and proxies to the appropriate service. It preserves Host and Origin, including the port. It rewrites the exact OAuth callback response `Location: /me` to `/` so login returns to the application.

The [backend gateway instructions](https://github.com/take44444/shogi-backend/blob/main/apps/realtime-gateway/README.md) describe the service stack and the isolated verification provider. When using that provider, start Vite with `SHOGI_VERIFY_AUTH=1 npm run dev`. This enables only the development `/__verify` proxy. No verification login is shipped in the production app.

After login, choose a time control and find an opponent. Both players must send **準備完了** before the server's 15-second deadline. Only a `playing` ticket opens a game socket. Select a piece or a hand piece, then choose a highlighted legal destination. The keyboard supports arrows, Enter, Space, and Escape.

Use one active tab per account. Pending operations are saved under the original account and replayed with their original IDs. Do not clear browser storage while an operation's outcome is unknown. Storage failures stop further mutation and display an explanation.

## Check the client

```sh
npm run typecheck
npm test
npm run build
```

The browser smoke check requires a running dev server and Chromium.

```sh
npx playwright install chromium
npm run smoke
```

Set `CHROMIUM_PATH` to use an existing Chromium binary. Set `SHOGI_ORIGIN` to change the default `http://localhost:5174`. Screenshots and a JSON report are written to `test-results/smoke/`.

The smoke script uses real Three rendering and controlled protocol fixtures for interaction tests. It verifies appearance replacement, failed/cancelled swaps, resource counts, WebGL and flat fallbacks, mobile width, keyboard moves, promotion dialogs, drops, and resignation confirmation. It does not claim real-service integration. The separate live check uses two authenticated contexts and the backend verification provider. Run the rating worker as part of that stack. Completed rated games need it to process pending results before repeated admission.

Run the real two-browser journey against an isolated backend verification stack and a Vite server started with `SHOGI_VERIFY_AUTH=1`:

```sh
npm run verify:live
```

Set `SHOGI_ORIGIN` for its loopback origin and `SHOGI_EVIDENCE_DIR` for its output directory. The default evidence directory is `test-results/live/`. This journey logs in as the verification provider's Alice and Bob, matches them, changes appearance during piece selection, suppresses an actual acceptance receipt, verifies exact replay, reloads, and resigns. It forwards real WebSocket traffic to the backend. It creates games only in that isolated verification database. The script closes its browser; stop only the service processes you started and preserve the evidence. Real Google login and mobile hardware remain separate checks.

`contracts/` contains regenerated HTTP schemas from backend commit `634f975`. Run `npm run contracts` after replacing them with freshly generated backend schemas. Do not copy stale checked-in backend OpenAPI output.

## Publish behind one origin

Build `dist/`, serve its contents from `/srv`, and adapt [deploy/Caddyfile](deploy/Caddyfile) to your internal service names. Set `SHOGI_PUBLIC_HOST` to your HTTPS hostname. Configure both backend public origins and the OAuth callback to that same HTTPS origin. Disable their loopback HTTP flags.

The Caddy example proxies browser endpoints and WebSockets, strips the HTTP API prefix, rewrites the exact OAuth completion redirect, and serves `/demo` through the application. It rejects `/__verify/*` in production. The frontend never calls internal gRPC endpoints.

See [client ownership and recovery](docs/architecture.md) and [the Blender/Painter workflow](docs/assets.md). Full historical records, ratings, profile editing, sound, spectators, and multiple concurrent games are outside this slice.
