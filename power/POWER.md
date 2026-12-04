---
name: "lazarus"
displayName: "Lazarus: Legacy JavaScript Resurrection"
description: "Resurrect legacy ES5 / CommonJS JavaScript into strict TypeScript, proven by exact Object.is differential fuzzing in an isolated sandbox and checked with tsc --strict."
keywords: ["legacy", "commonjs", "es5", "resurrect", "modernize", "typescript", "differential-fuzz", "lazarus"]
author: "Ashlesha Anjarkar"
---
# Lazarus Power

Lazarus modernizes legacy JavaScript and proves the result. It parses the code with Acorn, rewrites it with AST rules, then fuzzes the legacy and modern versions side by side inside an isolated sandbox and compares every output with `Object.is`. A counterexample rolls back the offending rule (Attempt 1 -> Attempt 2 self-healing). The output is checked with `tsc --strict`.

## Onboarding
1. Clone `https://github.com/anjarkar25-max/lazarus` and run `npm install`. The MCP server runs from that checkout, so start Kiro in the checkout or set the server working directory to it.
2. Import this folder in Kiro: **Powers** -> **Add Custom Power** -> the `power/` folder (or the GitHub URL of `power/`).
3. Check it works: `npm run resurrect -- ./examples/legacy-quantize.cjs`.

## MCP server: `lazarus-sandbox`
Defined in `mcp.json`. It starts `src/mcp/server.ts` over stdio.
- `run_legacy_probe` runs a legacy function on given inputs inside the sandbox (read-only, auto-approved).
- Other tools exposed by the server resurrect and verify a specimen; list them with your MCP client.

## Workflow
See `steering/lazarus-workflow.md`. In short: probe the legacy function, resurrect it, read the parity and `tsc --strict` lines, and only accept a result that reports full `Object.is` parity.

## CLI
`npm run resurrect -- <legacy.js> [--out resurrected.ts] [--json]` prints the detected legacy patterns, the self-healing status, the `Object.is` parity count and the `tsc --strict` result.
