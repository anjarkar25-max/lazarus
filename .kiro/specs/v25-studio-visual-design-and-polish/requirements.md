# Requirements: V25 Studio Visual Design and Polish

The 36th flagship spec. A purely visual workstream: UI/UX polish, inline vector graphics and one table-layout fix, all in `public/index.html`, with matching assertions in
`src/web/__tests__/studio-ui.test.ts` and `scripts/e2e-smoke.mjs`. No engine, API, schema or JSON-RPC change.

Constraints for every requirement:

- Zero new top-level tabs (3 stay).
- Zero edits to the Tab 3 Red-Team CSS, markup and script. Nothing is added or removed between `<div class="studio-pane" id="pane-redteam"` and the next
  `<div class="dna-scrim"`, not even a blank line. All new CSS lives under its own `/* ---- V25 ...` section placed outside the Red-Team CSS block. The three SHA-256
  assertions in `studio-ui.test.ts` stay byte-identical.
- Zero external image or font URLs. Every graphic is inline SVG or CSS.
- Zero new runtime npm dependencies and zero API keys.
- `lz-v20` stays free of `fetch(`. The new `lz-v25` script makes no network call.
- No existing DOM id is renamed or removed, and no existing text assertion changes except the two counters (spec count 35 to 36, tests badge).
- Palette follows the Studio standard: obsidian `#090d16`, surgical panels `#111827`, verified emerald `#10b981`, counterexample crimson `#ef4444`, Kiro violet `#8b5cf6`.
- Every animation is switched off under `prefers-reduced-motion: reduce`.

## R1. Benchmark Arena table without column collapse

1. `.arena-table` uses `table-layout: fixed; width: 100%` and a `<colgroup>` with the widths `Specimen` 23%, `Parity` 15%, `Branches` 11%, `Security / Purity` 29%,
   `tsc --strict` 10% and `Ed25519` 12% (the sum is 100%).
2. Cells use `overflow-wrap: anywhere; word-break: normal`, so a long security description wraps inside its own column and a `Specimen` name never stacks into
   single letters.
3. At `1920x1080` the Specimen column is at least 120 px wide (measured in the E2E run), and the page and drawer have no horizontal overflow at `1366x768` and `1920x1080`.
4. The header row and the row cells keep their current text, ids and the `queued` / `running` / result pills.

## R2. Brand crest and live 4-agent pipeline graphic

1. An inline SVG Lazarus Brand Crest (`#v25Crest`, a circuit-phoenix whose wings end in AST nodes, with a subtle CSS glow) sits beside the `LAZARUS STUDIO` title inside `.brand`.
   It is decorative (`aria-hidden="true"`, `focusable="false"`).
2. An inline SVG pipeline (`#v25Pipeline`) shows `Archaeologist` to `Architect` to `Necromancer` to `Exorcist`, directly above the existing `.crew-bar` feed. The four
   `#card-*` and `#status-*` elements stay untouched.
3. Each stage has a status ring in one of four states: `idle`, `active`, `healed`, `verified`. The state follows the real run: a stage whose card is `active` is `active`,
   a `done` stage is `verified`, and a `done` Necromancer is `healed` when the Self-Healing Matrix is shown (a rollback happened). A reset card returns to `idle`.
4. The three connectors carry animated dashed flow lines while the stage before them is active or finished, and are still when idle.
5. Each stage is a keyboard-accessible control (`role="button"`, `tabindex="0"`, Enter and Space). Activating it shows its tooltip in `#v25PipeTip` (a status
   region) with the stage role and its current state, and activating it again hides it.

## R3. Radial Legacy Debt Gauge and 4-pillar Security Shield Matrix

1. Inside `#debtCard` (SARIF drawer, `LAZ001-LAZ013`) an SVG radial arc gauge (`#v25Gauge`) shows the Legacy Debt Score `0-100` as a 270 degree arc, with the score and the
   Grade `A-F` in the centre. The arc animates from empty to the score and takes the tone of the grade (A-B emerald, C-D amber, F crimson). The existing
   `#debtScoreVal`, `#debtGrade`, `#debtHint` and `#debtBars` keep rendering.
2. A matrix of four cards (`#v25Shields`) with an inline SVG shield icon each: `Memory & Buffer` (`LAZ011`), `Prototype & Leaks` (`LAZ003`, `LAZ008`, `LAZ009`),
   `ReDoS & Eval` (`LAZ012`, `LAZ013`) and `Bitwise & Types` (`LAZ001`, `LAZ010`). Each card shows the finding count summed from the audit's `byRule` list. A card with
   0 findings is emerald and reads `clear`, a card with findings is crimson (High rules) or amber.
3. Both widgets render through a wrapper of `window.LazarusDebt.render`, so `lz-v20` is not edited. A report without `debtScore` leaves them untouched.
4. The pure helpers (`lzV25GaugeOffset`, `lzV25ShieldCounts`, `lzV25GradeTone`) are deterministic and clamp their input, so a score outside `0-100` can never draw outside the arc.

## R4. Dark-workbench surface polish and multi-target badges

1. Card borders and layered surface contrast of `.panel`, `.agent-card`, `.debt-card`, `.lab-card` excluded, are refined with CSS only, in the V25 section. The
   Verification Deck pills get even spacing and the Self-Healing Matrix chips align on one baseline, at `1366x768` and `1920x1080` without overflow.
2. The Multi-Target Output Switcher keeps its three radio buttons, `data-target` values and labels (`Strict TS`, `Typed JSDoc .mjs`, `CJS-Compat .cts`), and each button gains
   a color-coded extension badge (`TS` blue-violet, `MJS` amber, `CTS` cyan) plus an active indicator pill on the checked button, driven by `aria-checked` in CSS.
   The button text content that the V23 script reads and sets does not change.

## R5. Flagship Tour 5-step progress rail

1. `#tourHud` gains an inline SVG rail (`#v25TourRail`) of five nodes `1 - 2 - 3 - 4 - 5` joined by lines, between the step label and the narration.
2. For a tour at step `n`, nodes below `n` are `completed` (emerald, check mark), node `n` is `active` (violet, pulsing ring) and later nodes are `upcoming` (muted).
   Step 0 (cancelled or stopped) resets every node to `upcoming`. The existing progress bar, the docked pill and `say()` text stay as they are.
3. The rail is driven by one added call in `say()` to `window.LazarusV25.tourRail(step)`, guarded so a missing script cannot break the tour.

## R6. 36-spec sync and verification

1. `#badgeSpecs` reads `36 Kiro Specs` (the shared `spec-count.ts` helper derives the count from `.kiro/specs`) and `#badgeTests` the exact passing Vitest count.
2. `studio-ui.test.ts` asserts: `table-layout: fixed`, the colgroup widths, the cell wrapping rule, the crest, the pipeline SVG and its four states, the radial gauge and the
   shield matrix, the five-node tour rail, the extension badges, no new tab, unique ids, `lz-v20` without `fetch(`, `lz-v25` without network calls, no external URL in the
   new markup, and the three Tab 3 SHA-256 locks. Behavior tests run `lz-v25` in the fake DOM.
3. `scripts/e2e-smoke.mjs` asserts in a real browser at `1920x1080`: Arena `table-layout: fixed` and a Specimen column of at least 120 px, the crest, the pipeline
   SVG with four stages, the radial gauge and four shield cards after a SARIF audit, and the tour rail with five nodes, with 0 browser errors.
4. `npx tsc --noEmit` reports 0 errors, the full `npx vitest run` passes with no leaked process, `npm run test:e2e` reports 0 browser errors, temp files are removed and every
   task in `tasks.md` is ticked.
