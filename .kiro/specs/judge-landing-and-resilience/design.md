# Design: Judge Landing and Resilience

## Backend
`src/web/server.ts` `/health` handler: returns `{ status, service, uptime, engine }` with CORS header. Query strings ignored. No I/O.

## Frontend (`public/index.html`, no framework)
A script block inserted before `<main>`, delimited by `/* lz-resilient:start */ ... /* lz-resilient:end */` so tests can extract and run it in `node:vm` (same pattern as `lz-health`).

- `lzResilientFetch(deps)` is a pure factory. `deps`: `fetch`, `setTimeout`, `clearTimeout`, `onWait(attempt, max)`, `onClear()`. Constants: delays `[3000, 6000, 10000]`, timeout 45000, slow threshold 3500.
- Each attempt uses its own `AbortController`; the caller's signal is linked, and a caller abort rethrows immediately.
- Retry on thrown errors (except caller abort) and status 502/503/504. After the last retry the last response is returned (HTTP errors) or the error is thrown (network/timeout).
- `window.resilientFetch` is exposed and `window.fetch` is wrapped so every `/api/*` call is covered without editing ~30 call sites. Non-`/api/` URLs pass through.
- Banner `#lzWakeBanner` (role=status, hidden by default) sits above `<main>`. It uses an animated cyan bar.
- Warmup: `rawFetch("/health")` on load, errors swallowed.
- The existing cold-start pill's `/api/health` call no longer passes its own abort signal, so the resilient layer owns the retries.

## Flow ribbon
`<section id="lzFlow">` with an ordered list of three steps and a collapse toggle (`aria-expanded`). Active step state is `data-state="active|done|todo"` plus `aria-current="step"`. Triggers: `input`/`change` on `#legacyCode` and `#presetSelect` ? 1; wrapped fetch to `/api/resurrect*` ? 2; click on `#exportBtn`, `#downloadZipBtn`, `#prPreviewBtn`, `#copyPrSummaryBtn`, `#openSpecimenCrewBtn`, or fetch to `/api/export-*` ? 3.

## Compatibility
The old `/health` test asserted exact equality; it is updated to the new contract (superset including `service`).
