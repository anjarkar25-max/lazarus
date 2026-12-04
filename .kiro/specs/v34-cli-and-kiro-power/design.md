# Design: V34 CLI and Kiro Power
| File | Change |
| :--- | :--- |
| `src/cli/resurrect.ts` | New. `parseResurrectArgs`, `runResurrect(argv, io)`, `formatSummary`, and a main guard so it runs as a process. |
| `package.json` | `"bin": { "lazarus": "./src/cli/resurrect.ts" }`, `"resurrect": "tsx src/cli/resurrect.ts"`. |
| `power/` | New Kiro Power: `POWER.md`, `plugin.json`, `mcp.json`, `steering/lazarus-workflow.md`. |
| `README.md`, `docs/hero-banner.svg`, `public/index.html` | 44 specs, test counts, judge guide, Mermaid organs diagram. |
| `src/web/__tests__/*.test.ts` | Pinned `toBe(43)` assertions become 44. |

## CLI
- Pure parser returns `{ kind: "run", file, out?, json, runs, seed?, fn? } | { kind: "help" } | { kind: "delegate", argv } | { kind: "error", message }`.
  The parse result is a discriminated union, so no value is cast.
- `runResurrect` reads the file (`stat` first; missing or unreadable gives exit 2), calls `resurrectAny` with an `onEvent` that counts `counterexample_found` and `self_healed` events, and scans the source with `scanLegacyAst` for the detected patterns.
- Patterns come from the scanner result fields (`idioms` and friends, as exposed by `AstScanResult`); an empty list prints `none detected`.
- Self-healing line: `Attempt 1 -> Attempt 2: healed` when `attempts > 1` and success, `Attempt 1: parity on first try` when `attempts === 1`, `failed after N attempts` otherwise.
- Parity line: `Object.is parity: <fuzzRuns>/<fuzzRuns>` on success, `failed (counterexample ...)` otherwise. The count is the sandbox fuzz run count.
- `--json` output: `{ file, name, kind, success, patterns, attempts, healed, parity: { runs, passed }, tsc: { passed, summary }, out? }`. Validated by a zod schema in the tests.
- `--out` writes `modernCode` (or `exported` TypeScript when present) only on success.
- Delegation: `src/cli.ts` exports `main`; directory, `audit`, `verify` call it with the same `CliIo`.
- Process guard compares `process.argv[1]` with `fileURLToPath(import.meta.url)`, then sets `process.exitCode`.

## Power
`power/POWER.md` frontmatter follows Kiro Power format. `plugin.json` carries name, version, description, keywords, and file references (`mcp`, `steering`, `readme`). `mcp.json` runs `npx tsx src/mcp/server.ts` as `lazarus-sandbox` from a checkout. The test resolves every referenced path.
