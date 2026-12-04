# Requirements: V32 Interactive Edge-Case Duel
The 42nd spec. A "Break It Yourself" 3-Way Edge-Case Duel card inside the Tab 1 Operating Table. A judge picks a famous historical JS relic, types or
clicks a hostile input, and sees the Original ES5, a realistic Naive LLM Rewrite and the Lazarus Verified TypeScript run live in the isolated sandbox.
Constraints:
- Zero new top-level tabs (3 stay). No existing DOM id, selector or text assertion is removed. The Tab 3 Red-Team CSS, markup and script are untouched
  (its three SHA-256 locks stay byte-identical). New CSS lives in its own `/* ---- V32 ...` section before `/* ---- Red-Team Lab`.
- Zero external URLs, zero new npm dependencies, no `eval` or `new Function` on the host or in page script. Relic code runs only inside the sandbox worker.
- Per `sandbox-security.md`: fresh `node:vm` context per run in the pooled worker, 256 MB heap, 3000 ms limit, no network, no host filesystem writes.
- Every sandbox exchange stays typed JSON-RPC 2.0 (the existing pooled client). The sandbox result is validated at runtime with zod.
- Spec count and header badge go from 41 to 42. `README.md` and `docs/hero-banner.svg` are left for the final pass.

## R1. Relic selector
Three one-click presets, each with (a) original ES5 CommonJS code, (b) a Naive LLM Rewrite with the subtle bug an LLM really introduces, (c) Lazarus TypeScript.
- `left-pad` (2016 npm classic): coercion of `ch` (`0`, `-0`), `len` (`-1`, `NaN`, huge). Naive bug: `padStart(len, ch || " ")` turns `ch = 0` into a space and truncates multi-character fill.
- `crc32-bitwise`: `| 0` / `>>> 0` checksum. Naive bug: `Math.floor(crc / 256)` instead of `>>> 8`, and a signed result with no final `>>> 0`.
- `deep-merge-es5`: unprotected for..in copy, vulnerable to `__proto__` pollution. Naive bug: keeps the hole, and drops the `null` guard so `{"a":null}` throws.

## R2. Hostile input runner
- Chips: `-0`, `NaN`, `-1`, `2147483648`, `{"__proto__":{"polluted":true}}`, plus a free-text input and a **Run 3-Way Duel** button.
- Input text is parsed inside the sandbox (`NaN`, `-0`, `Infinity`, `undefined`, JSON, else plain string). Nothing the user types is ever evaluated.
- `POST /api/duel` with `{ relic, input }` runs all three implementations and returns one verdict per side.
- Verdict cards: Original ES5 (ground truth and side-effect check), Naive LLM Rewrite (crimson `DIVERGED` or `POLLUTED`), Lazarus Strict TS (emerald `EXACT PARITY · Object.is === true`, prototype intact).

## R3. Verification
- `src/web/__tests__/v32-interactive-duel.test.ts` covers all relics, the hostile inputs `-0`, `-1`, `2147483648`, `__proto__`, the endpoint, input validation and isolation.
- Pinned spec-count assertions move to 42. `npx vitest --run` and `npx tsc --noEmit` pass.
