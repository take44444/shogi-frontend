# Live gateway journey

## Sub-features

Two authenticated users find a match, confirm readiness, move, recover a lost receipt, reload, and finish by resignation.

## How to get to it (user POV)

Open `/`, use **Google でログイン**, choose a time control, and find an opponent. In the isolated verification setup, the backend supplies Alice and Bob in place of Google's external provider.

## Driving it with Playwright

Start the backend verification provider, game server, realtime gateway, outbox publisher, rating worker, PostgreSQL, and Valkey on an isolated database/project. Set both public origins to the exact frontend URL. Start Vite with `SHOGI_VERIFY_AUTH=1` and the documented user/gateway targets. Run `npm run verify:live`.

The helper uses separate browser contexts and the application login/join/ready controls. It forwards real socket traffic and suppresses an acceptance receipt. Repeated outgoing commands must have the same ID, expected sequence, and payload. Both players must obtain sequence 1 after the move and the same sequence-2 resignation result. The helper also swaps appearance between selecting and moving a piece.

## Gotchas

The helper only accepts loopback origins. It creates real games in the chosen verification database, so use an isolated stack. The rating worker is required before repeated rated admission. Neither a profile cookie nor a `matched` reservation proves a playable game; wait for `playing` and a valid snapshot. This journey does not test Google's production provider.
