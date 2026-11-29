# Requirements: V23 Product Polish and Adoption
The 34th flagship spec. Six scoped workstreams, strictly additive. Constraints for every requirement: zero new top-level tabs (3 stay), zero edits to the Tab 3
Red-Team CSS, markup and script (the three SHA-256 assertions in `studio-ui.test.ts` stay byte-identical, and no byte, not even a blank line, is inserted between
`<div class="studio-pane" id="pane-redteam"` and `<div class="dna-scrim"`; new CSS lives in its own `/* ---- ... */` section outside the Red-Team CSS block),
zero new runtime npm dependencies, zero external API keys. The only existing assertions that change are the ones that count or reference things this spec
changes: the spec count (33 to 34, now read from `.kiro/specs`), the tests badge, the `#npmChips` checks, the tour checks and the `LZ_PROOF_KEYS` codec checks.

## R1. Server and Render free-tier reliability (`src/web/server.ts`, `src/sandbox/pool.ts`, `package.json`)
1. `POST /api/resurrect` listens for `req.on("close")`. When the client disconnects before the run ends, the run is marked cancelled and the server skips
   `buildExportBundle` and branch-coverage work that has not started, and writes nothing to the closed response.
2. A resurrection semaphore limits concurrent runs to `LAZARUS_MAX_RESURRECT` (a positive integer; default `1` when `process.env.RENDER` is set, otherwise `2`).
   A run that has to wait emits one additive SSE event `{ "kind": "status", "status": "queued", "position": n }` before it starts. Waiting runs that disconnect
   leave the queue without running. The slot is always released. `WebServerOptions.onResurrectSettled` reports `{ cancelled, exported }` for every run, so tests and logs can see
   that a disconnected run skipped `buildExportBundle`. The orchestrator takes an optional `shouldCancel` that skips the branch-coverage pass.
3. Every lazily created sandbox pool (probe, audit, naive, gauntlet, perf, red-team) is closed after 60 seconds without use and is recreated on the next
   request. `PooledProbeRunner` gets an optional `idleCloseMs` option (default off, so existing pool tests are unchanged) with an unref'ed timer that never
   closes a pool while a probe is in flight. The server passes `60_000`.
4. `/api/resurrect` validates `legacyCode` against `MAX_CODE_CHARS` (64,000) and answers `400` with a JSON error for longer input, like the Zod routes.
5. `npm run build:worker` compiles `src/sandbox/worker.ts` with `tsc` into `dist/worker.js` (gitignored). `resolveWorkerPath` prefers
   `dist/worker.js` when it exists, then the sibling `worker.js`, then `worker.ts` (tsx). `dist/worker.js` is used only when it is newer than every file under `src/sandbox`, so an edited source is never shadowed by an old build. `build` and `prestart` run `build:worker`. `npx tsc --noEmit` and `vitest` are unaffected (`dist` is excluded from `tsconfig`).

## R2. Client reliability (`public/index.html`)
1. `#proof=` permalink replay waits for `window.LazarusHealth.run()` before it replays, and a `hashchange` listener replays a new `#proof=` hash, like `#specimen=`.
2. `LZ_PROOF_KEYS` gains the compact key `b` for `simulateBuggyFirstDraft`. `b` is written as `1` only when the box was checked, so a link of an ordinary run is byte-identical to one made before V23; links without `b` decode to `false`. The proof-codec tests cover both, and a replay restores the checkbox.
3. `startRun()` awaits any pending debounced paste scan before it submits, so a fast paste followed by a click never uses a stale schema.
4. The native `alert("Invalid JSON...")` becomes a non-blocking inline status message.
5. The Benchmark Arena drawer gets an `AbortController` and a `Stop` button. Closing the drawer or clicking `Stop` aborts in-flight runs.

## R3. Tab 1 and header polish at 1366x768 (`public/index.html`)
1. The Tab 1 bundle action row keeps `Download .zip`, `PR Preview`, `Copy Proof Link` and `Copy PR Summary` visible, in their existing DOM order. `Copy File`,
   `Download File`, `JSON`, `Copy Badge` and `Copy Lab Link` move into a compact `<details class="more-menu">` with their element IDs unchanged. `Copy Lab Link` used to sit in the Tab 1 toolbar, so it
   is now available once a bundle exists (the bundle row appears after a resurrection).
2. `#presetSelect { max-width: 420px; }`. Option labels stay intact.
3. At `@media (max-width: 1440px)` only the two static header badges (`Exact Object.is`, `tsc --strict`) are hidden. `#badgeTests` and `#badgeSpecs` stay visible.
4. The `Module Identifier` label sits directly beside `#modName`. The duplicate `#npmChips` row is removed. The SARIF drawer subtitle reads `LAZ001–LAZ012`.
   `RUN PROBE` styling is untouched.

## R4. Five-step Flagship Tour (`public/index.html`)
1. The header trigger reads `▶ Flagship Tour` (no seconds claim). `STEPS = 5`. The tour script contains no direct `fetch(`.
2. Step 1: await `LazarusHealth.run()` (20 s guard), load `legacyFrankensteinEngine`, resurrect (90 s timeout), require `result.attempts >= 2`.
   Step 2: open `#legacyDiffBlock` if hidden, select the `rollback` pill in `#ttPills` through `LazarusStepper.select(...)`, highlight `#ttBar`.
   Step 3: highlight `#covChip`, narrate `LazarusV21.branchesProvenText(result.branchCoverage)`, verify `hit === total`.
   Step 4: `LazarusGauntlet.run()` (45 s timeout), require `12/12`, with clean abort wired to Tour Cancel.
   Step 5: `LazarusWebCrypto.verify(...)` (10 s guard), highlight `#pillEd`, and an `Open Benchmark Arena` action beside Open Tab 2 and Open Tab 3.
3. Each step calls `dock.resume()` first and `dock.dock()` on completion. `lzMakeDock` and the e2e docked checks keep working.

## R5. Multi-target output switcher (`src/crew/ts-emit.ts`, `src/exporter/bundle.ts`, `src/web/server.ts`, `public/index.html`)
1. `annotateModuleJsDoc` in `ts-emit.ts` emits the `Typed JSDoc ES2022` target (`resurrected.jsdoc.mjs`; the name keeps it apart from the CommonJS-to-ESM `resurrected.mjs` of a module bundle): ES2022 ESM, `// @ts-check`, JSDoc types from the Type Alchemist V2 signature.
   `emitCjsCompat` emits the `CJS-Compat TS` target (`resurrected.cts`): a typed function with `export = name;`.
2. The bundle result exposes the extra files in a separate `targets` map, never in `files`. The default `.zip` list (8 files) and the Ed25519 certificate subject
   (`resurrected.ts`) are byte-identical. A `.zip` export includes one extra file only when a non-default `target` is requested.
3. `POST /api/emit-target` (Zod `.strict()`, `429 BUSY` when a run is in progress, SHA-256 LRU cache) verifies the target with the shared `tsc` verifier (`allowJs` +
   `checkJs` for `.mjs`) and, for `.mjs`, checks with Acorn + Astring that the runtime AST equals the AST of `modernCode` (comments are not in the AST; a bare script specimen is compared as the function body that returns its last expression). The shared verifier also lists `.cts` / `.mts` files in its tsconfig, which a plain `*.ts` glob does not match.
4. Tab 1 shows a `role="radiogroup"` switcher (`Strict TS`, `Typed JSDoc .mjs`, `CJS-Compat .cts`) above `#modernOut`, with a sibling `<pre id="targetOut">`.
   `#modernOut` is only toggled with `hidden`; its `textContent` is never cleared or written by the switcher. `.out-actions` is untouched.

## R6. Real CI gate workflow and G1 fix (`src/cli-audit.ts`, `src/exporter/bundle.ts`, `src/web/server.ts`, `public/index.html`)
1. `src/cli-audit.ts` adds `--fail-on <high|medium>`: SARIF is written first, then the process exits `1` if a finding of that severity (or higher) exists. `AUDIT_USAGE` documents it.
2. G1 fix in `renderAuditWorkflow()`, plus a new `renderGateWorkflow()`: the user repo is checked out to `path: app`, Lazarus to `path: .lazarus` (never `${{ runner.temp }}`);
   the audit runs on `app/` with `--sarif --out ... --fail-on high`; SARIF upload uses `if: always()` and `checkout_path: app`. The rule comment reads `LAZ001–LAZ012`.
   Every string asserted by `cli-audit.test.ts` stays.
3. `/api/audit-sarif` also returns `gateWorkflow`. The SARIF / CI Gate drawer gets `#gateCopyBtn` and a collapsed `<pre>` (`max-height: 240px; overflow: auto`) after `#ciLog`,
   reusing `copyText`. The `lz-v20` script keeps no `fetch(`. The drawer stays inside the viewport.

## R7. Tests and verification
1. `#badgeSpecs` reads `34 Kiro Specs`. Spec-count assertions in `studio-ui.test.ts` and `e2e-smoke.mjs` read the count from `.kiro/specs`.
2. New unit tests: disconnect cancellation, semaphore, idle pool close, `MAX_CODE_CHARS`, `/api/emit-target` (`.mjs`, `checkJs`, AST equivalence, `.cts`), `--fail-on` exit codes,
   and both workflow renderers.
3. `npx tsc --noEmit` has 0 errors, `npx vitest run` passes with no leaked processes, `npm run test:e2e` passes with 0 browser errors, `#badgeTests` shows the final count,
   temp files are removed and every task is ticked.
