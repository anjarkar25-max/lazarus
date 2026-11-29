# Design: V23 Product Polish and Adoption

## Server (R1)
- `createResurrectGate(max)` (in `server.ts`): `{ acquire(onWait): Promise<release | null>, cancel }`. A FIFO of waiters; `acquire` resolves immediately when
  `active < max`, otherwise calls `onWait(position)` (which writes the `queued` status event) and resolves when a slot frees. A waiter whose request closed is dropped and resolves `null`.
- `/api/resurrect`: the body check adds `legacyCode.length > MAX_CODE_CHARS` -> 400. After the headers are written, `req.on("close")` sets `cancelled = true` (only when
  `res.writableEnded` is false). `buildExportBundle` and coverage steps check `cancelled` first. The `finally` releases the slot and ends the response if still open.
  `req.on("close")` also fires once the body is consumed on modern Node, so it only counts as a disconnect when the socket is destroyed; `res.on("close")` before `res.end()` is the main signal. Both set the same flag.
- Idle close: `PooledProbeRunner({ idleCloseMs })` arms an unref'ed timer after each probe settles and clears it when a probe starts. On fire (no probe in flight), the worker is
  shut down, but the runner stays reusable (unlike `close()`), so the next `run` respawns lazily. The server creates all pools with `idleCloseMs: 60_000`.
- Worker: `tsconfig.worker.json` extends the base config, `include: ["src/sandbox/worker.ts"]`, `outDir: dist`, `noEmit: false`. `resolveWorkerPath` order: `dist/worker.js` (resolved from the
  repo root), sibling `worker.js`, `worker.ts`. `dist/worker.js` is used only when it is newer than every `.ts` under `src/sandbox` (and `shims/`), checked once per process; `prestart` runs `npm run build:worker`.

## Client (R2, R3, R4)
- Proof codec: `LZ_PROOF_KEYS` is extended with `b`. Encode writes `b: 1` only when true; decode accepts only `1` and defaults to false.
- Pending paste scan: the debounce stores its promise in `pendingScan`; `startRun()` awaits it.
- Arena: `arenaAbort` AbortController, passed as `signal` to the arena's runs; `Stop` and drawer close call `abort()`.
- Header/toolbar CSS goes in a new `/* ---- V23 polish ---- */` section placed before the Red-Team CSS block starts or after it ends, never inside it.
- Tour: the tour script is rewritten to use `LazarusHealth`, `LazarusStepper`, `LazarusV21`, `LazarusGauntlet` and `LazarusWebCrypto` globals only. Each step is wrapped in a
  timeout helper built on `Promise.race`; Cancel calls `abort()` on the active controller and the gauntlet.

## Targets (R5)
- `annotateModuleJsDoc(modernCode, signature, name)` parses with Acorn (already a dependency), converts the TS-free ES module into JSDoc form: a `// @ts-check` header and a
  `/** @param {T} p @returns {R} */` block on the exported function. Types come from `renderType` of the V2 signature (falls back to `unknown` / `*`).
- `emitCjsCompat(strictTs, name)` rewrites `export function name` into `function name`, then appends `export = name;`.
- `generateResurrectionBundle` returns `targets: { mjs?, cts? }` (file names `TARGET_FILES`: `resurrected.jsdoc.mjs`, `resurrected.cts`). `files` and the certificate are untouched. `bundleToZipEntries(bundle, target?)` adds one target file; `/api/export-zip` takes `target: "ts" | "mjs" | "cts"`.
- `/api/emit-target`: body `{ legacyCode, modernCode, target: "mjs" | "cts", name?, typeSignature? }`. The cache key is `sha256(target + name + modernCode)`, LRU of 32. Verification
  uses the shared tsc verifier with `allowJs`/`checkJs` for `.mjs`. AST equivalence strips comments by parsing both through Acorn without `onComment` and compares `astring.generate` output.
- Client: switcher state toggles `#modernOut.hidden` and `#targetOut.hidden`; target text is fetched via the existing page script (not in `lz-v20`).

## CI gate (R6)
- `cli-audit.ts` parses `--fail-on`, computes `exitCode` after writing SARIF. Severity mapping: `high` -> SARIF level `error`; `medium` -> `error` and `warning`.
- `renderGateWorkflow()` reuses the same steps as the fixed `renderAuditWorkflow()` and differs by name and a gate-specific header comment. The server returns both.
- The drawer's `<pre id="gateYaml">` is filled from the audit response by the existing drawer script (no new `fetch(` in `lz-v20`).

## Tests (R7)
`src/web/__tests__/v23-reliability.test.ts`, `src/crew/__tests__/emit-target.test.ts`, extended `cli-audit.test.ts`, `bundle` tests, `studio-ui.test.ts` and `scripts/e2e-smoke.mjs`.
