# Design: V28 Visual Surgery, Scorecard and Reliability

## Files
| File | Change |
| --- | --- |
| `src/web/server.ts` | `GET /` and `/index.html` add `Cache-Control: no-cache, no-store, must-revalidate`. |
| `src/exporter/scorecard-svg.ts` | New. `ScorecardInput`, `renderScorecardSvg`. Imports only `escapeXml` from `certificate.ts`. |
| `public/index.html` | One `/* ---- V28 ...` CSS section before `/* ---- Red-Team Lab`; the fourth radio and `#visualDiffOut`; one `lz-v28` script block; Arena runner edit; badges. |
| `src/exporter/__tests__/scorecard-svg.test.ts`, `src/web/__tests__/v28-visual-surgery.test.ts`, `server.test.ts`, `studio-ui.test.ts` | Tests. |
| `scripts/e2e-smoke.mjs`, `README.md` | E2E checks, headline counts. |

## R1. Cache headers
One `res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache, no-store, must-revalidate" })` in the existing `GET /` branch. Nothing else moves.

## R2. Arena reliability
Constants and pure helpers live in the `lz-v28` block and are used by the existing Arena IIFE through `window.LazarusV28` (the Arena script runs earlier, but reads
the helpers lazily at suite start, so order does not matter; a small inline fallback is not needed because both blocks ship in the same file).

```
ARENA_SPECIMEN_TIMEOUT_MS = 120000, ARENA_COOLDOWN_MS = 250, ARENA_MAX_RETRIES = 1, ARENA_RETRY_DELAY_MS = 1000
isTransientArenaError(err, aborted): false if aborted; true for the timeout marker (err.lazarusTimeout), TypeError (fetch network failure), and
  messages "HTTP 429|502|503|504".
sleepAbortable(ms, signal): Promise resolving after ms, or immediately when the signal aborts.
```
`runSuite` keeps one suite controller `ctl`. Each attempt creates `attemptCtl`; a `setTimeout(120000)` marks the error as a timeout and aborts it; the suite signal
aborting also aborts it (listener). Distinguishing causes: if the suite signal is aborted the loop stops as today; if only the attempt timer fired, the error is a
transient timeout. After a specimen (success or final failure) and before the next one the loop awaits `sleepAbortable(250, signal)`.

## R3. SARIF toolbar
`body #sarifDrawer .zt-actions { flex-wrap: nowrap; }` and `body #sarifDrawer #sarifSource { flex: 1; min-width: 0; max-width: 340px; }` in V28 CSS. The existing rule
at line 553 uses `flex-wrap: wrap` and `flex: 1 1 140px`; V28 comes later in the cascade with the same specificity or higher. The three buttons get `flex: none; white-space: nowrap`.
The drawer is 560 to 640 px wide, so one row needs: select (shrinks) + three buttons. If the buttons alone exceed the drawer width at a viewport, the buttons text stays
because the select is the only shrinking item; the E2E check measures the four tops.

## R4. Visual Diff
```
lzV28Lcs(a: string[], b: string[]): Array<{op: "eq"|"del"|"add", a?: string, b?: string}>   // classic DP, O(n*m), guarded by size
lzV28Rows(ops): Array<{ left: {n, text, kind}|null, right: {n, text, kind}|null }>          // pairs a del run with the following add run side by side
lzV28Badges(cert): Array<{ id: "LAZ008"|..., text, state: "applied"|"rolled-back" }>
```
Size guard: `a.length * b.length > 4_000_000` or either side over 2,000 lines uses the prefix/suffix fallback.
Badge derivation maps ASCII fragments of `certificate.modernized` / `rolledBack` labels (the labels are produced by `certificate.ts` `RULE_LABEL`):

| Fragment (case-insensitive) | Badge text | Code pattern to place it on |
| --- | --- | --- |
| `no global leak` | `LAZ008 leak fixed` | an added line with `let ` or `const ` |
| `__proto__` | `LAZ009 proto-guarded` | an added line containing `__proto__` or `hasOwn` |
| `Buffer.alloc` | `LAZ011 Buffer safe` | an added line containing `Buffer.` |
| `ReDoS` | `LAZ013 ReDoS linear` | an added line containing a regex literal or `RegExp` |
| `Math.trunc` in rolledBack | `bitor0-trunc rolled back` | a preserved (equal or changed-on-left) line containing `\| 0` |

Unplaced badges render in the `.v28-diff-head` strip, so every derived rule is visible once. The V23 switcher is not edited. The new radio uses `data-view="diff"`
(not `data-target`), so V23's radio list, `select()` and emit call never see it. `lz-v28` adds: a click handler on the `diff` radio that shows the view and sets
`aria-checked` on all four radios; a bubble click handler on the three V23 radios that hides the view (it runs after V23's own handler); a capture-phase `keydown` on the
group that handles arrow keys over all four radios itself (calling `.click()` on a V23 radio so V23 stays the owner of its state) and stops V23's keydown handler;
and a `MutationObserver` on `hidden` of `#modernOut` and `#targetOut` that re-hides them while `diff` is active, because V23's async `load()` can call `showTarget` late.
`#modernOut` hidden state: while `diff` is shown, `modernOut.hidden = true`, `targetOut.hidden = true`. Leaving `diff` to `ts` sets `modernOut.hidden = false`; leaving to
`mjs`/`cts` lets V23 do its own `showTarget`. Only `hidden` is ever written.

## R5. Scorecard SVG
```ts
export interface ScorecardInput {
  readonly name: string;
  readonly parity: { readonly exact: boolean | null; readonly runs: number | null };
  readonly branches: { readonly hit: number; readonly total: number } | null;
  readonly strict: { readonly anyCount: number | null; readonly tscErrors: number | null };
  readonly security: boolean | null;            // purityProof.proven
  readonly perfRatio: number | null;            // legacy / resurrected median, > 1 means faster
  readonly gauntlet: { readonly passed: number; readonly total: number } | null;
  readonly applied: readonly string[];
  readonly rolledBack: readonly string[];
  readonly signature: { readonly keyId: string; readonly signatureB64: string; readonly verified: boolean } | null;
}
```
Layout (1200x630): background `#070b14` gradient, 1px border, header band (crest at 56,48, `LAZARUS` wordmark, `Resurrection Scorecard`), name (font 44, clipped to 28 chars),
pill `ES5 CJS â†’ Strict TS`, 2x2 grid of tiles 520x120 at (56,230) and (624,230) with big value and caption, chip row at y=500 (applied emerald, rolled-back amber, max 6 chips,
then `+N`), footer with fingerprint `ed25519:<first 8>â€¦<last 6>` + `Verified|Signed|Unsigned`. Fonts use generic `system-ui, "Segoe UI", sans-serif` and `ui-monospace, Consolas, monospace` names only
(no URL). Tile values: parity `100%` + `Object.is Â· N runs` when `exact === true`; else `n/a`/`JSON-level`; branches `hit/total`; strict `0 any Â· tsc 0`; third tile
`Security Pure Â· Perf 1.4x Â· Gauntlet 12/12` with `n/a` parts. The browser generator `lzV28ScorecardSvg(input)` in `lz-v28` is the same template written in ES5-compatible
string concatenation; a test renders both with the same input and asserts the same visible strings and the same `<svg` header, not byte equality of attributes.

Client wiring: `renderDelta` (V27) is untouched. `lz-v28` appends `#downloadScorecardBtn` inside `#resurrectionDeltaStrip` on `lazarus:result` (after V27 rendered the strip,
because V27's listener was registered first and `lz-v28` is later in the file) and removes nothing. V27 clears `strip.textContent` on every result and run-start, which
removes the button, and `lz-v28` re-adds it each result. Input is assembled from `r.certificate` (`modernized`, `rolledBack`, `signature`, `parity.runs`), `r.branchCoverage`,
`r.purityProof`, `window.LazarusV27.countAny(r.modernCode)`, `r.typecheck`, `window.lastPerf`, and the latest `lazarus:gauntlet` event (rows with `lazarusMatch`), reset on
run-start. `verified` comes from `window.LazarusWebCrypto.offlineVerify(crypto.subtle, sig, modernCode)` when available, else from `#certSigBadge` text; otherwise `false`.

## R6. Sync and verification
`#badgeSpecs` literal `39 Kiro Specs`, `#badgeTests` literal updated after the final run. The E2E suite is extended in a `V28` section next to `V27`.
