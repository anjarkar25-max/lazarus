# Design: V21 Coverage, Alchemist and the Frankenstein Boss
## Branch coverage
`instrumentBranches` collects branches from the Acorn AST and inserts `__lzB[n]++` (statement arms) or `(__lzB[n]++, expr)` (expression arms) at node positions.
`measureBranchCoverage` builds one probe per input: `var __lzB = [0, ...]; try { eval(<instrumented source as a JSON string>) } catch (e) {} __lzB;`. The vm
context is fresh per probe (the executor already guarantees it), the counters come back as the probe output and are summed on the host. Inputs: `fc.sample` of the
schema arbitrary with the proof seed, plus the boundary corpus, sent with `encoding: "tagged"` so `-0`, `NaN` and `undefined` arrive intact. A line is covered when
every branch starting on it was hit. The Orchestrator runs it after parity is proven (`branchCoverage: true` on the request), on the pooled runner it already owns.
## Signature
`CertificatePayload` gets optional `branchesHit` and `branchesTotal`. `canonicalPayload` appends them after `proofSeed`. `lzCanonicalPayload` and `lzPayloadOk`
in `lz-sig` mirror this. `buildExportBundle` recomputes the coverage when asked, in its own pool, and signs the server's figures.
## Type Alchemist V2
`mineLegacyTypes` walks function declarations and expressions with Acorn: JSDoc comments before the function (regex over `@param {type} name` and `@returns`), and
`typeof x === "t"` / `typeof x == "t"` / `Array.isArray(x)` tests in the body. `refineSignature(sig, mined)` returns the signature and a `TypeInferenceSummary`.
The server tries the refined signature first and falls back to the observed one when `tsc --strict` reports errors. `countAny` counts explicit `any` tokens in
the final `resurrected.ts` outside comments and strings.
## Frankenstein
The preset lives in `src/benchmark-presets.ts` (used by tests) and in the `extraPresets` list of `public/index.html`.
## UI
No new tab and nothing inside the Red-Team regions. The chip joins the purity details, the badge joins the strict-check row, markers are CSS classes on the
diff rows of the resurrected code (`cov-hit`, `cov-miss`) with a `title`. One new script block (`lz-v21`) keeps the pure helpers testable.
