# Requirements: V35 Real npm Specimens, Honest Boundaries and an Honest Naive Baseline
The 45th spec. It raises engineering credibility in three places: two realistic historical npm packages as the featured
specimens, a static pass that says what Lazarus will not guess, and a Naive AI baseline that always compiles and fails only
for genuine semantic reasons.
Constraints:
- No new npm dependency, no `any`, no `@ts-ignore`. Legacy code is only parsed outside the sandbox; it runs inside the pooled workers.
- Sandbox traffic stays typed JSON-RPC 2.0, validated at runtime. No existing test assertion is removed. Assertions that count what
  this spec adds (spec count 44 to 45, the preset list, the strict-mode naive rule) are the only ones that change.
- The two specimens are the real upstream sources of `ini@1.3.5` (ISC license, not MIT) and `minimist@1.2.5` (MIT), with their original license text in the header and
  their published, unpatched code kept on purpose (`ini`: CVE-2020-7788 pollution through `[__proto__]`; `minimist`: released before the CVE-2021-44906 fix). The only edit to either body: in `ini`, the regex escapes `\1` and `\2` are written `\u0001`
  and `\u0002` (same meaning, but `tsc` rejects them as backreferences without a group).
## R1. Real-world npm specimens `examples/npm-real/`
1. `ini-legacy.cjs` (218 lines): `split`, nested sections, quoted values, `__proto__` pollution through a section name. Resurrected as 4 exports (`parse`, `stringify`, `safe`, `unsafe`).
2. `minimist-legacy.cjs` (273 lines): aliases, numeric coercion, dotted keys, `--` stop flag, the pre-1.2.6 CVE-2021-44906 advisory (its own `__proto__` guard is documented by a test).
3. Both are resurrected by `npm run resurrect -- examples/npm-real/<file>` with exit code 0 and `tsc --strict` at 0 errors. This needs generic boundary fixes in `ts-emit.ts` (bare arrow parameters, `process`, `any[]`, record widening, dynamic object bags, optional trailing parameters), chained export aliases in the scanner, and up to 5 fix rounds.
4. Tab 1 lists both first in the preset selector (a "Featured real-world npm specimens" group) and defaults to `ini-legacy.cjs`.
   The preset code is byte-for-byte the example file (a test checks this).
5. `--out-dir <dir>` writes `resurrected.ts` and the runnable Vitest suite `resurrected.test.ts` (and any ESM twin the bundle has).
   With a single-file run and no `--out`/`--out-dir`, the CLI writes them to `resurrected/<name>/`.
## R2. Static boundary diagnostics (`MANUAL_REVIEW`)
1. `scanManualReview(source)` in `src/sandbox/manual-review.ts` parses with acorn and returns `ManualReviewWarning[]`
   `{ code: "MANUAL_REVIEW", kind, line, column, message }` with `kind` one of `dynamic-require`, `eval`, `new-function`, `with-statement`,
   `unbound-this-mutation`.
2. `dynamic-require`: `require(x)` where the argument is not a string literal (or a template without expressions).
3. `eval` / `new-function`: a call of the free name `eval`, `new Function(...)`, `Function(...)`, and `setTimeout`/`setInterval` with a string literal first argument is NOT flagged.
4. `with-statement`: any `with` statement. `unbound-this-mutation`: an assignment or `++`/`--` to `this.x` inside a plain function that is not a
   method of a constructor-style function with prototype assignment, not called with `new` in the file, and not a class member.
5. A parse error returns a single `MANUAL_REVIEW` warning of kind `parse-error` instead of throwing.
6. Surfaces: the CLI summary prints a `Manual review` line per warning (and `none` otherwise), `--json` adds `manualReview`, and the summary never
   claims "100% safe" when warnings exist.
## R3. Honest Naive AI baseline
1. No Naive AI output may contain an undeclared name, a syntax error or a strict-mode-only error. The `strict-mode` rule that added `"use strict"`
   without declaring leaked globals (a `ReferenceError`) is replaced by `leak-hoisted-let`: the leaked name is declared with `let` at the top of its function.
2. New rules, each valid code: `nullish-strict` (`x == null` to `x === null`, breaks `undefined`),
   `repeat-unguarded` (`Array(n + 1).join(s)` to `s.repeat(n)`, throws `RangeError` for `n = -1`), `number-parsefloat` (`Number(x)` to `parseFloat(x)`, drifts on `""`, `"0x10"`, `"1e3x"`).
3. The three edge-duel relics keep valid JavaScript baselines; the merge relic's `__proto__` pollution and null-guard bugs are kept.
4. `src/crew/__tests__/naive-honesty.test.ts` runs every naive output (benchmark presets, the example specimens, the duel relics) in the sandbox
   over the 12 edge inputs and asserts 0 `ReferenceError` / `is not defined` / `SyntaxError` failures, and that every naive output compiles with the TypeScript compiler
   with the specimen inputs declared.
## R4. Verification
1. `npx vitest --run` and `npx tsc --noEmit` pass. README, hero banner, `#badgeSpecs` and the pinned spec counts say 45.
## R5. Migration policy and calm studio UI (addendum)
Kept inside this spec so the pinned spec count stays 45.
1. A two-mode policy toggle sits next to RESURRECT SPECIMEN: `Drop-In Parity` (default, `drop-in`) keeps 100% behavioural equivalence; `Hardened Modernization` (`hardened`) additionally lists Approved Hardening Fixes.
2. `POST /api/policy-report` takes `{ legacyCode, policy? }` and returns `{ policy, manualReview, hardening, accidentalRegressions }`. Input is validated at runtime; an unknown `policy` is a 400. It parses only and never executes the source.
3. `drop-in` returns no hardening items. `hardened` lists static candidates: unguarded dynamic-key writes and for-in copies (`__proto__` pollution), `.repeat(n)` with a non-literal count (negative length throws RangeError), and assignments to undeclared names (implicit globals). Each item has a line, a before/after behaviour and is a deliberate breaking change for the PR summary.
4. Accidental regressions are never approved: any divergence from the legacy code that is not a listed hardening fix stays blocked by the exact `Object.is` parity gate. The report does not rewrite code; it states this.
5. `MANUAL_REVIEW` warnings (`require(expr)`, `eval`, `Function`, `with`, ambiguous `this`) are shown next to the result for both policies.
6. UI: the hero keeps brand, subtitle and functional controls. Verifier, SARIF, Kiro DNA and the proof badges live in a collapsed `<details id="advancedDrawer">` labelled "Advanced Exports & Diagnostics". All existing ids stay.
