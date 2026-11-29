# Requirements: V21 Coverage, Alchemist and the Frankenstein Boss
The 32nd and final flagship spec. Three strictly additive upgrades. Constraints for every requirement: zero new top-level tabs (3 stay), zero edits to the Tab 3
Red-Team CSS, markup and script (the three SHA-256 assertions in `studio-ui.test.ts` stay byte-identical), zero new runtime dependencies, zero API keys, and
every existing test keeps passing. The only existing assertions that change are the ones that count things this spec adds: the spec count (31 to 32), the tests
badge, and the signed payload key list when a certificate carries branch coverage.
## R1. Live AST Branch-Coverage Proof and Gutter Heatmap (`src/crew/branch-coverage.ts`)
1. `instrumentBranches(source)` parses with Acorn and finds every conditional branch: `IfStatement` consequent and alternate, `ConditionalExpression` arms,
   the right operand of `LogicalExpression` (`&&`, `||`, `??`), the body of `for`, `for-in`, `for-of`, `while` and `do-while`, every `SwitchCase`, and every
   `CatchClause`. Each branch has an `id`, a `kind` and a 1-based `line`. Instrumentation is text insertion by source position, so lines never move.
2. `measureBranchCoverage` runs the instrumented resurrected code in the pooled sandbox over fast-check inputs derived from the proof seed (random records plus the
   boundary corpus) and returns exact hit counts. The counters live inside the vm context; nothing touches the host and no extra worker is left running.
   The result is deterministic for a given (code, schema, seed).
3. `POST /api/resurrect` (a proven single-function snippet) gains an additive `branchCoverage`:
   `{ totalBranches, hitBranches, percentage, coveredLines, uncoveredLines, branches: [{ id, kind, line, hits }] }`.
4. The Ed25519 payload carries `branchesHit` and `branchesTotal`, appended after `proofSeed` and only when present, so every older certificate keeps its
   exact bytes. `cert-crypto.ts` (canonicalizer, schema), the offline WebCrypto verifier in `public/index.html` (`lz-sig`) and `POST /api/verify-bundle`
   agree byte for byte; a 1-byte tamper is still detected. `POST /api/export-zip` recomputes the figures on the server from the posted code, schema and seed
   (a client claim is never signed) when the request asks with `branchCoverage: true`.
5. `RESURRECTION_REPORT.html` shows `Branches Proven: X/Y (P%)` when the signed payload has coverage.
6. Tab 1: a `Branches Proven: X/Y (100%)` chip in the Purity Proof details row of the Verification Deck, and green (covered) or amber (uncovered) gutter
   markers on the branch lines of the resurrected code diff. The hover tooltip reads `Covered · 47 fuzz hits` or `Uncovered · 0 fuzz hits`.
## R2. The Frankenstein Boss Fight preset (`legacyFrankensteinEngine`)
1. A synchronous ES5 preset, labelled `Preset 16: Frankenstein Boss Fight ...`, in the Tab 1 selector and in `BENCHMARK_PRESETS`. One pricing and ledger function
   with: `var` hoisting, a `| 0` 32-bit truncation that the speculative `bitor0-trunc` rule breaks on overflow (so the Exorcist triggers a real rollback), an
   undeclared global accumulator (`LAZ008`, repaired by `global-leak-fix`), an unguarded `for..in` metadata copy (`LAZ009`, repaired by
   `proto-pollution-guard`, and the live `{"__proto__":{"polluted":true}}` probe is blocked), JSDoc and `typeof` guards.
2. One click shows: the Time-Travel Stepper with rollback and security-guard stages, Branches Proven 100%, the 12-Case Edge Gauntlet, Proto-Pollution Blocked,
   `tsc --strict: 0 errors` with `Types Inferred ... (0 any)`, and the offline WebCrypto Ed25519 check with its 1-byte tamper test.
## R3. Type Alchemist V2 (`src/crew/ts-emit.ts`)
1. `mineLegacyTypes(source)` reads, per function, the JSDoc `@param {T} name` and `@returns {T}` tags (`number`, `string`, `boolean`, unions such as
   `string|number`, `Array`, `Object`, `T[]`) and the `typeof x === "..."` / `Array.isArray(x)` guards of the body.
2. `refineSignature` replaces a parameter or return type the fuzz run could only observe as `unknown` (or as an object of random fields) by the mined type. A
   parameter guarded by several `typeof` branches becomes a union (`string | number`). A mined type is used only when `tsc --strict` still passes; otherwise the
   observed signature stays. Nothing is ever declared `any` by this step.
3. A strict fix for `const o = {}` followed by `o[key] = value` (TS7053) declares `Record<string, unknown>` instead of falling back to `any`.
4. `POST /api/resurrect` gains `typeInference: { inferredAnnotations, jsdocTagsUsed, typeofGuardsUsed, anyCount }`. Tab 1 shows `Types Inferred: N strict (0 any)`
   next to `tsc --strict: 0 errors`, and `RESURRECTION_REPORT.html` shows the same line.
## R4. Tests, E2E and milestone sync
1. Suites: `branch-coverage.test.ts`, `type-alchemist-v2.test.ts`, `frankenstein.test.ts`; extensions of `studio-ui`, `kiro-dna`, `kiro-power` and
   `async-callback` tests (32 Kiro Specs, new chip, markers, badge, preset, the Tab 3 hashes).
2. `scripts/e2e-smoke.mjs` resurrects `legacyFrankensteinEngine` and asserts every pillar with 0 browser errors.
3. `npx tsc --noEmit`, `npx vitest run` and `npm run test:e2e` pass; `#badgeSpecs` reads `32 Kiro Specs` and `#badgeTests` the final test count.
