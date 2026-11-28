# Board interaction

## Sub-features

The player chooses server-provided moves, selects promotion, drops a hand piece, confirms resignation, and sees connection feedback.

## How to get to it (user POV)

Enter an online game after both players send **準備完了**. Select a piece or hand piece and a highlighted destination. Arrow keys move focus; Enter or Space selects; Escape clears or closes the current choice.

## Driving it with Playwright

Run `npm run smoke`. Its controlled HTTP/WebSocket fixtures enter the ordinary live UI. Square controls use canonical `data-square` values such as `7g`; the displayed coordinates are Japanese. The helper proves promotion focus trapping and closure, drop selection, resignation confirmation, and disconnect feedback without internal state setters.

## Gotchas

`/demo` is read-only and cannot prove gameplay input. Fixture legality is a server-boundary assumption; client tests do not prove the Rust rules engine. Run the live journey for end-to-end service evidence.

Run `npm test` for the square-to-world projection and flipped-hand regressions. The checks include custom grid centers/spacing and viewer-based hand permissions.
