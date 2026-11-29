# Design: V24 ReDoS CVE Exorcist, Rule-Blame Diff X-Ray and Live-Recording UX Polish
## Where the code goes
| Piece | File |
|---|---|
| Regex parser, hazard analysis, `findRegexDosSites`, rewrite, `runRedosProof` | `src/crew/redos-exorcist.ts` (new) |
| Specimen `legacyRedosValidator` | `src/crew/redos-specimen.ts` (new), `src/benchmark-presets.ts`, `extraPresets` in `public/index.html` |
| Rule `redos-regex-fix`, `FlaggedSite` kind `regex-dos` | `src/crew/ast-modernizer.ts` |
| `hazard` text of every rule | `src/crew/rule-blame.ts` (and the label in `src/exporter/certificate.ts`) |
| `LAZ013`, `regex-dos`, Debt Score category | `src/cli-audit.ts`, `src/crew/debt-score.ts`, `src/exporter/bundle.ts` |
| `redosProof` on the result | `src/web/server.ts` (`POST /api/resurrect`, single-function path) |
| Wave 3 title | `src/crew/migration-waves.ts` |
| Pill, Arena indicator, quick copy, ReDoS chip, X-Ray banner | `public/index.html`: CSS in a new `/* ---- V24` section at the end of `<style>` (after V23, so after the Red-Team CSS), one new script block `lz-v24` placed before the `lz-stale` script, and the `lz-xray` region |
## ReDoS analyzer
`parseRegex(pattern, flags)` is a recursive-descent parser for the ES regex grammar that matters here: alternation, sequence, groups (capturing, `(?:`, named, lookahead and
lookbehind), quantifiers (`* + ? {n} {n,} {n,m}`, greedy or lazy), atoms (literal, `.`, escapes `\d \w \s \D \W \S \b \B`, controls, `\xHH`, `\uHHHH`, `\u{...}`, backreferences,
classes with ranges and escapes, negation). It returns `undefined` for anything it cannot read (`\p{...}` is read as "any character", which only makes it more conservative).
Every node keeps its `[start, end)` offsets in the pattern so a rewrite is a text edit, never a re-print. Character sets are sorted code-unit range lists with `union`,
`intersect` and `complement`; the `i` flag adds the other case of every ASCII letter.
Hazards, for an unbounded quantifier `Q` (max infinite) around body `B`:
1. `nested-quantifier`. `tail(B)` is the set of characters of the unbounded loops that `B` can END with (a sequence is scanned from its end past nullable items; an alternation
   unions its branches; a group looks inside). `first(B)` is the set of characters `B` can START with. The hazard exists when `tail(B)` and `first(B)` intersect: the loop
   inside can give a character back to the next turn of the loop, so n characters split in 2^(n-1) ways. `(a+b)+` ends in `b`, `(ab+)+` starts with `a` and `(\d+,)+` ends in a
   comma, so none is reported.
2. `overlapping-alternation`. For the branches of an alternation inside `B` that are fixed-length sequences of single-character atoms, a bounded breadth-first search looks for two
   different parses of the same string (branch `i` against branch `j`, `i != j`, aligned position by position with set intersection; the longer branch leaves a pending suffix that
   the next branch must match). `(a|a)+`, `(a|aa)+` and `(\w|\d)+` reach a common boundary, `(a|ab)+` and `(foo|fob)+` do not. Branches with loops are covered by rule 1.
Each hazard also carries `witness` (a character of the loop set, preferring `a`, `A`, `0`, `_`, `-`) and `breaker` (a printable character outside the loop set, preferring `!`), which
build the adversarial string `witness x 31 + breaker` (32 characters).
Sites: Acorn `Literal` with `regex` (pattern and flags), and `NewExpression` / `CallExpression` of the unshadowed global `RegExp` whose first argument is a string literal or a template
literal without expressions (second argument: a string literal of flags). Dynamic patterns are not analyzed.
## `redos-regex-fix`
Applies to a site whose every hazard is `nested-quantifier` of the shape: a group (capturing or `(?:`) containing exactly one atom (class, escape, dot or literal, no capture inside)
with a greedy `+` or `*`, under a greedy `+` or `*`. The edit deletes the outer quantifier for an outer `+`, and replaces an outer `*` with `?`. Why it is exact: the first successful
path of `(X+)+` ends the first iteration at the same position as `(X+)` does, in the same order, and every later iteration only repeats an end position that already failed
(there is no backreference to a capture, which is why a pattern with one is kept). The captured text is the same. An iteration that matches the empty string is rejected by the
RegExp semantics after the minimum, so `(X*)*` and `(X*)?` agree. A literal changes `regex.pattern` and `raw` (value is set to null so no RegExp is built on the host). A
`new RegExp("...")` string literal changes `value` and `raw` through `JSON.stringify`. Anything else (alternation hazards, `(\w+\s?)+`, a backreference, a lazy quantifier, a
template literal) is kept, flagged as `regex-dos` and still reported by `LAZ013`. `RULE_LADDERS` gets `"redos-regex-fix": ["fix", "off"]`; it sits after `buffer-ctor-fix` and before
`proto-pollution-guard` in `RULE_ORDER`, so every `// ast-rules:` header that ends on `global-leak-fix` still ends on it. A rollback by a counterexample makes the specimen
keep its regex, flagged.
## `legacyRedosValidator`
`legacyRedosValidator(token, tags)`: trims and splits a comma-separated tag list, accepts a tag of at most 32 characters that matches `/^([a-z0-9]+)+$/i`, checks the token
the same way, and returns `valid|invalid : count : kept tags`. The 32-character guard is the realistic "VARCHAR(32)" check and also bounds a fuzz run: the fast-check
strings are at most 64 characters, so the legacy regex never sees more than 32. An attack string of 32 characters (31 pumps and one breaker) passes the guard and still costs the
legacy regex about 2^31 steps, which is seconds: far above the 400 ms probe timeout and far below any risk for the fuzz run.
## Live Latency Cliff Proof
`runRedosProof({ legacyCode, modernCode, schema, createExecutor? })` returns `undefined` when the legacy code has no `LAZ013` hazard with a witness. Otherwise it opens two
`PooledProbeRunner`s (`probeTimeoutMs: 400`, `await using`, so they are closed even on a throw) and runs, per side, through the function body `toCallableBody` gives
(the same one the Perf Parity benchmark uses), wrapped in a probe that times itself with the sandbox clock:
1. benign: every string parameter is the witness repeated 8 times, the others take the neutral value of their kind. Three runs per side, the median in-sandbox milliseconds
   (`Date.now()` difference) must be under 5 on both, and the decoded tagged outputs must be equal with `Object.is`;
2. short adversarial: the same with a 12-character attack string (about 4,000 steps): exact parity;
3. adversarial: the 32-character attack string. The legacy probe is expected to reject with `TIMEOUT` after 400 ms (the pool kills that worker; the probe never runs longer than the
   limit); the resurrected probe must finish in under 5 ms and, being linear, its answer is a normal value. The result records `legacyTimedOut`, the measured wall time and the value.
`proven` is true when all three hold. Total cost: two worker spawns, at most one 400 ms timeout and a few millisecond probes. `server.ts` calls it after a verified single-function
resurrection when the legacy code had a hazard and the final code has none, and adds `redosProof` to the result. A failure to run the proof (sandbox error) leaves `redosProof` out
instead of failing the resurrection. `shouldCancel` is checked before it starts.
Tab 1 shows `#redosRow` after the diff chips: the `ReDoS Exorcised` chip and `legacy timeout > 400 ms, resurrected 0 ms` with the benign figures in the title. The pure text helpers
(`lzRedosChipText`, `lzRedosReadout`) live in `lz-v24` and are tested directly.
## Rule-Blame X-Ray banner
`computeRuleBlame` adds `hazard` (what the rule protects against, one sentence per rule, written in `rule-blame.ts`). `lz-xray` gains `lzXrayBanner(entry)` returning `{ kind, title, why,
detail }`: `why` is the hazard for an applied rule and `Rolled back: counterexample <input> -> legacy <x>, rewrite <y> (attempt n)` for a rolled-back one; `detail` the line mapping.
`lzMakeXray` takes an optional `env.banner` element (`#xrayBanner`, `role="status"`, inside `#legacyDiffBlock` right under the diff head and above the diff table) and fills it
with `textContent` on select, clears and hides it on deselect, on `setBlame` and on a new run. The existing one-line `#xrayCallout` and all current assertions stay. Chips already are
`button type="button"` with `aria-pressed`; the Matrix chips use the same path.
## Live-Recording UX
- Arena: `lz-v24` watches `#arenaRows` with a `MutationObserver` on `tr[data-state]` (the contract `paintRow` already keeps). On a row with state `running` it replaces the first
  badge with `running… 0.0s` (`.arena-badge.run.live`, a CSS pulse) and starts one `setInterval(100)`; it fills `#arenaProgress` (`role="progressbar"`, `aria-valuenow`, text `k / 6`
  with k the 1-based index of the running row). When no row is `running` (done, error, Stop or the drawer closing paints `queued`), the interval is cleared and the bar is hidden.
  `lzArenaElapsedText(ms)` and `lzArenaProgress(k, n)` are pure.
- Mutants pill: `lz-v24` keeps `data-runnable="true"` on `#pillMutants` while its value is `run the audit` and `#mutBtn` is enabled, with a hover and focus style and the title
  `Click: run the mutation audit now`. Its click handler (after the V18 one) clicks `#mutBtn` in that state. `#mutBtn` already disables itself while it runs, which stops a double run.
- SARIF drawer: `#gateCopyQuick` in `.zt-actions`, after `#sarifDownload`. `lz-v24` mirrors the `disabled` state of `#gateCopyBtn` (attribute observer) and copies `#gateYaml` with
  `navigator.clipboard`, falling back to a hidden textarea, then shows `Copied lazarus-gate.yml` for 1.4 s. `lz-v20` is not touched.
- Wave title: `waveTitle(id, hasCycle)`; `planMigrationWaves` passes `cycleGroups.length > 0`. `WAVE_TITLES` keeps the cycle form.
## Tests
New `redos-exorcist.test.ts`; extended `migration-waves`, `studio-ui`, `kiro-dna`, `v23-ui`, `cli-audit`, `debt-score`, `security-exorcist`, `buffer-cve-exorcist`; `e2e-smoke.mjs` gains
the live checks listed in R4. The Latency Cliff Proof test asserts that no worker process of its pools is alive afterwards (the PIDs it saw are gone).
