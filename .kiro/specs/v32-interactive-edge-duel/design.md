# Design: V32 Interactive Edge-Case Duel
## Files
| File | Change |
| --- | --- |
| `src/crew/edge-duel.ts` | `DUEL_RELICS` (original, naive, Lazarus TS and its JS twin), `DuelBodySchema`, `buildDuelProgram`, `runDuel`. |
| `src/web/server.ts` | `POST /api/duel`, one dedicated `PooledProbeRunner` created lazily and closed with the server, one run at a time. |
| `public/index.html` | `/* ---- V32 ...` CSS before Red-Team Lab, `#edgeDuelCard` in the Tab 1 verification deck, one `lz-v32` script before `lz-stale`, badge 42. |
| `src/web/__tests__/v32-interactive-duel.test.ts` | New tests. Pinned `SPEC_COUNT` assertions updated to 42. |

## Execution
`buildDuelProgram(relic, source)` returns one script: snapshot `Object.prototype`, define `module`/`exports`, paste the (trusted, constant) relic source,
parse the user input from the context global `duelInput`, call the export, then report `{ ok, value | error, polluted: string[] }`. Each side is a separate
probe, so each gets a brand-new vm context in the worker; pollution of one side cannot leak into another or the host. The user's text travels only as JSON
context data. The host decodes the tagged output, validates it with zod, and compares with `areOutputsEquivalent` (Object.is semantics, -0 and NaN aware).

## Verdicts
- Original: `GROUND TRUTH`, with `pollutedKeys` shown (the merger is vulnerable on purpose).
- Naive: `POLLUTED` if the prototype changed, else `DIVERGED` if the outcome differs from Original, else `EXACT PARITY`.
- Lazarus: `EXACT PARITY` only if the outcome equals Original and the prototype is intact, else `POLLUTED` / `DIVERGED`.
For `deep-merge-es5` the compared value is the merged target, so Lazarus matches the Original's result while refusing to touch the prototype.

## Lazarus JS twin
The sandbox runs JS, so each relic stores the TypeScript and an equivalent JS twin. A test strips the TS with `node:module.stripTypeScriptTypes` and checks both
behave identically across the hostile inputs, so the twin cannot drift.

## API
`POST /api/duel` body `{ relic: "left-pad" | "crc32-bitwise" | "deep-merge-es5", input: string (max 2000) }`, strict schema, 400 on bad input, 413 on oversize body.
Response `{ relic, input, call, original, naive, lazarus, naiveVerdict, lazarusVerdict, lazarusExactParity }`.
