# Requirements: V28 Visual Surgery, Scorecard and Reliability
The 39th flagship spec. It makes the Studio safe to redeploy (cache-safe HTML), makes the Benchmark Arena stop failing on slow free-tier CPUs, fixes the SARIF
toolbar wrap, adds an inline "Visual Diff" split view with rule badges to Tab 1, and adds a shareable executive SVG scorecard. Work is in `public/index.html`,
`src/web/server.ts`, one new pure exporter (`src/exporter/scorecard-svg.ts`) and matching tests. No engine change, no new JSON-RPC method, no schema change to
existing responses.
Constraints for every requirement:
- Zero new top-level tabs (3 stay).
- Zero edits to the Tab 3 Red-Team CSS, markup and script. Nothing is added or removed between `<div class="studio-pane" id="pane-redteam"` and the next
  `<div class="dna-scrim"`, not even a blank line. All new CSS lives under its own `/* ---- V28 ...` section placed before `/* ---- Red-Team Lab`, outside the
  Red-Team CSS block. The three SHA-256 assertions in `studio-ui.test.ts` stay byte-identical.
- Zero external asset URLs (no CDN, font or image URL). Every graphic is inline SVG or CSS.
- Zero new runtime npm dependencies and zero API keys.
- `lz-v20` stays free of `fetch(`. The new `lz-v28` script makes no network call.
- `#modernOut.textContent` is never written by this spec. `#modernOut` is only toggled with `hidden`, as the existing target switcher does.
- The default `.zip` bundle keeps `Files in the bundle (8)` and the bundle-row DOM order. `.out-actions` and the bundle action row are untouched.
- No existing DOM id is renamed or removed. Existing text assertions change only for the spec count (38 to 39) and the tests badge.
- Every animation is switched off under `prefers-reduced-motion: reduce`.
- Any new inter-process payload is a typed JSON-RPC 2.0 message validated at runtime. This spec adds none: it adds a response header, a pure function and
  client-only code. All new TypeScript has no `any` and no `@ts-ignore`.
## R1. Cache-safe Studio HTML
1. `GET /` and `GET /index.html` reply `Cache-Control: no-cache, no-store, must-revalidate` together with the existing `Content-Type: text/html; charset=utf-8`.
2. Existing `Cache-Control` values on API routes are unchanged. A missing `index.html` still replies 404 `text/plain`.
3. Reason: a browser must never run stale client JavaScript against a newly deployed Render server.
## R2. Zero-fail Benchmark Arena
1. The Arena runner uses a per-specimen timeout of `ARENA_SPECIMEN_TIMEOUT_MS = 120000` (at least 120000 ms), covering the resurrection and the Ed25519 verification of
   that specimen. It is implemented with a per-attempt timer that aborts a child `AbortController`.
2. A `250 ms` cool-down (`ARENA_COOLDOWN_MS`) runs between sequential specimens, never before the first and never after the last.
3. A specimen is retried once (`ARENA_MAX_RETRIES = 1`) on a transient failure: the per-attempt timeout, a network `TypeError`, or HTTP `429`, `502`, `503`,
   `504`. A retry waits `ARENA_RETRY_DELAY_MS = 1000` ms. Non-transient errors (parity failure, HTTP 400, a result error) are not retried.
4. `Stop` and closing the drawer abort immediately. Abort is never classified as transient, is never retried, and also cuts the cool-down and retry waits short.
   An aborted specimen returns to `queued`, as today.
5. The classifier and the sleep are pure helpers exposed on `window.LazarusV28` so unit tests can run them without a browser.
## R3. SARIF toolbar on one row
1. `#sarifSource` gets `flex: 1; min-width: 0; max-width: 340px;` so `examples/legacy-text-pipeline` stays on one row with `Run SARIF Audit`, `Download .sarif`
   and `Copy lazarus-gate.yml` at 1366x768 and 1920x1080. The toolbar does not wrap and the drawer does not scroll horizontally.
2. The rule is in the V28 CSS section. The Tab 3 CSS block is not touched.
## R4. Visual Diff (inline Visual Surgery)
1. The Tab 1 output switcher gets a fourth radio `Visual Diff` (`data-view="diff"`, so the V23 switcher, which only reads `data-target`, ignores it) after `CJS-Compat .cts`. `Strict TS` stays the default and the only one
   checked on load. The three existing radios keep their ids, labels and behavior (no `/api/emit-target` call for `diff`).
2. Selecting `Visual Diff` hides `#modernOut` and `#targetOut` (attribute `hidden` only) and shows `<div id="visualDiffOut" hidden>`. Selecting any other radio
   restores the previous view. `#modernOut.textContent` is byte-identical before, during and after.
3. `#visualDiffOut` is a split view: original legacy JS on the left, resurrected strict TS on the right. The line alignment comes from a client-side
   longest-common-subsequence diff (`lzV28Lcs`) with no dependency. Removed lines are tinted crimson on the left, added lines emerald on the right, equal lines
   are neutral. Code is tokenized with the existing `LazarusV27.highlightCodeToHtml` (the `.tok-*` classes); if V27 is missing the text is plain and escaped.
4. Inputs larger than 2,000 lines on either side use a linear fallback (common prefix and suffix, then one replaced block) so the DOM and the CPU stay bounded.
5. Rule badges are attached to the changed and preserved hunks, derived only from the active run's `certificate.modernized` and `certificate.rolledBack`:
   `LAZ008 leak fixed`, `LAZ009 proto-guarded`, `LAZ011 Buffer safe`, `LAZ013 ReDoS linear`, and `bitor0-trunc rolled back` (kept rules read as applied, rolled-back
   rules read as `rolled back`). A badge is placed on the first changed hunk that matches the rule's code pattern, else in the header strip. No rule is invented:
   with an empty rule list there are no badges.
6. The view is built with `createElement` and `textContent` or the escaped highlighter output. It is rebuilt on `lazarus:result` while `diff` is selected and
   cleared on `lazarus:run-start`. Before a run it shows a calm placeholder line.
7. The group keeps `role="radiogroup"`, roving `tabindex` and arrow-key navigation over four radios. `window.lazarusOutputTarget` becomes `"diff"` while selected;
   the stale-export logic and the bundle builder keep reading `#modernOut`.
## R5. Resurrection Scorecard SVG
1. `src/exporter/scorecard-svg.ts` exports `renderScorecardSvg(input: ScorecardInput): string`, pure, deterministic and dependency-free. It returns a standalone
   `<svg xmlns=... width="1200" height="630" viewBox="0 0 1200 630">` dark-mode card (OG image size) with no script, no `href` to a URL and no external reference.
2. The card shows: the Lazarus crest mark; the specimen name and a pill `ES5 CJS â†’ Strict TS`; four metric tiles `Exact Object.is Parity`, `AST Branch Coverage`,
   `Strict TS Â· 0 any Â· tsc 0`, `Security / Perf / Gauntlet`; applied and rolled-back rule chips; and a truncated Ed25519 fingerprint with `Verified` when the signature
   was verified, `Signed` when it was not, `Unsigned` when absent.
3. Every dynamic string passes through `escapeXml`. Every number is checked to be finite; a missing source shows `n/a`, never an invented value. Long names, rule
   labels and fingerprints are clipped, and the chip list is capped with a `+N` chip, so nothing leaves the 1200x630 box.
4. `ScorecardInput` is an exported TypeScript interface with no `any`.
5. Client: a compact `Scorecard SVG` button `id="downloadScorecardBtn"` sits at the right end of `#resurrectionDeltaStrip` (`margin-left: auto`). It appears with the
   strip for a successful run, is hidden otherwise, and downloads `lazarus-<name>-scorecard.svg` (name sanitized to `[a-z0-9-]`). The client generator mirrors the TS
   renderer, makes no request and reads only the active run, `window.lastPerf`, the last `lazarus:gauntlet` event and the offline Ed25519 verdict.
6. The strip stays one row: items are `flex: none`, the button never wraps, and the bundle action row is unchanged. The stale-export guard may disable the button
   like the other exports.
## R6. 39-spec sync, tests and verification
1. `#badgeSpecs` shows `39 Kiro Specs` (the shared `spec-count.ts` helper counts the directories) and `#badgeTests` the exact passing Vitest count. `README.md`
   headline counts are updated to match.
2. Unit tests: `src/exporter/__tests__/scorecard-svg.test.ts`; a server test for `Cache-Control` on `/` and `/index.html`; `src/web/__tests__/v28-visual-surgery.test.ts`
   for the LCS diff, badge derivation, the Arena retry classifier, the SARIF CSS rule, and the V28 constraints.
3. `scripts/e2e-smoke.mjs` gains V28 checks: the `Cache-Control` header on `/`; Visual Diff toggle with split hunks, rule badges and byte-identical
   `#modernOut.textContent`; the scorecard button visible on the strip with valid `<svg>` markup carrying the specimen metrics; the SARIF toolbar on one row with
   `examples/legacy-text-pipeline`; the three Tab 3 locks; no overflow at 1366x768 and 1920x1080.
4. `npx tsc --noEmit` has 0 errors, `npx vitest run` passes with no leaked process, `npm run test:e2e` reports 0 browser errors, and no temp file remains.
