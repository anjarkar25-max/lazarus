# Requirements: V34 Installable CLI, Root Kiro Power and Final Sync
The 44th and final spec. It adds `lazarus-cli` (a single-file resurrection command with a judge-readable summary), a root `power/` Kiro Power package,
and the last README, hero banner and count sync.

Constraints:
- No new npm dependency, no `any`, no `@ts-ignore`. Legacy code is only parsed in the CLI process; it runs inside the pooled sandbox.
- No existing test assertion is removed. `src/cli.ts` (directory mode, `audit`, `verify`) keeps working; the new entry point delegates to it for those modes.
- Every number printed by the CLI comes from the run. A value that was not measured is shown as `n/a`.
- Spec count and header badge go from 43 to 44.

## R1. CLI entry point `src/cli/resurrect.ts`
- `npm run resurrect -- <legacy.js|.cjs|.mjs>` and the `lazarus` bin both run it.
- Flags: `--out <file.ts>` writes the resurrected TypeScript to that file, `--json` prints one JSON document on stdout and nothing else, `--runs <n>` (5-2000), `--seed <n>`, `--function <name>`, `--help`.
- A directory, `audit` or `verify` as the first argument is passed unchanged to the existing `src/cli.ts` so documented commands keep working.
- Text summary shows: detected legacy patterns, Attempt 1 -> Attempt 2 self-healing status, `Object.is` parity count, `tsc --strict` result.
- Exit codes: 0 parity proven, 1 not resurrected, 2 bad usage or unreadable file. Errors go to stderr; with `--json` an error is also a JSON document with an `error` field on stdout.

## R2. Kiro Power `power/`
- `POWER.md` with frontmatter (`name`, `displayName`, `description`, `keywords`), `plugin.json`, `mcp.json` declaring `lazarus-sandbox`, and `steering/` guidance.
- Every file the manifest references exists. The existing `power-lazarus/` package is left unchanged.

## R3. README, banner and counts
- `README.md` and `docs/hero-banner.svg` say `44 Kiro Specs`, `2,000+` Lazarus tests and `2,400+` combined with `lazarus-kiro-crew`.
- A `60-Second Judge Verification Guide` near the top links `.kiro/specs/`, `.kiro/agents/`, `.kiro/hooks/`, `.kiro/steering/`, `.kiro/settings/mcp.json`, the Power manifest and `npm run resurrect`.
- A Mermaid diagram shows the 4 stitched organs (Archaeologist, Architect, Necromancer, Exorcist).
- Pinned `SPEC_COUNT` assertions and the `#badgeSpecs` literal in `public/index.html` use 44.

## R4. Verification
- `src/web/__tests__/v34-cli-and-power.test.ts` covers argument parsing, a real resurrection of an example `.cjs`, `--json`, `--out`, missing-file exit, and the Power manifest.
- `npx vitest --run` and `npx tsc --noEmit` pass.
