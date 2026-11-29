# Requirements: V24 ReDoS CVE Exorcist, Rule-Blame Diff X-Ray and Live-Recording UX Polish
The 35th flagship spec. Three focused, strictly additive workstreams. Constraints for every requirement: zero new top-level tabs (3 stay), zero edits to the Tab 3
Red-Team CSS, markup and script (the three SHA-256 assertions in `studio-ui.test.ts` stay byte-identical; nothing is added between
`<div class="studio-pane" id="pane-redteam"` and the next `<div class="dna-scrim"`, and new CSS lives under its own `/* ---- V24 ...` section outside the Red-Team CSS),
zero new runtime dependencies, zero API keys, `lz-v20` stays free of `fetch(`, and every one of the 1,738 existing tests keeps passing. The only existing assertions
that change are the ones that count things this spec adds: the spec count (34 to 35), the tests badge, the SARIF rule table and debt-category rule list (`LAZ013`),
the `LAZ001-LAZ013` subtitle and workflow comments, the Tab 1 preset count, and the Wave 3 label of an acyclic graph.
## R1. Live-Recording UX Polish Pack (`public/index.html`, `src/crew/migration-waves.ts`)
1. **Benchmark Arena live activity.** While a row executes in the Arena drawer, its `queued` pill is replaced at once by an animated `running… 0.0s` elapsed timer pill
   (it ticks about every 100 ms), and a compact bar at the top of the drawer shows `1 / 6`, `2 / 6`, and so on, with a filled track. Both clear when the row
   finishes, and when the suite ends, is stopped (`Stop`) or the drawer closes (`Escape`, the scrim or `Close`). The timer is a real clock, never a constant, and its
   animation is switched off under `prefers-reduced-motion`.
2. **Clickable `MUTANTS KILLED` hero pill.** After a successful resurrection the pill (`#pillMutants`) reads `run the audit` until the mutation audit has run. In that
   state it is directly clickable and keyboard-accessible (a native `button`, so `Enter` and `Space` work), shows a hover and focus affordance, and a click triggers
   `#mutBtn` at once, so one click turns all five hero proof pills green without scrolling. Once the audit has run (or while it runs) the pill keeps its existing
   behavior (it opens the Mutant Autopsy). A second click cannot start a second audit.
3. **Unburied `lazarus-gate.yml` copy.** The SARIF drawer's top action row, right beside `Download .sarif`, gets a `Copy lazarus-gate.yml` quick button
   (`#gateCopyQuick`). It is enabled together with `#gateCopyBtn` (once an audit produced the workflow), copies the same `#gateYaml` text and confirms in place.
   `#gateCopyBtn`, `#gateYaml`, `#ciLog` and the viewport-fit checks stay as they are.
4. **Dynamic Wave 3 label.** `planMigrationWaves` titles the third wave `Wave 3 · Entrypoints` when the graph has 0 cycles (`legacy-invoice-engine`) and
   `Wave 3 · Circular SCCs & Entry` only when at least one circular SCC exists (`legacy-circular-ledger`). The id stays `cycles-and-entry`, the planner stays pure and
   deterministic, and Tab 2, `MIGRATION_PLAN.md` and the summary use the title the plan carries.
## R2. Catastrophic Regex ReDoS Exorcist (`LAZ013`) and the Live Latency Cliff Proof
1. **Analyzer (`src/crew/redos-exorcist.ts`).** Zero dependencies beyond Acorn, which the repo already has. `findRegexDosSites(program)` finds every RegExp literal and every
   `new RegExp("...")` / `RegExp("...")` call of the global `RegExp` with a string-literal pattern. It parses the pattern with its own small regex parser and reports a hazard
   for catastrophic backtracking, never by running the regex:
   - `nested-quantifier`: an unbounded quantifier (`+`, `*`, `{n,}`) around a body that can end in an unbounded loop whose characters can also start the body, such as
     `/(a+)+$/`, `/([a-zA-Z0-9._-]+)+@/`, `/(\w+\s?)+$/` and `/^([a-z0-9]+)+$/i`. `(a+b)+`, `(ab+)+` and `(\d+,)+` are not reported.
   - `overlapping-alternation`: an unbounded quantifier around alternatives that can match the same text two ways, such as `(a|a)+`, `(a|aa)*` and `(\w|\d)+`. `(foo|fob)+`
     and `(a|ab)+` are not reported.
   A pattern the parser does not support is skipped, never guessed at. Every site carries its line, pattern, flags, hazards and whether the Necromancer rewrites it.
2. **SARIF rule `LAZ013`.** `src/cli-audit.ts` appends `LAZ013` `RegexDenialOfService` (High, `error`, finding kind `regex-dos`) to `SARIF_EXTENSION_RULES` (listed only when
   used), joins the Legacy Debt Score category Security/Scope and `DEBT_RULE_NAMES`, and counts as a High finding for `--fail-on high`. The SARIF drawer subtitle, the
   `--help` text, the `lazarus-audit.yml` and `lazarus-gate.yml` comments and the README say `LAZ001-LAZ013`.
3. **Necromancer rule `redos-regex-fix`.** Ladder `["fix", "off"]`, in the AST rule order and in the Rule Blame X-Ray. It collapses a catastrophic loop whose body is one
   character atom (a class, an escape, a dot or a literal) under an inner `+` or `*` and an outer greedy `+` or `*` into an equivalent linear form that keeps the group
   and the capture numbering: `(X+)+` becomes `(X+)`, `(X*)+` becomes `(X*)`, `(X+)*` becomes `(X+)?` and `(X*)*` becomes `(X*)?`. A pattern with a backreference, a lazy
   quantifier or any other hazard shape is kept and flagged, never rewritten. The Exorcist fuzzes the result against the legacy code like every other rule, and a
   counterexample rolls the rule back.
4. **Specimen `legacyRedosValidator`** (Tab 1 Preset 18, `src/crew/redos-specimen.ts`, `BENCHMARK_PRESETS`, `extraPresets`): an ES5 token and tag validator whose regex is
   `/^([a-z0-9]+)+$/i`, with `var` hoisting. It resurrects with `redos-regex-fix`, exact `Object.is` parity, `tsc --strict: 0 errors` and no `LAZ013` finding afterwards.
5. **Live Latency Cliff Proof.** `runRedosProof` (in `redos-exorcist.ts`) measures the legacy and the resurrected code in the existing sandbox worker, on two short pools of
   its own with a strict per-probe timeout of `400 ms` and closed when it ends, so it can never hang the server or a Render instance:
   - a benign valid input: both sides answer in under `5 ms` with exact `Object.is` parity;
   - a short crafted adversarial string (at most 32 characters, derived from the hazard by the analyzer: a pump character the loop accepts, then one it rejects): the
     legacy side hits the timeout, contained by the sandbox (the worker is killed), and the resurrected side answers in under `5 ms`.
   A short adversarial string (12 characters) is also run on both sides to show exact parity. `POST /api/resurrect` adds an additive `redosProof` summary to the result of
   a verified resurrection whose legacy code had a `LAZ013` site that the rule removed; Tab 1 then shows a `ReDoS Exorcised` chip and a latency readout
   (`legacy timeout > 400 ms` against `resurrected < 5 ms`). No hang, no leaked worker.
## R3. Interactive Rule-Blame Diff X-Ray (`public/index.html`)
1. Every rule chip Tab 1 renders for an AST rule (the X-Ray bar, the Self-Healing Matrix `active`, `blamed` and `repaired` chips), applied (`global-leak-fix`,
   `proto-pollution-guard`, `buffer-ctor-fix`, `redos-regex-fix`) or rolled back (`bitor0-trunc`), is a `button` with `type="button"`, reachable and operable by keyboard, with
   `aria-pressed` reflecting the selection.
2. Selecting a chip highlights the lines the rule changed or preserved in the Legacy vs. Resurrected diff and shows a compact X-Ray banner directly above the diff,
   inside the diff card. The banner says **why**: for an applied rule the hazard it removed (the CVE or security class, for example `LAZ013` catastrophic backtracking
   on `/^([a-z0-9]+)+$/i`), for a rolled-back rule the exact `fast-check` counterexample that forced the rollback (input, legacy output, rewrite output, attempt).
   Selecting the active chip again clears the highlight and the banner. Selecting another chip moves them. A new run clears both.
3. `computeRuleBlame` gives every entry a `hazard` (one sentence, per rule) used by the banner. It is additive: existing fields are unchanged.
## R4. Tests, E2E and milestone sync
1. Suites: `redos-exorcist.test.ts` (nested-quantifier and alternation detection, `LAZ013` SARIF and `--fail-on high`, the `redos-regex-fix` rewrite, `legacyRedosValidator`
   parity, the bounded Latency Cliff Proof with no leaked worker, `tsc --strict`), `migration-waves.test.ts` (Wave 3 label), and extensions of `studio-ui`, `kiro-dna`,
   `v23-ui`, `cli-audit`, `debt-score`, `security-exorcist` and `buffer-cve-exorcist` tests (35 Kiro Specs through `spec-count.ts`, the three Tab 3 hashes, the clickable
   pill, the Arena live indicator, the top copy action, the `ReDoS Exorcised` readout and the X-Ray behavior).
2. `scripts/e2e-smoke.mjs` resurrects `legacyRedosValidator` and sees `ReDoS Exorcised`, clicks the `MUTANTS KILLED` pill and sees `#mutBtn` run, sees the Arena `running…`
   timer and `1 / 6` bar, copies `lazarus-gate.yml` from the top of the SARIF drawer, and selects, switches and clears an X-Ray chip, with 0 browser errors.
3. Final: `npx tsc --noEmit` 0 errors, `npx vitest run` all green with no leaked Node process, `npm run test:e2e` green, `#badgeSpecs` reads `35 Kiro Specs`,
   `#badgeTests` the exact passing count, no stray temp files, every task ticked.
