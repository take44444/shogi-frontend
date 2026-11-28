---
name: verify
description: Drive Moonlit Dojo in a browser to verify board interaction, asset replacement, graphics recovery, or real gateway integration.
---

# Verify Moonlit Dojo

## Launch

Run commands from this repository. Install dependencies with `npm ci`, then start `npm run dev`. Vite prints its local URL; the default is `http://localhost:5174`. `/demo` works without the backend and is read-only.

Use a separate port for an independent preview. Pass its URL as `SHOGI_ORIGIN` to the smoke script. For a live journey, the browser URL must exactly match both backend public origins. Read the [repository setup](../../../README.md) before starting live services. The backend verification provider and rating worker are required for repeatable two-user tests. Never enable the verification provider on a production deployment.

## Doctor

Request `/demo` on the owned server and confirm HTTP 200. Then run `npm run smoke`; success requires a visible loaded board, not only a listening port or a renderer label. If a request fails, inspect the retained process output and confirm which process owns the port before restarting anything.

## Drive

Use [the feature map](features/README.md) to choose coverage. For the browser smoke check:

```sh
CHROMIUM_PATH=/path/to/chrome npm run smoke
```

Omit `CHROMIUM_PATH` when Playwright's Chromium is installed. `SHOGI_ORIGIN` changes the origin and `SHOGI_SMOKE_OUTPUT` changes the evidence directory.

For real-service integration, start an isolated verification backend and Vite with `SHOGI_VERIFY_AUTH=1`. Run `npm run verify:live`. It logs in through the normal application links using the backend's Alice/Bob provider, forwards actual WebSocket traffic, drops acceptance receipts, and verifies exact retry and the final server result. `SHOGI_ORIGIN` selects the loopback URL and `SHOGI_EVIDENCE_DIR` selects the evidence directory. This check creates games in that verification database.

## Evidence

Smoke images and JSON are in `test-results/smoke/`; live actions and images are in `test-results/live/`. Capture the action and resulting board, and inspect the images. The smoke interaction fixtures prove client behavior at the protocol boundary. They do not prove the Rust services work. The live script proves the real gateway journey, including a move across an appearance change and recovery after a lost receipt.

Keep cookies and OAuth callback parameters out of evidence. The helpers do not collect HARs, storage-state files, or traces. Hardware WebGPU, actual mobile devices, and Google's production provider remain separate checks.

## Cleanup

The helpers close their browser. Stop only the dev-server and backend processes this run started, using their retained handles. Tear down only the run's isolated Compose project. Keep the evidence directories after cleanup. Do not stop an existing user session or remove its database.

## Helpers

The maintained entry points are `npm run smoke` and `npm run verify:live`. Both scripts are under `scripts/`; invoke them through the task runner. No global browser driver or account credentials are required for the offline smoke check.
