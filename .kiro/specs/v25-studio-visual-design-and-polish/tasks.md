# Tasks: V25 Studio Visual Design and Polish

- [x] 1. Spec: requirements, design and tasks for `v25-studio-visual-design-and-polish` (the 36th spec).
- [x] 2. CSS: one `/* ---- V25 ...` section before `/* ---- Red-Team Lab`, covering the Arena table, crest, pipeline, gauge, shield matrix, surface polish, target badges and tour rail, with reduced-motion guards.
- [x] 3. Arena table: `<colgroup>` 23/15/11/29/10/12, `table-layout: fixed`, `overflow-wrap: anywhere; word-break: normal`.
- [x] 4. Brand Crest inline SVG beside the header title.
- [x] 5. 4-Agent Pipeline SVG above `.crew-bar`: status rings, flow lines, keyboard-accessible stage tooltips.
- [x] 6. SARIF drawer: radial Legacy Debt Gauge and the 4-pillar Security Shield Matrix inside `#debtCard`.
- [x] 7. Surface polish (cards, Verification Deck, Self-Healing Matrix) and `TS` / `MJS` / `CTS` target badges with an active pill.
- [x] 8. Flagship Tour 5-step SVG progress rail and the one-line `say()` hook.
- [x] 9. `lz-v25` script: pure helpers, the pipeline observer, the debt-render wrapper and `window.LazarusV25`, with no network call.
- [x] 10. Sync badges: `#badgeSpecs` 36 Kiro Specs and `#badgeTests` to the exact Vitest count.
- [x] 11. Tests: `studio-ui.test.ts` V25 block (markup, CSS, behavior, Tab 3 SHA-256 locks, no `fetch(` in `lz-v20` / `lz-v25`).
- [x] 12. E2E: `scripts/e2e-smoke.mjs` checks (Arena layout and 120 px Specimen column at 1920x1080, crest, pipeline, gauge, shields, tour rail).
- [x] 13. Verify: `npx tsc --noEmit`, `npx vitest run`, `npm run test:e2e`, temp-file cleanup.
