# Design: V35 Real npm Specimens, Honest Boundaries and an Honest Naive Baseline
## Specimens
`examples/npm-real/{ini,minimist}-legacy.cjs` are the upstream sources with their license text in the header (ini: ISC, minimist: MIT). `ini` has two regex
escapes rewritten (see requirements). Both go through the unchanged resurrection pipeline. The generic boundary fixes that bring them to 0 `tsc` errors live in
`ts-emit.ts` (`applyBoundaryFixes`) and `verified-bundle.ts` (up to 5 fix rounds). `ast-scanner.ts` learns chained export aliases
(`exports.parse = exports.decode = decode`) and two parameter-kind hints (`Object.keys(x)` / `for (k in x)` / `opts.alias` mean JSON; `args` with `.length` means JSON).
## Static scanner
`src/sandbox/manual-review.ts` walks the acorn AST with `walk` from `ast-scope.ts`. It is parse-only and never executes the source. Warning positions are 1-based lines and
0-based columns. `this` mutation is flagged only when the enclosing non-arrow function has no readable binding: not a class member, not an object-literal method, not a
`X.prototype.m = function` value, not a constructor invoked with `new` or given a prototype in the same file.
## Naive baseline
`naive-refactor.ts` keeps its deterministic acorn + astring shape. `strict-mode` is replaced by `leak-hoisted-let` (the leaked name is declared once with `let` at the top, so the output
compiles). `nullish-strict`, `repeat-unguarded` and `number-parsefloat` are new. The three edge-duel relics already use valid JavaScript baselines.
## CLI
`--out-dir <dir>` and the default `resurrected/<file name>/` output are written only when parity is proven, from the verified bundle (`resurrected.ts`, `resurrected.test.ts`, ...). `resurrected/`
is git-ignored and excluded from `tsc` and Vitest. `manualReview` (from `scanManualReview`) is in the text summary and the `--json` document.
## Tests
`v35-npm-real.test.ts` (specimens, CLI, preset parity), `manual-review.test.ts`, `naive-honesty.test.ts`.
## Policy report (addendum)
`src/sandbox/hardening-policy.ts` exports `buildPolicyReport(source, policy)`. It reuses `scanManualReview` and the acorn/`ast-scope` analysis (`scanSecurity` for for-in copies). The server route
only validates and delegates. The UI calls it once per run and renders `#policyPanel` (PR Breaking-Change Summary, MANUAL_REVIEW list). Header controls are unchanged, with the secondary ones moved
inside `<details id="advancedDrawer">` within `<header>`.
