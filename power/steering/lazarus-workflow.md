# Lazarus Workflow
- Never run untrusted legacy code on the host. Use the `lazarus-sandbox` MCP server or `npm run resurrect`; both run it in the pooled sandbox (256MB, 3000ms per probe, no network).
- Resurrect one function at a time. Pass `--function <name>` when a file exports several.
- Accept a result only when the summary shows `Object.is parity` with every fuzz run identical and `tsc --strict: 0 errors`.
- When the summary shows `Attempt 1 -> Attempt 2: self-healed`, read the counterexample class (often `| 0` truncation, `-0` or `NaN`) before merging.
- Prefer `--json` when another tool consumes the result. Exit code 0 means parity proven, 1 not resurrected, 2 bad usage.
- Generated TypeScript must contain no `any` and no `@ts-ignore`.
