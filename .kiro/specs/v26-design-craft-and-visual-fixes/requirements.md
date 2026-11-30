# Requirements: V26 Design Craft and Visual Fixes
The 37th flagship spec. It fixes five visual and UI bugs seen on the live Render deployment and adds a layer of design polish. All work is in `public/index.html`, with
matching assertions in `src/web/__tests__/studio-ui.test.ts` and `scripts/e2e-smoke.mjs`. No engine, API, schema or JSON-RPC change.
Constraints for every requirement:
- Zero new top-level tabs (3 stay).
- Zero edits to the Tab 3 Red-Team CSS, markup and script. Nothing is added or removed between `<div class="studio-pane" id="pane-redteam"` and the next
  `<div class="dna-scrim"`, not even a blank line. All new CSS lives under its own `/* ---- V26 ...` section placed outside the Red-Team CSS block. The three SHA-256
  assertions in `studio-ui.test.ts` stay byte-identical.
- Zero external image or font URLs. Every graphic is inline SVG or CSS.
- Zero new runtime npm dependencies and zero API keys.
- `lz-v20` stays free of `fetch(`. The new `lz-v26` script makes no network call.
- No existing DOM id is renamed or removed. Existing text assertions change only where this spec says so: the spec count (36 to 37), the tests badge, and the Arena column widths.
- Every animation is switched off under `prefers-reduced-motion: reduce`.

## R1. Security Shield Matrix counts the findings the audit returns
Root cause: the shield updater (`lz-v25`) reads `data.byRule`, but `POST /api/audit-sarif` returns the per-rule counts at `data.summary.byRule` (`{ id, name, title, level, count }`) and
the individual results at `data.findings` (`{ ruleId, level, ... }`). `data.byRule` is `undefined`, so every card shows `CLEAR`.
1. The updater reads the counts from `data.summary.byRule`, falls back to `data.byRule`, and when neither is usable counts `data.findings` by `ruleId`.
2. Cards: `Memory & Buffer` = LAZ011, `Prototype & Leaks` = LAZ003 + LAZ008 + LAZ009, `ReDoS & Eval` = LAZ012 + LAZ013, `Bitwise & Types` = LAZ001 + LAZ010.
3. A card with `count > 0` shows `N finding(s)` and an amber (`warn`) or red (`bad`, any `error` level rule) high-contrast style. Only `count === 0` shows green `CLEAR`.
4. Auditing `legacyFrankensteinEngine` (LAZ001, LAZ008, LAZ009) moves `Bitwise & Types` and `Prototype & Leaks` out of `CLEAR` with non-zero counts.
5. A new audit with no findings resets a card that showed findings before.

## R2. One copy-workflow button in the SARIF drawer
1. `#gateCopyQuick` sits inline, right beside `Download .sarif`, in the top control row. The row wraps as a flex row, so the button never becomes an orphan line.
2. `#gateCopyBtn` stays in the `#gateBox` header, as a compact button, not a full-width one. The two buttons are never both full width and stacked in the same view.
3. Both ids, their handlers and their disabled sync are unchanged.

## R3. Above-the-fold output
1. The 4 crew cards become a compact single-row telemetry strip directly under the 4-Agent Pipeline. Every id (`card-*`, `status-*`), label and sub-text stays.
2. The strip and the pipeline read as one control header: reduced vertical padding, no double border or background seam.
3. The Architect spec `<pre id="specOut">` is wrapped in `#specBox`. A `Hide Spec` / `Show Spec` toggle button (`#specToggle`, `aria-controls="specBox"`, and no `aria-expanded`, because the Drawer manager's Escape collapses the first `[aria-expanded="true"]` in the page) sits in the label row.
4. `#specBox` is capped at `135px` and scrolls. `Show Spec` expands it. `Hide Spec` collapses the box to its label row.
5. At `1366x768` and `1920x1080` the Multi-Target Output Switcher (`#targetSwitch`: `TS`, `MJS`, `CTS`) is visible in the viewport after a run, without scrolling the page.

## R4. Benchmark Arena precision table
1. `<colgroup>` widths: `Specimen` 27%, `Parity` 16%, `Branches` 10%, `Security / Purity` 26%, `tsc --strict` 11%, `Ed25519` 10% (sum 100).
2. The `Specimen` cell is `font-size: 12px` and a name such as `legacyFrankensteinEngine` is never split mid-word.
3. A row in the `running` state shows one animated `running… 0.0s` pill (`white-space: nowrap`) in the `Parity` column only. The other five columns show a muted `—` placeholder.
4. Result pills (`0 errors`, `Verified`, `Object.is`, `20/20`) use `white-space: nowrap` and never wrap onto two lines. The Parity pill draws `Object.is` and keeps ` · N runs` in its text and tooltip only, because the full string does not fit 16% of the drawer table on one line.

## R5. Verification Deck symmetry and the Flagship Tour dock
1. The `Branches Proven` chip row (`#covChipRow`, markup unchanged) shares one flex row with the ReDoS chip row in the Verification Deck, so it is not a lone pill on its own line.
2. The Types Inferred / tsc / Perf / Diff / Compare vs. Naive AI action row has one consistent control height and wraps cleanly.
3. `.tour-hud` is fixed at `right: 20px; bottom: 18px; left: auto; transform: none; max-width: 440px`, so it never covers `RUN PROBE` or `Run 12-Case Edge Gauntlet` during a tour step. The docked pill keeps the same corner.

## R6. Studio polish and Tab 2 graph flow
1. Active tab indicator glow; a 1px top specular hairline on panels and cards; thin dark custom scrollbars (CSS only).
2. Tab 2 Stitch Graph edges keep their directional `<marker>` arrowheads. Stitched edges (emerald) and cycle edges (amber) get an animated stroke-dash flow. Plain edges stay still.

## R7. Sync, regression proof and verification
1. `#badgeSpecs` shows `37 Kiro Specs` (the shared `spec-count.ts` helper counts `.kiro/specs`), `#badgeTests` shows the exact passing Vitest count.
2. `studio-ui.test.ts` and `scripts/e2e-smoke.mjs` assert: the Frankenstein audit flips the two shield cards, one `running…` pill per active Arena row, single-line pills, a compact `#specBox` with the switcher above the fold, and the byte-identical Tab 3 SHA-256 locks.
3. `npx tsc --noEmit` reports 0 errors, `npx vitest run` passes with 0 leaked processes, `npm run test:e2e` reports 0 browser errors, and no temp file remains.
